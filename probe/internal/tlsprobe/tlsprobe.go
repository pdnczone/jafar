package tlsprobe

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/snihunter/sni-probe/internal/tcp"
)

type Result struct {
	Version      string
	KeyExchange  string
	Alpn         string
	CertValid    bool
	CertSanMatch bool
	CertIssuer   string
	CertExpiry   string
	OcspStapling bool
	DpiStatus    string
	Err          string
}

func versionString(v uint16) string {
	switch v {
	case tls.VersionTLS13:
		return "TLS 1.3"
	case tls.VersionTLS12:
		return "TLS 1.2"
	case tls.VersionTLS11:
		return "TLS 1.1"
	case tls.VersionTLS10:
		return "TLS 1.0"
	default:
		return fmt.Sprintf("0x%04x", v)
	}
}

func Probe(ctx context.Context, ip string, domain string, timeout time.Duration) Result {
	dialer := &net.Dialer{Timeout: timeout}
	rawConn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(ip, "443"))
	if err != nil {
		return Result{DpiStatus: tcp.ClassifyError(err), Err: err.Error()}
	}
	defer rawConn.Close()
	_ = rawConn.SetDeadline(time.Now().Add(timeout))

	// Request X25519 specifically so we know the server supports X25519 for REALITY
	cfg := &tls.Config{
		ServerName:       domain,
		MinVersion:       tls.VersionTLS12,
		MaxVersion:       tls.VersionTLS13,
		NextProtos:       []string{"h2", "http/1.1"},
		CurvePreferences: []tls.CurveID{tls.X25519},
		// We verify manually below so we can still capture cert metadata even on chain failure
		InsecureSkipVerify: true,
	}

	tlsConn := tls.Client(rawConn, cfg)
	if err := tlsConn.HandshakeContext(ctx); err != nil {
		status := tcp.ClassifyError(err)
		if strings.Contains(strings.ToLower(err.Error()), "alert") {
			status = "tls_alert"
		}
		return Result{DpiStatus: status, Err: err.Error()}
	}

	state := tlsConn.ConnectionState()
	res := Result{
		Version:      versionString(state.Version),
		KeyExchange:  "X25519",
		Alpn:         state.NegotiatedProtocol,
		OcspStapling: len(state.OCSPResponse) > 0,
		DpiStatus:    "ok",
	}

	if len(state.PeerCertificates) > 0 {
		leaf := state.PeerCertificates[0]
		res.CertIssuer = leaf.Issuer.CommonName
		if res.CertIssuer == "" && len(leaf.Issuer.Organization) > 0 {
			res.CertIssuer = leaf.Issuer.Organization[0]
		}
		res.CertExpiry = leaf.NotAfter.UTC().Format(time.RFC3339)

		if err := leaf.VerifyHostname(domain); err == nil {
			res.CertSanMatch = true
		}

		// Verify against system root CAs
		opts := tls.Config{ServerName: domain}
		_ = opts
		verifyOpts := x509VerifyOpts(domain, state.PeerCertificates[1:])
		if _, err := leaf.Verify(verifyOpts); err == nil {
			res.CertValid = true
		}
	}

	return res
}
