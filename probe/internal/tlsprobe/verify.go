package tlsprobe

import (
	"crypto/x509"
	"time"
)

func x509VerifyOpts(domain string, intermediates []*x509.Certificate) x509.VerifyOptions {
	pool := x509.NewCertPool()
	for _, c := range intermediates {
		pool.AddCert(c)
	}
	return x509.VerifyOptions{
		DNSName:       domain,
		Intermediates: pool,
		CurrentTime:   time.Now(),
	}
}
