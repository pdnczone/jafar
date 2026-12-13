package tcp

import (
	"context"
	"errors"
	"math"
	"net"
	"strings"
	"syscall"
	"time"
)

type Result struct {
	MinMs     *float64
	AvgMs     *float64
	JitterMs  *float64
	DpiStatus string
	Reachable bool
}

func ClassifyError(err error) string {
	if err == nil {
		return "ok"
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "timeout"
	}
	if errors.Is(err, syscall.ECONNRESET) || strings.Contains(strings.ToLower(err.Error()), "reset by peer") {
		return "rst"
	}
	if errors.Is(err, syscall.ECONNREFUSED) {
		return "refused"
	}
	if strings.Contains(strings.ToLower(err.Error()), "timeout") || strings.Contains(strings.ToLower(err.Error()), "deadline") {
		return "timeout"
	}
	return "error"
}

func Measure(ctx context.Context, target string, attempts int, timeout time.Duration) Result {
	if attempts < 1 {
		attempts = 3
	}
	dialer := &net.Dialer{Timeout: timeout}
	var samples []float64
	lastErrStatus := "ok"

	for i := 0; i < attempts; i++ {
		if ctx.Err() != nil {
			break
		}
		start := time.Now()
		conn, err := dialer.DialContext(ctx, "tcp", target)
		elapsed := float64(time.Since(start).Microseconds()) / 1000.0
		if err != nil {
			lastErrStatus = ClassifyError(err)
			continue
		}
		_ = conn.Close()
		samples = append(samples, elapsed)
	}

	if len(samples) == 0 {
		return Result{
			DpiStatus: lastErrStatus,
			Reachable: false,
		}
	}

	minVal := samples[0]
	sum := 0.0
	for _, s := range samples {
		if s < minVal {
			minVal = s
		}
		sum += s
	}
	avgVal := sum / float64(len(samples))

	// Mean absolute difference between consecutive samples (jitter)
	jitter := 0.0
	if len(samples) > 1 {
		diffSum := 0.0
		for i := 1; i < len(samples); i++ {
			diffSum += math.Abs(samples[i] - samples[i-1])
		}
		jitter = diffSum / float64(len(samples)-1)
	}

	minR := math.Round(minVal*100) / 100
	avgR := math.Round(avgVal*100) / 100
	jitR := math.Round(jitter*100) / 100

	return Result{
		MinMs:     &minR,
		AvgMs:     &avgR,
		JitterMs:  &jitR,
		DpiStatus: "ok",
		Reachable: true,
	}
}
