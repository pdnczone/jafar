package nxclassify

import "testing"

func TestClassifyAndPairs_IranRelayDeOriginReverse(t *testing.T) {
	nodes := []Node{
		{ID: "n-ir", Name: "Tehran-Shatel-01", Country: "IR", HasRealityInbound: true},
		{ID: "n-de", Name: "Hetzner-FSN1-02", Country: "DE", HasRealityInbound: false},
	}
	tunnels := []Tunnel{
		{
			ID:               "tun-1",
			Name:             "tunnel-eu",
			Mode:             TunnelModeReverse,
			RelayNodeID:      "n-ir",
			OriginNodeIDs:    []string{"n-de"},
			ProfileID:        "prof-1",
			ProfileIsReality: true,
			CurrentSNI:       "swcdn.apple.com",
		},
	}

	cls := ClassifyNodes(nodes, tunnels, nil)
	if cls["n-ir"].Side != SideIran || cls["n-ir"].Confidence != ConfidenceHigh {
		t.Fatalf("expected n-ir to be high-confidence Iran, got %+v", cls["n-ir"])
	}
	if cls["n-de"].Side != SideAbroad || cls["n-de"].Confidence != ConfidenceHigh {
		t.Fatalf("expected n-de to be high-confidence Abroad, got %+v", cls["n-de"])
	}

	pairs := BuildTestPairs(nodes, tunnels, cls)
	if len(pairs) != 1 {
		t.Fatalf("expected 1 pair, got %d", len(pairs))
	}
	p := pairs[0]
	// Reverse tunnel: Origin (DE) dials Relay (IR), probe on DE, responder on IR, apply to tunnel profile
	if p.ProbeNodeID != "n-de" || p.ResponderNodeID != "n-ir" {
		t.Fatalf("reverse tunnel wrong agent placement: %+v", p)
	}
	if p.DialDirection != "abroad_to_iran" || p.ApplyTarget != ApplyTargetTunnelProfile || p.RequiredScope != "tunnels:write" {
		t.Fatalf("reverse tunnel wrong direction/target: %+v", p)
	}
}

func TestClassify_TurkeyRelayConflict(t *testing.T) {
	nodes := []Node{
		{ID: "n-tr", Name: "Istanbul-Relay", Country: "TR"},
		{ID: "n-de", Name: "Frankfurt-Origin", Country: "DE"},
	}
	tunnels := []Tunnel{
		{ID: "tun-tr", Name: "tunnel-tr", Mode: TunnelModeDirect, RelayNodeID: "n-tr", OriginNodeIDs: []string{"n-de"}},
	}

	cls := ClassifyNodes(nodes, tunnels, nil)
	c := cls["n-tr"]
	if c.Side != SideAbroad {
		t.Fatalf("expected GeoIP primary (Abroad) for TR relay, got %s", c.Side)
	}
	if c.Confidence != ConfidenceLow || !c.NeedsConfirmation {
		t.Fatalf("expected low confidence + NeedsConfirmation for TR relay conflict, got %+v", c)
	}
}

func TestClassifyAndPairs_DirectWithoutTunnels(t *testing.T) {
	nodes := []Node{
		{ID: "n-ir", Name: "Iran-Probe", Country: "IR"},
		{ID: "n-nl", Name: "Vultr-AMS-03", Country: "", HasRealityInbound: true},
	}

	cls := ClassifyNodes(nodes, nil, nil)
	if cls["n-nl"].Side != SideAbroad || cls["n-nl"].Confidence != ConfidenceMedium {
		t.Fatalf("expected non-tunnel REALITY inbound node to be Abroad medium, got %+v", cls["n-nl"])
	}

	pairs := BuildTestPairs(nodes, nil, cls)
	if len(pairs) != 1 {
		t.Fatalf("expected 1 direct pair, got %d", len(pairs))
	}
	p := pairs[0]
	if p.ProbeNodeID != "n-ir" || p.ResponderNodeID != "n-nl" || p.ApplyTarget != ApplyTargetInbound || p.RequiredScope != "pool:write" {
		t.Fatalf("direct pair mismatch: %+v", p)
	}
}

func TestClassify_ConflictingSignalsOriginInIran(t *testing.T) {
	nodes := []Node{
		{ID: "n-weird", Name: "Tehran-02", Country: "IR"},
		{ID: "n-relay", Name: "Tehran-01", Country: "IR"},
	}
	tunnels := []Tunnel{
		{ID: "tun-x", Name: "tunnel-x", Mode: TunnelModeReverse, RelayNodeID: "n-relay", OriginNodeIDs: []string{"n-weird"}},
	}

	cls := ClassifyNodes(nodes, tunnels, nil)
	if !cls["n-weird"].NeedsConfirmation || cls["n-weird"].Confidence != ConfidenceLow {
		t.Fatalf("expected conflict for IR origin node, got %+v", cls["n-weird"])
	}
}

func TestClassify_UserPinnedOverride(t *testing.T) {
	nodes := []Node{
		{ID: "n-tr", Name: "Istanbul-Relay", Country: "TR"},
	}
	tunnels := []Tunnel{
		{ID: "tun-tr", Name: "tunnel-tr", Mode: TunnelModeReverse, RelayNodeID: "n-tr"},
	}
	pinned := map[string]Side{"n-tr": SideIran}

	cls := ClassifyNodes(nodes, tunnels, pinned)
	c := cls["n-tr"]
	if c.Side != SideIran || !c.Pinned || c.NeedsConfirmation || c.Confidence != ConfidenceHigh {
		t.Fatalf("expected user pin to win cleanly, got %+v", c)
	}
}
