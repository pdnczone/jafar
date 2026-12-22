package nxclassify

import "testing"

func TestClassify_IranRelayDeOrigin(t *testing.T) {
	nodes := []Node{
		{ID: "n-ir", Name: "Tehran-Shatel-01", Country: "IR"},
		{ID: "n-de", Name: "Hetzner-FSN1-02", Country: "DE"},
	}
	tunnels := []Tunnel{
		{RelayNodeID: "n-ir", OriginNodeIDs: []string{"n-de"}},
	}

	cls := ClassifyNodes(nodes, tunnels, nil)
	if cls["n-ir"].Side != SideIran || cls["n-ir"].Confidence != ConfidenceHigh {
		t.Fatalf("expected n-ir to be high-confidence Iran, got %+v", cls["n-ir"])
	}
	if cls["n-de"].Side != SideAbroad || cls["n-de"].Confidence != ConfidenceHigh {
		t.Fatalf("expected n-de to be high-confidence Abroad, got %+v", cls["n-de"])
	}
}

func TestClassify_TurkeyRelayConflict(t *testing.T) {
	nodes := []Node{
		{ID: "n-tr", Name: "Istanbul-Relay", Country: "TR"},
		{ID: "n-de", Name: "Frankfurt-Origin", Country: "DE"},
	}
	tunnels := []Tunnel{
		{RelayNodeID: "n-tr", OriginNodeIDs: []string{"n-de"}},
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

func TestClassify_ConflictingSignalsOriginInIran(t *testing.T) {
	nodes := []Node{
		{ID: "n-weird", Name: "Tehran-02", Country: "IR"},
		{ID: "n-relay", Name: "Tehran-01", Country: "IR"},
	}
	tunnels := []Tunnel{
		{RelayNodeID: "n-relay", OriginNodeIDs: []string{"n-weird"}},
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
		{RelayNodeID: "n-tr"},
	}
	pinned := map[string]Side{"n-tr": SideIran}

	cls := ClassifyNodes(nodes, tunnels, pinned)
	c := cls["n-tr"]
	if c.Side != SideIran || !c.Pinned || c.NeedsConfirmation || c.Confidence != ConfidenceHigh {
		t.Fatalf("expected user pin to win cleanly, got %+v", c)
	}
}
