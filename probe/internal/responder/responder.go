package responder

import (
	"bufio"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"fmt"
	"math/big"
	"net"
	"sync"
	"time"
)

type Server struct {
	Port         int
	PayloadBytes int
	certCache    sync.Map
	privKey      *ecdsa.PrivateKey
}

func New(port int, payloadBytes int) (*Server, error) {
	if port <= 0 {
		port = 443
	}
	if payloadBytes <= 0 {
		payloadBytes = 512 * 1024
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	return &Server{
		Port:         port,
		PayloadBytes: payloadBytes,
		privKey:      key,
	}, nil
}

func (s *Server) certForSNI(sni string) (*tls.Certificate, error) {
	if sni == "" {
		sni = "localhost"
	}
	if cached, ok := s.certCache.Load(sni); ok {
		return cached.(*tls.Certificate), nil
	}

	serial, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 62))
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: sni},
		DNSNames:     []string{sni},
		NotBefore:    time.Now().Add(-1 * time.Hour),
		NotAfter:     time.Now().Add(24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}

	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &s.privKey.PublicKey, s.privKey)
	if err != nil {
		return nil, err
	}

	cert := &tls.Certificate{
		Certificate: [][]byte{der},
		PrivateKey:  s.privKey,
	}
	s.certCache.Store(sni, cert)
	return cert, nil
}

// Run starts the temporary TLS 1.3 responder and calls onReady(actualPort) once bound.
func (s *Server) Run(ctx context.Context, onReady func(port int)) error {
	tlsCfg := &tls.Config{
		MinVersion: tls.VersionTLS13,
		NextProtos: []string{"h2", "http/1.1"},
		GetCertificate: func(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
			return s.certForSNI(hello.ServerName)
		},
	}

	ln, err := tls.Listen("tcp", fmt.Sprintf(":%d", s.Port), tlsCfg)
	if err != nil {
		return fmt.Errorf("failed to bind responder on port %d: %w", s.Port, err)
	}
	defer ln.Close()

	actualPort := ln.Addr().(*net.TCPAddr).Port
	if onReady != nil {
		onReady(actualPort)
	}

	// Deterministic 32KB chunk for zero-allocation streaming
	chunk := make([]byte, 32*1024)
	for i := range chunk {
		chunk[i] = byte((i * 31) % 251)
	}

	go func() {
		<-ctx.Done()
		_ = ln.Close()
	}()

	for {
		conn, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			continue
		}
		go s.handleConn(conn, chunk)
	}
}

func (s *Server) handleConn(conn net.Conn, chunk []byte) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))

	reader := bufio.NewReader(conn)
	_, _ = reader.ReadString('\n')

	remaining := s.PayloadBytes
	for remaining > 0 {
		toWrite := len(chunk)
		if remaining < toWrite {
			toWrite = remaining
		}
		n, err := conn.Write(chunk[:toWrite])
		if err != nil || n == 0 {
			return
		}
		remaining -= n
	}
}
