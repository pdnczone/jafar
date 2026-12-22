# Jafar SNI Database

Jafar ships with a **TLS 1.3 + h2 checked** database of **500+ REALITY-compatible SNI domains** (both foreign and Iranian), stored in `src-tauri/resources/sni-db.json` with a pinned SHA-256 manifest in `src-tauri/resources/sni-db.sha256`.

> **Note:** Build-time checks run outside Iran and verify TLS 1.3, X25519, h2 ALPN, valid certificate, and no cross-domain redirect. Real reachability from inside Iran is measured live when you scan from your Iran server or PC.

## Sources

1. **Curated REALITY targets** (`curated-reality`): high-volume cloud, CDN, OS/software update, gaming, e-commerce, and research/education domains.
2. **Iranian top sites** (`iranian-top-sites`): major Iranian e-commerce, media, cloud, university, and banking/government domains.
3. **Tranco Top-Sites List** (`tranco-top-1m`, https://tranco-list.eu/): public research-grade top-1M ranking of global domains, filtered to clean consumer web hosts.

## Filtering (Iran-Blocked & Ad/Tracker Exclusion)

Before probing, `scripts/build-sni-db.go` drops any candidate whose **registrable domain** (eTLD+1, covering `www.` and all subdomains) appears on:

- **`scripts/iran-blocked.txt`**: known Iran-filtered domains (social networks, messengers, foreign news, streaming, VPN/privacy, adult/gambling). Base source: [Citizen Lab / OONI Iran test-lists](https://github.com/citizenlab/test-lists/blob/master/lists/ir.csv) plus manual additions.
- **`scripts/ad-trackers.txt`** + **[Peter Lowe's Ad and Tracking Server list](https://pgl.yoyo.org/adservers/)**: ad-tech and analytics domains that make poor REALITY camouflage.

Domains that a live scan from Iran observes as SNI-blocked (`rst` / `timeout` / `0%` REALITY pass) are remembered locally in SQLite and automatically sorted to the end of future quick passes (never deleted, since filtering changes over time).

## Build-Time Checks (Outside Iran)

Every clean candidate is checked by `scripts/build-sni-db.go`:

- **TLS 1.3** negotiated cleanly on TCP port 443
- **X25519** key exchange supported
- **HTTP/2 (`h2`)** ALPN negotiated
- **Valid certificate** covering the exact requested hostname
- **No cross-domain redirect** on `HEAD https://<domain>/`

## Iranian SNIs

Iranian domains are tagged `iran` (`country: "IR"`) and kept visible with a contextual note:

- Fit **Iran-relay tunnels** and **international internet shutdowns**.
- A large scan sends the best 50 foreign **and** the best 50 Iranian domains to the REALITY path (tunnel) test.
- Entries tagged `iran-only` are hosted in Iran and did not answer from abroad at build time. Only a scan from Iran can judge them.
- In a **direct REALITY setup**, the foreign server dials `dest` itself, so an Iran-only host may be slower or unreachable from abroad.

## Rebuilding

```bash
go run scripts/build-sni-db.go         # everything
go run scripts/build-sni-db.go -iran   # only add new sites from scripts/iran-candidates.txt
```

## Over-the-Air Updates

`update_sni_database` downloads `sni-db.json` and `sni-db.sha256` from the latest GitHub release (`pdnczone/jafar`), falling back to `https://pdnczone.com/dl/jafar/`, and refuses any file whose SHA-256 does not match.
