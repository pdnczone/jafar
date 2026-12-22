package nxclassify

import (
	"fmt"
	"strings"
)

type Side string

const (
	SideIran   Side = "iran"
	SideAbroad Side = "abroad"
)

type Confidence string

const (
	ConfidenceHigh   Confidence = "high"
	ConfidenceMedium Confidence = "medium"
	ConfidenceLow    Confidence = "low"
)

type Node struct {
	ID      string
	Name    string
	Country string // From offline iptoasn GeoIP/ASN
}

type Tunnel struct {
	RelayNodeID   string
	OriginNodeIDs []string
}

type Classification struct {
	NodeID            string
	Side              Side
	Confidence        Confidence
	NeedsConfirmation bool
	Reason            string
	Pinned            bool
}

var iranNameHints = []string{"ir", "iran", "tehran", "thr", "shatel", "mci", "irancell", "asiatech", "arvan", "pars"}
var abroadNameHints = []string{"de", "fsn", "fra", "nl", "ams", "fi", "hel", "uk", "us", "tr", "ist", "hetzner", "vultr", "do"}

func hintSide(name string) (Side, bool) {
	lower := strings.ToLower(name)
	tokens := strings.FieldsFunc(lower, func(r rune) bool {
		return r == '-' || r == '_' || r == '.' || r == ' '
	})
	for _, tok := range tokens {
		for _, h := range iranNameHints {
			if tok == h {
				return SideIran, true
			}
		}
		for _, h := range abroadNameHints {
			if tok == h {
				return SideAbroad, true
			}
		}
	}
	return "", false
}

// ClassifyNodes classifies NX Panel nodes using GeoIP/ASN as the primary signal,
// tunnel role as corroboration (flagging conflicts as low confidence), name
// hints last, and user-pinned overrides with highest priority.
func ClassifyNodes(nodes []Node, tunnels []Tunnel, pinned map[string]Side) map[string]Classification {
	isRelay := make(map[string]bool)
	isOrigin := make(map[string]bool)

	for _, t := range tunnels {
		if t.RelayNodeID != "" {
			isRelay[t.RelayNodeID] = true
		}
		for _, oid := range t.OriginNodeIDs {
			isOrigin[oid] = true
		}
	}

	out := make(map[string]Classification, len(nodes))
	for _, n := range nodes {
		// 0. User-pinned override always wins
		if pin, ok := pinned[n.ID]; ok && (pin == SideIran || pin == SideAbroad) {
			out[n.ID] = Classification{
				NodeID:     n.ID,
				Side:       pin,
				Confidence: ConfidenceHigh,
				Reason:     "User pinned on map",
				Pinned:     true,
			}
			continue
		}

		// 1. Primary signal: Offline GeoIP/ASN
		geoSide := Side("")
		if strings.EqualFold(n.Country, "IR") {
			geoSide = SideIran
		} else if n.Country != "" {
			geoSide = SideAbroad
		}

		// 2. Corroborating signal: Tunnel role
		tunnelSide := Side("")
		if isRelay[n.ID] && !isOrigin[n.ID] {
			tunnelSide = SideIran
		} else if isOrigin[n.ID] && !isRelay[n.ID] {
			tunnelSide = SideAbroad
		}

		if geoSide != "" {
			// Check for GeoIP vs Tunnel role conflict (e.g. relay hosted in Turkey)
			if tunnelSide != "" && tunnelSide != geoSide {
				out[n.ID] = Classification{
					NodeID:            n.ID,
					Side:              geoSide, // GeoIP is primary, but ask user to confirm
					Confidence:        ConfidenceLow,
					NeedsConfirmation: true,
					Reason:            fmt.Sprintf("Conflict: GeoIP=%s (%s) but tunnel role suggests %s", n.Country, geoSide, tunnelSide),
				}
				continue
			}

			reason := fmt.Sprintf("GeoIP %s", n.Country)
			if tunnelSide == geoSide {
				reason = fmt.Sprintf("GeoIP %s + tunnel role", n.Country)
			}
			out[n.ID] = Classification{
				NodeID:     n.ID,
				Side:       geoSide,
				Confidence: ConfidenceHigh,
				Reason:     reason,
			}
			continue
		}

		// 3. No GeoIP available: fall back to tunnel role
		if tunnelSide != "" {
			out[n.ID] = Classification{
				NodeID:     n.ID,
				Side:       tunnelSide,
				Confidence: ConfidenceMedium,
				Reason:     "Tunnel role (no GeoIP)",
			}
			continue
		}

		// 4. Weak fallback: name hints
		if hSide, ok := hintSide(n.Name); ok {
			out[n.ID] = Classification{
				NodeID:            n.ID,
				Side:              hSide,
				Confidence:        ConfidenceLow,
				NeedsConfirmation: true,
				Reason:            "Name hint only",
			}
			continue
		}

		out[n.ID] = Classification{
			NodeID:            n.ID,
			Side:              SideAbroad,
			Confidence:        ConfidenceLow,
			NeedsConfirmation: true,
			Reason:            "Unknown location",
		}
	}

	return out
}
