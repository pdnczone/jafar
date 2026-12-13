# Jafar SNI Database

Jafar ships with a verified database of **600+ REALITY-compatible SNI domains** (both foreign and Iranian), stored in `src-tauri/resources/sni-db.json` with a pinned SHA-256 manifest in `src-tauri/resources/sni-db.sha256`.

## Sources

1. **Curated REALITY targets** (`curated-reality`): high-volume cloud, CDN, OS/software update, gaming, news, e-commerce, and research/education domains (Microsoft, Apple, Google, Cloud/CDN providers, Linux mirrors, major storefronts).
2. **Iranian top sites** (`iranian-top-sites`): major Iranian e-commerce, media, cloud, university, and banking/government domains.
3. **Tranco Top-Sites List** (`tranco-top-1m`, https://tranco-list.eu/): public research-grade top-1M ranking of global domains, filtered to consumer web hosts.

## Build-Time Verification

Every candidate domain is verified live by `scripts/build-sni-db.go` before being accepted:

- **TLS 1.3** negotiated cleanly on TCP port 443
- **X25519** key exchange supported
- **HTTP/2 (`h2`)** ALPN negotiated
- **Valid certificate** covering the exact requested hostname
- **No cross-domain redirect** on `HEAD https://<domain>/` (same-registrable-domain redirects such as `example.com -> www.example.com` are allowed)

Candidates that fail any check are dropped.

## Iranian SNIs

Iranian domains are tagged `iran` (`country: "IR"`) and kept visible rather than hidden:

- Useful for **Iran-relay tunnel setups** or restricted-network scenarios.
- In a **direct REALITY setup**, the foreign server dials `dest` itself — a domain hosted only inside Iran may be slower or unreachable from abroad, so Jafar's scoring explains why foreign domains usually rank higher for direct setups.

## Rebuilding the Database

From a non-Iranian server or workstation with Go installed:

```bash
go run scripts/build-sni-db.go
```

This regenerates `src-tauri/resources/sni-db.json` and `src-tauri/resources/sni-db.sha256` and prints the full breakdown by country and category.

## Over-the-Air Updates

Jafar can update the SNI database without a new app release via the `update_sni_database` command, which downloads `sni-db.json` and `sni-db.sha256` from the latest GitHub release (`pdnczone/jafar`), falling back to the `pdnczone.com/dl/jafar/` mirror, and refuses any file whose SHA-256 does not match.
