package main

import (
	"context"
	"testing"
	"time"

	"github.com/snihunter/sni-probe/internal/discover"
	"github.com/snihunter/sni-probe/internal/reality"
	"github.com/snihunter/sni-probe/internal/responder"
)

func TestExpandCIDR(t *testing.T) {
	ips, err := discover.ExpandCIDR("198.51.100.0/29")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(ips) != 6 {
		t.Fatalf("expected 6 usable hosts in /29, got %d", len(ips))
	}
	if ips[0] != "198.51.100.1" || ips[5] != "198.51.100.6" {
		t.Fatalf("unexpected range endpoints: %v", ips)
	}

	if _, err := discover.ExpandCIDR("10.0.0.0/16"); err == nil {
		t.Fatalf("expected error for oversized /16 range")
	}
}

func TestRealityPathWithTempResponder(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	srv, err := responder.New(0, 128*1024)
	if err != nil {
		t.Fatalf("responder init failed: %v", err)
	}

	readyCh := make(chan int, 1)
	go func() {
		_ = srv.Run(ctx, func(port int) {
			readyCh <- port
		})
	}()

	var port int
	select {
	case port = <-readyCh:
	case <-time.After(3 * time.Second):
		t.Fatalf("responder did not become ready in time")
	}

	res := reality.TestPath(
		ctx,
		"127.0.0.1",
		port,
		"www.microsoft.com",
		"temp_responder",
		2,
		128*1024,
		3*time.Second,
	)
	if res.SuccessRate != 100.0 {
		t.Fatalf("expected 100%% success rate, got %.2f%% (status=%s)", res.SuccessRate, res.LastDpiStatus)
	}
	if res.ThroughputKbps == nil || *res.ThroughputKbps <= 0 {
		t.Fatalf("expected positive throughput kbps, got %v", res.ThroughputKbps)
	}
	if res.AvgMs == nil || *res.AvgMs <= 0 {
		t.Fatalf("expected positive avg latency ms, got %v", res.AvgMs)
	}
}
