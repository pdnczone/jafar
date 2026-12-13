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

type TunnelMode string

const (
	TunnelModeReverse TunnelMode = "reverse"
	TunnelModeDirect  TunnelMode = "direct"
)

type Node struct {
	ID                string
	Name              string
	Address           string
	Country           string // From offline iptoasn GeoIP/ASN
	ASN               uint32
	HasRealityInbound bool
	AgentConnected    bool
}

type Tunnel struct {
	ID               string
	Name             string
	Mode             TunnelMode // "reverse" (default) or "direct"
	RelayNodeID      string
	OriginNodeIDs    []string
	ProfileID        string
	ProfileIsReality bool
	CurrentSNI       string
}

type Classification struct {
	NodeID            string
	Side              Side
	Confidence        Confidence
	NeedsConfirmation bool
	Reason            string
	Pinned            bool
}

type ApplyTargetKind string

const (
	ApplyTargetTunnelProfile ApplyTargetKind = "tunnel_profile" // tunnels:write
	ApplyTargetInbound       ApplyTargetKind = "inbound"        // pool:write
)

type TestPair struct {
	ID              string
	TunnelID        string // empty for direct non-tunnel setups
	TunnelName      string
	TunnelMode      TunnelMode // empty for direct non-tunnel setups
	ProbeNodeID     string     // Where jafar-agent runs uTLS Chrome probe
	ResponderNodeID string     // Where jafar-agent opens temporary responder
	DialDirection   string     // "abroad_to_iran" (reverse) or "iran_to_abroad" (direct)
	ApplyTarget     ApplyTargetKind
	RequiredScope   string // "tunnels:write" or "pool:write"
	CurrentSNI      string
}

// AgentLimits keeps jafar-agent invisible to real VPN users on nx-node hosts.
type AgentLimits struct {
	NiceLevel        int
	MemoryCapMB      int
	MaxConcurrency   int
	ResponderMinPort int
	ResponderMaxPort int
	AvoidPorts       []int
}

func DefaultAgentLimits() AgentLimits {
	return AgentLimits{
		NiceLevel:        15,
		MemoryCapMB:      128,
		MaxConcurrency:   8,
		ResponderMinPort: 44000,
		ResponderMaxPort: 45999,
		AvoidPorts:       []int{22, 80, 443, 62050}, // never collide with nx-node control port or Xray
	}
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
// tunnel role as corroboration (flagging conflicts as low confidence), REALITY
// inbounds ONLY for non-tunnel nodes, and user-pinned overrides with highest priority.
func ClassifyNodes(nodes []Node, tunnels []Tunnel, pinned map[string]Side) map[string]Classification {
	inTunnel := make(map[string]bool)
	isRelay := make(map[string]bool)
	isOrigin := make(map[string]bool)

	for _, t := range tunnels {
		if t.RelayNodeID != "" {
			inTunnel[t.RelayNodeID] = true
			isRelay[t.RelayNodeID] = true
		}
		for _, oid := range t.OriginNodeIDs {
			inTunnel[oid] = true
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

		// 4. REALITY inbound signal ONLY for non-tunnel nodes
		if !inTunnel[n.ID] && n.HasRealityInbound {
			out[n.ID] = Classification{
				NodeID:     n.ID,
				Side:       SideAbroad,
				Confidence: ConfidenceMedium,
				Reason:     "Direct REALITY inbound (no tunnel)",
			}
			continue
		}

		// 5. Weak fallback: name hints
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

// BuildTestPairs builds automatic test pairs with the exact dial direction,
// agent placement (probe vs responder), and apply target (tunnel profile vs inbound).
func BuildTestPairs(nodes []Node, tunnels []Tunnel, cls map[string]Classification) []TestPair {
	var pairs []TestPair
	nodeInTunnel := make(map[string]bool)

	// 1. Tunnel pairs (probe/responder placement depends on Reverse vs Direct mode)
	for _, t := range tunnels {
		if t.RelayNodeID != "" {
			nodeInTunnel[t.RelayNodeID] = true
		}
		mode := t.Mode
		if mode == "" {
			mode = TunnelModeReverse
		}

		for _, oid := range t.OriginNodeIDs {
			nodeInTunnel[oid] = true
			if mode == TunnelModeReverse {
				// Reverse (default): Origin dials Relay (Abroad -> Iran)
				pairs = append(pairs, TestPair{
					ID:              fmt.Sprintf("tunnel:%s:%s->%s", t.ID, oid, t.RelayNodeID),
					TunnelID:        t.ID,
					TunnelName:      t.Name,
					TunnelMode:      TunnelModeReverse,
					ProbeNodeID:     oid,
					ResponderNodeID: t.RelayNodeID,
					DialDirection:   "abroad_to_iran",
					ApplyTarget:     ApplyTargetTunnelProfile,
					RequiredScope:   "tunnels:write",
					CurrentSNI:      t.CurrentSNI,
				})
			} else {
				// Direct: Relay dials Origin (Iran -> Abroad)
				pairs = append(pairs, TestPair{
					ID:              fmt.Sprintf("tunnel:%s:%s->%s", t.ID, t.RelayNodeID, oid),
					TunnelID:        t.ID,
					TunnelName:      t.Name,
					TunnelMode:      TunnelModeDirect,
					ProbeNodeID:     t.RelayNodeID,
					ResponderNodeID: oid,
					DialDirection:   "iran_to_abroad",
					ApplyTarget:     ApplyTargetTunnelProfile,
					RequiredScope:   "tunnels:write",
					CurrentSNI:      t.CurrentSNI,
				})
			}
		}
	}

	// 2. Direct non-tunnel nodes serving REALITY inbounds
	var iranProbes []Node
	var directAbroadTargets []Node
	for _, n := range nodes {
		c := cls[n.ID]
		if c.Side == SideIran {
			iranProbes = append(iranProbes, n)
		} else if !nodeInTunnel[n.ID] && n.HasRealityInbound {
			directAbroadTargets = append(directAbroadTargets, n)
		}
	}

	for _, ir := range iranProbes {
		for _, ab := range directAbroadTargets {
			pairs = append(pairs, TestPair{
				ID:              fmt.Sprintf("direct:%s->%s", ir.ID, ab.ID),
				ProbeNodeID:     ir.ID,
				ResponderNodeID: ab.ID,
				DialDirection:   "iran_to_abroad",
				ApplyTarget:     ApplyTargetInbound,
				RequiredScope:   "pool:write",
			})
		}
	}

	return pairs
}
