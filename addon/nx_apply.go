package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/nx-panel/addon-kit/panel"
)

const (
	changesFile = "nx-changes.json"
	maxChanges  = 50
)

// refusal is a change that is not made, with the reason for the admin.
type refusal string

func (r refusal) Error() string { return string(r) }

var hostnameRE = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$`)

type ApplyRequest struct {
	TargetKind string `json:"target_kind"` // "tunnel" | "inbound"
	TargetID   string `json:"target_id"`
	Profile    int    `json:"profile"` // which of a tunnel's profiles
	NewSNI     string `json:"new_sni"`
	// OldSNI is the name the admin confirmed replacing; a target that has
	// another one by now is refused. Empty skips the check.
	OldSNI string `json:"old_sni"`
	DryRun bool   `json:"dry_run"`
}

type ApplyDiff struct {
	TargetKind string `json:"target_kind"`
	TargetID   string `json:"target_id"`
	Profile    int    `json:"profile"`
	Name       string `json:"name"`
	OldSNI     string `json:"old_sni"`
	NewSNI     string `json:"new_sni"`
	// UsersMustRefresh: an inbound's name is in its users' links.
	UsersMustRefresh bool `json:"users_must_refresh"`
}

// nxChange is a change that can be undone.
type nxChange struct {
	ID string `json:"id"`
	ApplyDiff
	Before    siteNames `json:"before"`
	After     siteNames `json:"after"`
	CreatedAt int64     `json:"created_at"`
}

// nxApplier changes the SNI of REALITY targets in NX and undoes it. The
// changes are kept in the data directory.
type nxApplier struct {
	mu      sync.Mutex // one change at a time
	path    string
	changes []nxChange // oldest first
}

func newNXApplier(dataDir string) (*nxApplier, error) {
	a := &nxApplier{path: filepath.Join(dataDir, changesFile)}
	return a, readJSONFile(a.path, &a.changes)
}

func (a *nxApplier) list() []nxChange {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]nxChange{}, a.changes...)
}

func (a *nxApplier) store(changes []nxChange) error {
	if len(changes) > maxChanges {
		changes = changes[len(changes)-maxChanges:]
	}
	if err := writeJSONFile(a.path, changes); err != nil {
		return err
	}
	a.changes = changes
	return nil
}

func (a *nxApplier) without(id string) []nxChange {
	out := []nxChange{}
	for _, c := range a.changes {
		if c.ID != id {
			out = append(out, c)
		}
	}
	return out
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// target is a REALITY listener inside its NX row.
type target struct {
	path   string // the list route
	id     string
	kind   string
	row    row
	site   reality
	client row // an inbound's clientConfig.tls
}

// loadTarget finds the row in its list: NX has no route for a single one.
func loadTarget(ctx context.Context, c *panel.Client, kind, id string, profile int) (*target, error) {
	t := &target{id: id, kind: kind}
	switch kind {
	case "tunnel":
		t.path = "/tunnels"
	case "inbound":
		t.path = "/inbounds"
	default:
		return nil, refusal("target_kind must be tunnel or inbound")
	}
	rows, err := listRows(ctx, c, t.path)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if rowID(r) == id {
			t.row = r
		}
	}
	if t.row == nil {
		return nil, refusal("this " + kind + " is no longer in NX")
	}
	var tls any
	if kind == "tunnel" {
		profiles, _ := t.row["profiles"].([]any)
		if profile < 0 || profile >= len(profiles) {
			return nil, refusal("this tunnel no longer has that profile")
		}
		p, _ := profiles[profile].(row)
		tls = p["tls"]
	} else {
		cfg, _ := t.row["config"].(row)
		tls = cfg["tls"]
		cc, _ := t.row["clientConfig"].(row)
		t.client, _ = cc["tls"].(row)
	}
	t.site, err = findReality(tls)
	return t, err
}

func (t *target) names() siteNames { return t.site.read(t.client) }

// put writes names into the row and sends it. A tunnel PUT is partial, so
// only its profiles go; an inbound PUT takes the whole row.
func (t *target) put(ctx context.Context, c *panel.Client, names siteNames, key string) error {
	t.site.write(t.client, names)
	body := row{}
	if t.kind == "tunnel" {
		body["profiles"] = t.row["profiles"]
	} else {
		for k, v := range t.row {
			if k != "id" && k != "createdAt" && k != "updatedAt" {
				body[k] = v
			}
		}
	}
	req := panel.Request{Method: http.MethodPut, Path: t.path + "/" + t.id, Body: body, IdempotencyKey: key}
	err := c.Do(ctx, req, nil)
	var answered *panel.Error
	if err != nil && !errors.As(err, &answered) {
		// No answer, so it may or may not have been saved. The key makes
		// asking again safe.
		err = c.Do(ctx, req, nil)
	}
	return err
}

// change sets a target's names and checks that NX kept them.
func change(ctx context.Context, c *panel.Client, t *target, profile int, names siteNames, key string) error {
	if err := t.put(ctx, c, names, key); err != nil {
		return err
	}
	after, err := loadTarget(ctx, c, t.kind, t.id, profile)
	if err != nil {
		return errors.New("NX took the change, but reading it back failed: " + err.Error())
	}
	if !reflect.DeepEqual(after.names(), names) {
		return errors.New("NX answered OK but did not keep the change; check this " + t.kind + " in NX")
	}
	return nil
}

// Apply points a REALITY target at a new site. A dry run only says what
// would change.
func (a *nxApplier) Apply(ctx context.Context, c *panel.Client, req ApplyRequest) (ApplyDiff, string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	sni := strings.ToLower(strings.TrimSpace(req.NewSNI))
	if !hostnameRE.MatchString(sni) {
		return ApplyDiff{}, "", refusal("new_sni must be a domain name")
	}
	t, err := loadTarget(ctx, c, req.TargetKind, req.TargetID, req.Profile)
	if err != nil {
		return ApplyDiff{}, "", err
	}
	diff := ApplyDiff{
		TargetKind: req.TargetKind, TargetID: req.TargetID, Profile: req.Profile, Name: str(t.row, "name"),
		OldSNI: t.site.sni(), NewSNI: sni, UsersMustRefresh: req.TargetKind == "inbound",
	}
	if req.TargetKind == "inbound" {
		diff.Name = str(t.row, "tag")
	}
	if req.OldSNI != "" && req.OldSNI != diff.OldSNI {
		return diff, "", refusal("its SNI is now " + diff.OldSNI + ", not " + req.OldSNI + "; refresh and try again")
	}
	before := t.names()
	after, err := before.moved(sni)
	if err != nil {
		return diff, "", err
	}
	if reflect.DeepEqual(before, after) {
		return diff, "", refusal("it already uses " + sni)
	}
	if req.DryRun {
		return diff, "", nil
	}

	// Kept before the write, so a crash in between can still be undone.
	ch := nxChange{ID: randomHex(8), ApplyDiff: diff, Before: before, After: after, CreatedAt: time.Now().Unix()}
	if err := a.store(append(a.without(""), ch)); err != nil {
		return diff, "", err
	}
	if err := change(ctx, c, t, req.Profile, after, "jafar-apply-"+ch.ID); err != nil {
		var answered *panel.Error
		if errors.As(err, &answered) && answered.Status < 500 {
			_ = a.store(a.without(ch.ID)) // refused by NX: nothing to undo
		}
		return diff, "", err
	}
	return diff, ch.ID, nil
}

// Undo puts back the fields a change touched. Anything else edited in NX
// since then stays; a target whose SNI was changed again is refused.
func (a *nxApplier) Undo(ctx context.Context, c *panel.Client, id string) (nxChange, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var ch *nxChange
	for i := range a.changes {
		if a.changes[i].ID == id {
			ch = &a.changes[i]
		}
	}
	if ch == nil {
		return nxChange{}, refusal("this change is no longer kept")
	}
	t, err := loadTarget(ctx, c, ch.TargetKind, ch.TargetID, ch.Profile)
	if err != nil {
		return *ch, err
	}
	switch now := t.names(); {
	case reflect.DeepEqual(now, ch.Before): // already back
	case !reflect.DeepEqual(now, ch.After):
		return *ch, refusal("its SNI was changed again in NX (now " + t.site.sni() + "); undo would overwrite that")
	default:
		// The key is new each time: undoing again after a re-apply is
		// another request, not a repeat.
		if err := change(ctx, c, t, ch.Profile, ch.Before, "jafar-undo-"+randomHex(8)); err != nil {
			return *ch, err
		}
	}
	done := *ch
	return done, a.store(a.without(id))
}
