package scoring

import (
	"fmt"
	"math"
	"strings"
)

type Weights struct {
	RealitySuccess float64 `json:"realitySuccess"`
	LatencyJitter  float64 `json:"latencyJitter"`
	AsnProximity   float64 `json:"asnProximity"`
	NonCdn         float64 `json:"nonCdn"`
	NoRedirect     float64 `json:"noRedirect"`
	Stability      float64 `json:"stability"`
}

func DefaultWeights() Weights {
	return Weights{
		RealitySuccess: 35,
		LatencyJitter:  20,
		AsnProximity:   15,
		NonCdn:         12,
		NoRedirect:     8,
		Stability:      10,
	}
}

type AsnInfo struct {
	ASN     uint32 `json:"asn"`
	Country string `json:"country"`
	Org     string `json:"org"`
	IsCDN   bool   `json:"isCdn"`
}

type Input struct {
	DpiStatus               string
	TlsVersion              string
	TlsKeyExchange          string
	TlsAlpn                 string
	CertValid               bool
	CertSanMatch            bool
	TcpAvgMs                *float64
	TcpJitterMs             *float64
	HttpStatus              *int
	HttpRedirectCrossDomain bool
	RealitySuccessRate      *float64
	RealityThroughputKbps   *float64
}

type Context struct {
	ForeignASN          *uint32
	ForeignCountry      string
	HistoricalStability *float64 // 0..100
}

type Output struct {
	Eligible             bool    `json:"eligible"`
	DisqualifyReason     string  `json:"disqualifyReason,omitempty"`
	Score                float64 `json:"score"`
	RecommendationReason string  `json:"recommendationReason,omitempty"`
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// Evaluate checks hard VLESS REALITY requirements and computes a 0..100 weighted score.
// Hard requirements:
// 1. Reachable (DpiStatus == "ok")
// 2. TLS 1.3
// 3. X25519 key exchange
// 4. ALPN h2
// 5. Valid certificate whose SAN matches the SNI
func Evaluate(in Input, asn *AsnInfo, w Weights, ctx Context) Output {
	dpi := in.DpiStatus
	if dpi == "" {
		dpi = "error"
	}
	if dpi != "ok" {
		return Output{
			Eligible:         false,
			DisqualifyReason: fmt.Sprintf("Unreachable / DPI issue (%s)", dpi),
			Score:            0,
		}
	}

	if in.TlsVersion != "TLS 1.3" {
		got := in.TlsVersion
		if got == "" {
			got = "none"
		}
		return Output{
			Eligible:         false,
			DisqualifyReason: fmt.Sprintf("Requires TLS 1.3 (got %s)", got),
			Score:            0,
		}
	}

	if in.TlsKeyExchange != "X25519" {
		return Output{
			Eligible:         false,
			DisqualifyReason: "Missing X25519 key exchange",
			Score:            0,
		}
	}

	if in.TlsAlpn != "h2" {
		got := in.TlsAlpn
		if got == "" {
			got = "none"
		}
		return Output{
			Eligible:         false,
			DisqualifyReason: fmt.Sprintf("Requires ALPN h2 (got %s)", got),
			Score:            0,
		}
	}

	if !in.CertValid || !in.CertSanMatch {
		return Output{
			Eligible:         false,
			DisqualifyReason: "Certificate invalid or SAN mismatch",
			Score:            0,
		}
	}

	// If all weights are zero, fall back to defaults
	totalW := w.RealitySuccess + w.LatencyJitter + w.AsnProximity + w.NonCdn + w.NoRedirect + w.Stability
	if totalW <= 0 {
		w = DefaultWeights()
		totalW = w.RealitySuccess + w.LatencyJitter + w.AsnProximity + w.NonCdn + w.NoRedirect + w.Stability
	}

	// 1. REALITY path survival + throughput bonus
	realitySub := 0.5
	if in.RealitySuccessRate != nil {
		base := clamp(*in.RealitySuccessRate/100.0, 0, 1)
		tpBonus := 0.9 // neutral when throughput isn't measured (existing_xray mode)
		if in.RealityThroughputKbps != nil {
			kbps := *in.RealityThroughputKbps
			switch {
			case kbps >= 10000:
				tpBonus = 1.0
			case kbps >= 2000:
				tpBonus = 0.85
			case kbps > 0:
				tpBonus = 0.65
			}
		}
		realitySub = clamp(base*0.8+base*tpBonus*0.2, 0, 1)
	}

	// 2. Latency & jitter
	avgMs := 200.0
	if in.TcpAvgMs != nil {
		avgMs = *in.TcpAvgMs
	}
	jitterMs := 20.0
	if in.TcpJitterMs != nil {
		jitterMs = *in.TcpJitterMs
	}
	latencyPart := clamp(1.0-math.Max(0, avgMs-30.0)/320.0, 0, 1)
	jitterPart := clamp(1.0-(jitterMs/80.0), 0, 1)
	latencySub := clamp(latencyPart*0.75+jitterPart*0.25, 0, 1)

	// 3. ASN / country proximity to foreign server
	asnSub := 0.4
	sameASN := false
	if asn != nil {
		if ctx.ForeignASN != nil && asn.ASN == *ctx.ForeignASN {
			asnSub = 1.0
			sameASN = true
		} else if ctx.ForeignCountry != "" && strings.EqualFold(asn.Country, ctx.ForeignCountry) {
			asnSub = 0.75
		} else {
			asnSub = 0.35
		}
	}

	// 4. Non-CDN bonus (unless foreign server itself shares that ASN)
	isCDN := asn != nil && asn.IsCDN
	nonCdnSub := 1.0
	if isCDN && !sameASN {
		nonCdnSub = 0.2
	}

	// 5. No cross-domain redirect
	noRedirectSub := 1.0
	if in.HttpRedirectCrossDomain {
		noRedirectSub = 0.15
	} else if in.HttpStatus != nil && (*in.HttpStatus < 200 || *in.HttpStatus >= 400) {
		noRedirectSub = 0.65
	}

	// 6. Historical stability
	stabilitySub := 0.75
	if ctx.HistoricalStability != nil {
		stabilitySub = clamp(*ctx.HistoricalStability/100.0, 0, 1)
	}

	weighted := realitySub*w.RealitySuccess +
		latencySub*w.LatencyJitter +
		asnSub*w.AsnProximity +
		nonCdnSub*w.NonCdn +
		noRedirectSub*w.NoRedirect +
		stabilitySub*w.Stability

	finalScore := math.Round((weighted/totalW)*1000.0) / 10.0

	var reasons []string
	if in.RealitySuccessRate != nil {
		if in.RealityThroughputKbps != nil && *in.RealityThroughputKbps > 0 {
			reasons = append(reasons, fmt.Sprintf("%.0f%% REALITY pass (%.1f Mbps)", *in.RealitySuccessRate, *in.RealityThroughputKbps/1000.0))
		} else {
			reasons = append(reasons, fmt.Sprintf("%.0f%% REALITY pass", *in.RealitySuccessRate))
		}
	}
	if in.TcpAvgMs != nil {
		reasons = append(reasons, fmt.Sprintf("%.0fms RTT", *in.TcpAvgMs))
	}
	if sameASN {
		reasons = append(reasons, "exact ASN match")
	} else if asn != nil && !isCDN { // unknown network: the caller adds this part
		reasons = append(reasons, "direct origin")
	}
	if !in.HttpRedirectCrossDomain {
		reasons = append(reasons, "clean TLS 1.3+h2")
	}

	return Output{
		Eligible:             true,
		Score:                finalScore,
		RecommendationReason: strings.Join(reasons, " · "),
	}
}
