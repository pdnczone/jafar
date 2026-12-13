package reality

import (
	"context"
	"io"
	"math"
	"net"
	"strconv"
	"time"

	utls "github.com/refraction-networking/utls"
	"github.com/snihunter/sni-probe/internal/tcp"
)

type Result struct {
	SuccessRate    float64
	AvgMs          *float64
	ThroughputKbps *float64
	LastDpiStatus  string
}

// TestPath sends a real Chrome-fingerprinted TLS ClientHello (via uTLS) carrying
// `candidateSNI` to `foreignHost:foreignPort`.
// - In "temp_responder" mode, the foreign probe completes the TLS 1.3 handshake with
//   an ephemeral cert and streams `payloadBytes` (default 512 KB) to measure both
//   handshake survival and DPI throttling/throughput.
// - In "existing_xray" mode, we verify whether the uTLS Chrome handshake survives
//   without DPI RST or silent timeout.
func TestPath(
	ctx context.Context,
	foreignHost string,
	foreignPort int,
	candidateSNI string,
	mode string,
	attempts int,
	payloadBytes int,
	timeout time.Duration,
) Result {
	if attempts < 1 {
		attempts = 5
	}
	if foreignPort <= 0 {
		foreignPort = 443
	}
	if payloadBytes <= 0 {
		payloadBytes = 512 * 1024 // 512 KB default
	}

	addr := net.JoinHostPort(foreignHost, strconv.Itoa(foreignPort))
	dialer := &net.Dialer{Timeout: timeout}

	successes := 0
	var latencies []float64
	var throughputs []float64
	lastStatus := "ok"

	for i := 0; i < attempts; i++ {
		if ctx.Err() != nil {
			break
		}

		start := time.Now()
		rawConn, err := dialer.DialContext(ctx, "tcp", addr)
		if err != nil {
			lastStatus = tcp.ClassifyError(err)
			continue
		}

		_ = rawConn.SetDeadline(time.Now().Add(timeout))
		uConn := utls.UClient(rawConn, &utls.Config{
			ServerName:         candidateSNI,
			InsecureSkipVerify: true, // Foreign responder uses ephemeral cert / Xray REALITY uses custom auth
		}, utls.HelloChrome_Auto)

		err = uConn.HandshakeContext(ctx)
		hsMs := float64(time.Since(start).Microseconds()) / 1000.0
		if err != nil {
			_ = uConn.Close()
			lastStatus = tcp.ClassifyError(err)
			continue
		}

		if mode == "temp_responder" {
			// Request throughput test stream and read until EOF or payloadBytes
			_, _ = uConn.Write([]byte("SNIHUNTER_STREAM\n"))
			streamStart := time.Now()
			n, readErr := io.CopyN(io.Discard, uConn, int64(payloadBytes))
			streamDur := time.Since(streamStart).Seconds()
			_ = uConn.Close()

			if readErr != nil && readErr != io.EOF && n < int64(payloadBytes/4) {
				lastStatus = tcp.ClassifyError(readErr)
				continue
			}

			successes++
			latencies = append(latencies, hsMs)
			if streamDur > 0 && n > 0 {
				kbps := (float64(n) * 8.0 / 1000.0) / streamDur
				throughputs = append(throughputs, kbps)
			}
		} else {
			// existing_xray mode: handshake survived without DPI RST/drop
			_ = uConn.Close()
			successes++
			latencies = append(latencies, hsMs)
		}
	}

	rate := math.Round((float64(successes)/float64(attempts))*10000) / 100.0
	res := Result{
		SuccessRate:   rate,
		LastDpiStatus: lastStatus,
	}

	if len(latencies) > 0 {
		sum := 0.0
		for _, v := range latencies {
			sum += v
		}
		avg := math.Round((sum/float64(len(latencies)))*100) / 100
		res.AvgMs = &avg
	}

	if len(throughputs) > 0 {
		sum := 0.0
		for _, v := range throughputs {
			sum += v
		}
		avgKbps := math.Round((sum/float64(len(throughputs)))*10) / 10
		res.ThroughputKbps = &avgKbps
	}

	return res
}
