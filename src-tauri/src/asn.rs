use std::fs::File;
use std::io::{BufRead, BufReader};
use std::net::Ipv4Addr;
use std::path::Path;

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsnInfo {
    pub asn: u32,
    pub country: String,
    pub org: String,
    pub is_cdn: bool,
}

#[derive(Debug, Clone)]
struct AsnRange {
    start: u32,
    end: u32,
    asn: u32,
    country: String,
    org: String,
}

pub struct AsnDb {
    ranges: Vec<AsnRange>,
}

const KNOWN_CDN_ASNS: &[u32] = &[
    13335,  // Cloudflare
    54113,  // Fastly
    20940,  // Akamai
    16625,  // Akamai
    19551,  // Imperva / Incapsula
    200325, // BunnyCDN
    15133,  // Edgio / Edgecast
    30148,  // Sucuri
    22822,  // Limelight
    60068,  // Datacamp / CDN77
    209242, // Cloudflare Spectrum
];

pub fn is_cdn_asn(asn: u32, org: &str) -> bool {
    if KNOWN_CDN_ASNS.contains(&asn) {
        return true;
    }
    let lower = org.to_lowercase();
    lower.contains("cloudflare")
        || lower.contains("fastly")
        || lower.contains("akamai")
        || lower.contains("cloudfront")
        || lower.contains("incapsula")
        || lower.contains("imperva")
        || lower.contains("cdn77")
        || lower.contains("bunny")
}

impl AsnDb {
    pub fn empty() -> Self {
        Self { ranges: Vec::new() }
    }

    pub fn load_from_gzip(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open ASN DB: {}", e))?;
        let gz = GzDecoder::new(file);
        let reader = BufReader::new(gz);
        let mut ranges = Vec::with_capacity(500_000);

        for line in reader.lines() {
            let line = match line {
                Ok(l) => l,
                Err(_) => continue,
            };
            let mut parts = line.splitn(5, '\t');
            let start = match parts.next().and_then(|s| s.parse::<u32>().ok()) {
                Some(v) => v,
                None => continue,
            };
            let end = match parts.next().and_then(|s| s.parse::<u32>().ok()) {
                Some(v) => v,
                None => continue,
            };
            let asn = match parts.next().and_then(|s| s.parse::<u32>().ok()) {
                Some(v) if v > 0 => v,
                _ => continue,
            };
            let country = parts.next().unwrap_or("").to_string();
            let org = parts.next().unwrap_or("").to_string();
            ranges.push(AsnRange {
                start,
                end,
                asn,
                country,
                org,
            });
        }

        ranges.sort_unstable_by_key(|r| r.start);
        Ok(Self { ranges })
    }

    pub fn len(&self) -> usize {
        self.ranges.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ranges.is_empty()
    }

    pub fn lookup_ipv4(&self, ip_str: &str) -> Option<AsnInfo> {
        let ip: Ipv4Addr = ip_str.trim().parse().ok()?;
        let val = u32::from(ip);
        let idx = self.ranges.partition_point(|r| r.start <= val);
        if idx == 0 {
            return None;
        }
        let candidate = &self.ranges[idx - 1];
        if val >= candidate.start && val <= candidate.end {
            Some(AsnInfo {
                asn: candidate.asn,
                country: candidate.country.clone(),
                org: candidate.org.clone(),
                is_cdn: is_cdn_asn(candidate.asn, &candidate.org),
            })
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_cdn_asns() {
        assert!(is_cdn_asn(13335, "CLOUDFLARENET"));
        assert!(is_cdn_asn(54113, "FASTLY"));
        assert!(!is_cdn_asn(24940, "HETZNER-AS"));
        assert!(!is_cdn_asn(8075, "MICROSOFT-CORP-MSN-AS-BLOCK"));
    }

    #[test]
    fn binary_search_ipv4_lookup() {
        let start = u32::from(Ipv4Addr::new(1, 1, 1, 0));
        let end = u32::from(Ipv4Addr::new(1, 1, 1, 255));
        let db = AsnDb {
            ranges: vec![AsnRange {
                start,
                end,
                asn: 13335,
                country: "US".into(),
                org: "CLOUDFLARENET".into(),
            }],
        };
        let found = db.lookup_ipv4("1.1.1.1").expect("should find 1.1.1.1");
        assert_eq!(found.asn, 13335);
        assert!(found.is_cdn);
        assert!(db.lookup_ipv4("8.8.8.8").is_none());
    }
}
