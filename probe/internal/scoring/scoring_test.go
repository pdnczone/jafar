package scoring

import "testing"

func ptrF(v float64) *float64 { return &v }
func ptrI(v int) *int         { return &v }
func ptrU(v uint32) *uint32   { return &v }

func goodInput() Input {
	return Input{
		DpiStatus:               "ok",
		TlsVersion:              "TLS 1.3",
		TlsKeyExchange:          "X25519",
		TlsAlpn:                 "h2",
		CertValid:               true,
		CertSanMatch:            true,
		TcpAvgMs:                ptrF(38.0),
		TcpJitterMs:             ptrF(3.0),
		HttpStatus:              ptrI(200),
		HttpRedirectCrossDomain: false,
		RealitySuccessRate:      ptrF(100.0),
		RealityThroughputKbps:   ptrF(15000.0),
	}
}

func TestDisqualifiesHardRequirements(t *testing.T) {
	w := DefaultWeights()

	cases := []struct {
		name   string
		mutate func(*Input)
	}{
		{"dpi_rst", func(i *Input) { i.DpiStatus = "rst" }},
		{"tls12", func(i *Input) { i.TlsVersion = "TLS 1.2" }},
		{"no_x25519", func(i *Input) { i.TlsKeyExchange = "P-256" }},
		{"no_h2", func(i *Input) { i.TlsAlpn = "http/1.1" }},
		{"invalid_cert", func(i *Input) { i.CertValid = false }},
		{"san_mismatch", func(i *Input) { i.CertSanMatch = false }},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := goodInput()
			tc.mutate(&in)
			out := Evaluate(in, nil, w, Context{})
			if out.Eligible {
				t.Fatalf("expected disqualified for %s, got eligible (score=%.1f)", tc.name, out.Score)
			}
			if out.Score != 0 {
				t.Fatalf("expected score 0, got %.1f", out.Score)
			}
			if out.DisqualifyReason == "" {
				t.Fatalf("expected non-empty disqualify reason")
			}
		})
	}
}

func TestRanksSameAsnDirectHigherThanCdnRedirect(t *testing.T) {
	w := DefaultWeights()
	ctx := Context{
		ForeignASN:          ptrU(24940),
		ForeignCountry:      "DE",
		HistoricalStability: ptrF(98.0),
	}

	hetzner := &AsnInfo{ASN: 24940, Country: "DE", Org: "HETZNER-AS", IsCDN: false}
	cf := &AsnInfo{ASN: 13335, Country: "US", Org: "CLOUDFLARENET", IsCDN: true}

	inGood := goodInput()
	inBad := goodInput()
	inBad.HttpRedirectCrossDomain = true
	inBad.RealitySuccessRate = ptrF(60.0)
	inBad.RealityThroughputKbps = ptrF(1500.0)

	sGood := Evaluate(inGood, hetzner, w, ctx)
	sBad := Evaluate(inBad, cf, w, ctx)

	if !sGood.Eligible || !sBad.Eligible {
		t.Fatalf("expected both eligible")
	}
	if sGood.Score <= sBad.Score+20.0 {
		t.Fatalf("expected good score (%.1f) >> bad score (%.1f)", sGood.Score, sBad.Score)
	}
	if sGood.RecommendationReason == "" {
		t.Fatalf("expected recommendation reason")
	}
}

func TestCustomWeightsRespected(t *testing.T) {
	inFast := goodInput()
	inFast.TcpAvgMs = ptrF(25.0)
	inFast.RealitySuccessRate = ptrF(60.0)

	inReliable := goodInput()
	inReliable.TcpAvgMs = ptrF(280.0)
	inReliable.RealitySuccessRate = ptrF(100.0)

	// Prioritize latency heavily
	wLatency := Weights{LatencyJitter: 90, RealitySuccess: 10}
	if Evaluate(inFast, nil, wLatency, Context{}).Score <= Evaluate(inReliable, nil, wLatency, Context{}).Score {
		t.Fatalf("expected fast SNI to win when latency weight dominates")
	}

	// Prioritize REALITY survival heavily
	wReality := Weights{LatencyJitter: 10, RealitySuccess: 90}
	if Evaluate(inReliable, nil, wReality, Context{}).Score <= Evaluate(inFast, nil, wReality, Context{}).Score {
		t.Fatalf("expected reliable SNI to win when reality weight dominates")
	}
}
