package webapi

import (
	"math"
	"strings"
)

// The probe scores a domain before anyone knows which network its address
// belongs to: the ASN table lives here, not on the probed servers. It leaves
// both network parts neutral (proximity 0.4, non-CDN 1.0), and the score is a
// weighted sum, so the real values are applied afterwards as a correction.
// Keep the sub-scores in step with probe/internal/scoring/scoring.go and
// src-tauri/src/scanner.rs.
func applyAsnScore(r *ScanResult, w ScoringWeights, foreign *Server) {
	if !r.Eligible || r.ASN == nil {
		return
	}
	total := w.RealitySuccess + w.LatencyJitter + w.ASNProximity + w.NonCDN + w.NoRedirect + w.Stability
	if total <= 0 {
		w = DefaultSettings().Weights
		total = w.RealitySuccess + w.LatencyJitter + w.ASNProximity + w.NonCDN + w.NoRedirect + w.Stability
	}
	sameASN := foreign != nil && foreign.ASN != nil && *foreign.ASN == *r.ASN
	proximity := 0.35
	switch {
	case sameASN:
		proximity = 1
	case foreign != nil && deref(foreign.Country) != "" && strings.EqualFold(deref(foreign.Country), deref(r.Country)):
		proximity = 0.75
	}
	nonCDN, note := 1.0, "direct origin"
	if sameASN {
		note = "exact ASN match"
	} else if r.IsCDN {
		nonCDN, note = 0.2, "CDN"
	}
	score := r.Score + 100*((proximity-0.4)*w.ASNProximity+(nonCDN-1)*w.NonCDN)/total
	r.Score = math.Round(math.Min(100, math.Max(0, score))*10) / 10

	const clean = "clean TLS 1.3+h2"
	reason := deref(r.RecommendationReason)
	switch {
	case reason == "":
		reason = note
	case strings.HasSuffix(reason, clean):
		reason = strings.TrimSuffix(reason, clean) + note + " · " + clean
	default:
		reason += " · " + note
	}
	r.RecommendationReason = strp(reason)
}
