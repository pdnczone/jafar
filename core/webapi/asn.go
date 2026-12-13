package webapi

import (
	"bufio"
	"compress/gzip"
	"net"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// AsnInfo mirrors asn.rs.
type AsnInfo struct {
	ASN     uint32
	Country string
	Org     string
	IsCDN   bool
}

type asnRange struct {
	start, end, asn uint32
	country, org    string
}

// AsnDB is the offline iptoasn table (ip2asn-v4-u32.tsv.gz) shipped with
// the server. It loads in the background; lookups return nothing until ready.
type AsnDB struct {
	mu     sync.RWMutex
	ranges []asnRange
}

var knownCDNASNs = map[uint32]bool{
	13335: true, 54113: true, 20940: true, 16625: true, 19551: true, 200325: true,
	15133: true, 30148: true, 22822: true, 60068: true, 209242: true,
}

func isCDNASN(asn uint32, org string) bool {
	if knownCDNASNs[asn] {
		return true
	}
	l := strings.ToLower(org)
	for _, k := range []string{"cloudflare", "fastly", "akamai", "cloudfront", "incapsula", "imperva", "cdn77", "bunny"} {
		if strings.Contains(l, k) {
			return true
		}
	}
	return false
}

// LoadAsnDB reads the gzipped TSV; a missing file yields an empty DB.
func LoadAsnDB(path string) (*AsnDB, error) {
	db := &AsnDB{}
	if path == "" {
		return db, nil
	}
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return db, nil
		}
		return db, err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return db, err
	}
	defer gz.Close()
	orgs := map[string]string{} // intern repeated org/country strings
	intern := func(s string) string {
		if v, ok := orgs[s]; ok {
			return v
		}
		orgs[s] = s
		return s
	}
	ranges := make([]asnRange, 0, 500000)
	sc := bufio.NewScanner(gz)
	sc.Buffer(make([]byte, 0, 64<<10), 1<<20)
	for sc.Scan() {
		parts := strings.SplitN(sc.Text(), "\t", 5)
		if len(parts) < 3 {
			continue
		}
		start, e1 := strconv.ParseUint(parts[0], 10, 32)
		end, e2 := strconv.ParseUint(parts[1], 10, 32)
		asn, e3 := strconv.ParseUint(parts[2], 10, 32)
		if e1 != nil || e2 != nil || e3 != nil || asn == 0 {
			continue
		}
		r := asnRange{start: uint32(start), end: uint32(end), asn: uint32(asn)}
		if len(parts) > 3 {
			r.country = intern(parts[3])
		}
		if len(parts) > 4 {
			r.org = intern(parts[4])
		}
		ranges = append(ranges, r)
	}
	sort.Slice(ranges, func(i, j int) bool { return ranges[i].start < ranges[j].start })
	db.mu.Lock()
	db.ranges = ranges
	db.mu.Unlock()
	return db, sc.Err()
}

func (d *AsnDB) Len() int {
	if d == nil {
		return 0
	}
	d.mu.RLock()
	defer d.mu.RUnlock()
	return len(d.ranges)
}

func (d *AsnDB) Lookup(ip string) *AsnInfo {
	if d == nil {
		return nil
	}
	parsed := net.ParseIP(strings.TrimSpace(ip)).To4()
	if parsed == nil {
		return nil
	}
	v := uint32(parsed[0])<<24 | uint32(parsed[1])<<16 | uint32(parsed[2])<<8 | uint32(parsed[3])
	d.mu.RLock()
	defer d.mu.RUnlock()
	i := sort.Search(len(d.ranges), func(i int) bool { return d.ranges[i].start > v })
	if i == 0 {
		return nil
	}
	r := d.ranges[i-1]
	if v < r.start || v > r.end {
		return nil
	}
	return &AsnInfo{ASN: r.asn, Country: r.country, Org: r.org, IsCDN: isCDNASN(r.asn, r.org)}
}
