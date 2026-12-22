package main

import (
	"context"
	"testing"
	"time"

	"github.com/snihunter/sni-probe/internal/discover"
	"github.com/snihunter/sni-probe/internal/types"
)

// A cancelled discovery must end; it used to wait forever for workers that
// had already stopped.
func TestDiscoverStopsOnCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- discover.Run(ctx, types.DiscoverJob{CIDR: "127.0.0.0/23", RateLimit: 5000, TimeoutSec: 1, Workers: 1}, func(types.ProbeEvent) {})
	}()
	time.Sleep(50 * time.Millisecond)
	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("discover did not stop after cancel")
	}
}
