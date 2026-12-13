package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

type ApplyRequest struct {
	TargetKind string `json:"target_kind"` // "tunnel" | "inbound"
	TargetID   string `json:"target_id"`
	NewSNI     string `json:"new_sni"`
	DryRun     bool   `json:"dry_run"`
}

type ApplyDiff struct {
	TargetKind    string   `json:"target_kind"`
	TargetID      string   `json:"target_id"`
	OldSNI        string   `json:"old_sni"`
	NewSNI        string   `json:"new_sni"`
	AffectedNodes []string `json:"affected_nodes"`
}

type UndoSnapshot struct {
	ID         string         `json:"id"`
	TargetKind string         `json:"target_kind"`
	TargetID   string         `json:"target_id"`
	Endpoint   string         `json:"endpoint"`
	OldSNI     string         `json:"old_sni"`
	NewSNI     string         `json:"new_sni"`
	PrevObject map[string]any `json:"prev_object"`
	CreatedAt  int64          `json:"created_at"`
}

type nxApplier struct {
	mu      sync.Mutex
	client  *http.Client
	history map[string]UndoSnapshot
}

func newNXApplier() *nxApplier {
	return &nxApplier{
		client:  &http.Client{Timeout: 15 * time.Second},
		history: make(map[string]UndoSnapshot),
	}
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func extractRealitySNI(obj map[string]any) string {
	if rs, ok := obj["realitySettings"].(map[string]any); ok {
		if arr, ok := rs["serverNames"].([]any); ok && len(arr) > 0 {
			if s, ok := arr[0].(string); ok {
				return s
			}
		}
		if dest, ok := rs["dest"].(string); ok && dest != "" {
			return strings.Split(dest, ":")[0]
		}
	}
	if prof, ok := obj["profile"].(map[string]any); ok {
		if s, ok := prof["sni"].(string); ok && s != "" {
			return s
		}
	}
	if s, ok := obj["sni"].(string); ok {
		return s
	}
	return ""
}

func setRealitySNI(obj map[string]any, newSNI string) {
	if rs, ok := obj["realitySettings"].(map[string]any); ok {
		rs["serverNames"] = []string{newSNI}
		rs["dest"] = newSNI + ":443"
		obj["realitySettings"] = rs
		return
	}
	if prof, ok := obj["profile"].(map[string]any); ok {
		prof["sni"] = newSNI
		prof["dest"] = newSNI + ":443"
		obj["profile"] = prof
		return
	}
	obj["realitySettings"] = map[string]any{
		"serverNames": []string{newSNI},
		"dest":        newSNI + ":443",
	}
}

func (a *nxApplier) getJSON(ctx context.Context, baseURL, token, path string) (map[string]any, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(baseURL, "/")+path, nil)
	if err != nil {
		return nil, err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("panel GET %s returned HTTP %d: %s", path, resp.StatusCode, string(raw))
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func (a *nxApplier) putJSON(ctx context.Context, baseURL, token, path string, obj map[string]any, idempKey string) error {
	b, err := json.Marshal(obj)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, strings.TrimRight(baseURL, "/")+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", idempKey)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		return fmt.Errorf("panel PUT %s returned HTTP %d: %s", path, resp.StatusCode, string(raw))
	}
	return nil
}

func endpointForTarget(kind, id string) (string, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return "", errors.New("target_id is required")
	}
	switch kind {
	case "tunnel":
		return "/api/v1/tunnels/" + id, nil
	case "inbound":
		return "/api/v1/pool/inbounds/" + id, nil
	default:
		return "", fmt.Errorf("unsupported target_kind %q (use tunnel or inbound)", kind)
	}
}

// Apply performs read-modify-write against the NX Panel API:
// GET full object -> modify only serverNames/dest -> PUT with Idempotency-Key -> re-GET verify.
func (a *nxApplier) Apply(ctx context.Context, baseURL, token string, req ApplyRequest) (ApplyDiff, string, error) {
	if strings.TrimSpace(req.NewSNI) == "" {
		return ApplyDiff{}, "", errors.New("new_sni is required")
	}
	ep, err := endpointForTarget(req.TargetKind, req.TargetID)
	if err != nil {
		return ApplyDiff{}, "", err
	}
	cur, err := a.getJSON(ctx, baseURL, token, ep)
	if err != nil {
		return ApplyDiff{}, "", err
	}
	oldSNI := extractRealitySNI(cur)
	var affected []string
	if nodes, ok := cur["nodes"].([]any); ok {
		for _, n := range nodes {
			if s, ok := n.(string); ok {
				affected = append(affected, s)
			}
		}
	}
	diff := ApplyDiff{
		TargetKind:    req.TargetKind,
		TargetID:      req.TargetID,
		OldSNI:        oldSNI,
		NewSNI:        strings.TrimSpace(req.NewSNI),
		AffectedNodes: affected,
	}
	if req.DryRun {
		return diff, "", nil
	}

	// Deep copy previous object for Undo
	prevBytes, _ := json.Marshal(cur)
	var prevCopy map[string]any
	_ = json.Unmarshal(prevBytes, &prevCopy)

	setRealitySNI(cur, diff.NewSNI)
	idempKey := "jafar-apply-" + randomHex(12)
	if err := a.putJSON(ctx, baseURL, token, ep, cur, idempKey); err != nil {
		return diff, "", err
	}

	// Re-GET to verify the panel persisted the new SNI
	after, err := a.getJSON(ctx, baseURL, token, ep)
	if err != nil {
		return diff, "", fmt.Errorf("apply verify GET failed: %w", err)
	}
	if got := extractRealitySNI(after); got != diff.NewSNI {
		return diff, "", fmt.Errorf("apply verification mismatch: panel has %q, expected %q", got, diff.NewSNI)
	}

	undoID := "undo_" + randomHex(8)
	a.mu.Lock()
	a.history[undoID] = UndoSnapshot{
		ID:         undoID,
		TargetKind: req.TargetKind,
		TargetID:   req.TargetID,
		Endpoint:   ep,
		OldSNI:     oldSNI,
		NewSNI:     diff.NewSNI,
		PrevObject: prevCopy,
		CreatedAt:  time.Now().Unix(),
	}
	a.mu.Unlock()
	return diff, undoID, nil
}

// Undo restores the exact pre-apply object via PUT + Idempotency-Key and re-GET verifies.
func (a *nxApplier) Undo(ctx context.Context, baseURL, token, undoID string) (UndoSnapshot, error) {
	a.mu.Lock()
	snap, ok := a.history[undoID]
	a.mu.Unlock()
	if !ok {
		return UndoSnapshot{}, errors.New("undo snapshot not found")
	}
	if err := a.putJSON(ctx, baseURL, token, snap.Endpoint, snap.PrevObject, "jafar-undo-"+randomHex(10)); err != nil {
		return snap, err
	}
	after, err := a.getJSON(ctx, baseURL, token, snap.Endpoint)
	if err != nil {
		return snap, fmt.Errorf("undo verify GET failed: %w", err)
	}
	if got := extractRealitySNI(after); got != snap.OldSNI {
		return snap, fmt.Errorf("undo verification mismatch: panel has %q, expected %q", got, snap.OldSNI)
	}
	return snap, nil
}
