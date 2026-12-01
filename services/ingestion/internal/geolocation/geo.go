// Package geolocation enriches events without forwarding or persisting client IPs.
package geolocation

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"strings"

	"github.com/neksora/neksora/packages/contracts"
	"github.com/oschwald/maxminddb-golang/v2"
)

type Resolver interface {
	Lookup(netip.Addr) (contracts.Geo, error)
}
type Database struct{ reader *maxminddb.Reader }

func Open(path string) (*Database, error) {
	reader, err := maxminddb.Open(path)
	if err != nil {
		return nil, errors.New("cannot open GeoIP MMDB database")
	}
	if !strings.Contains(strings.ToLower(reader.Metadata.DatabaseType), "city") {
		reader.Close()
		return nil, errors.New("GeoIP database must contain city records")
	}
	return &Database{reader: reader}, nil
}
func (d *Database) Close() error { return d.reader.Close() }
func (d *Database) Lookup(ip netip.Addr) (contracts.Geo, error) {
	var record struct {
		Country struct {
			ISOCode string            `maxminddb:"iso_code"`
			Names   map[string]string `maxminddb:"names"`
		} `maxminddb:"country"`
		City struct {
			Names map[string]string `maxminddb:"names"`
		} `maxminddb:"city"`
		Subdivisions []struct {
			Names map[string]string `maxminddb:"names"`
		} `maxminddb:"subdivisions"`
		Location struct {
			Timezone string `maxminddb:"time_zone"`
		} `maxminddb:"location"`
	}
	result := d.reader.Lookup(ip)
	if err := result.Decode(&record); err != nil {
		return contracts.Geo{}, err
	}
	geo := contracts.Geo{Status: "not_found", Source: "ip_database"}
	if !result.Found() || len(record.Country.ISOCode) != 2 {
		return geo, nil
	}
	geo.Status = "resolved"
	geo.CountryCode = record.Country.ISOCode
	geo.Country = record.Country.Names["en"]
	geo.City = record.City.Names["en"]
	geo.Timezone = record.Location.Timezone
	if len(record.Subdivisions) > 0 {
		geo.Region = record.Subdivisions[0].Names["en"]
	}
	return geo, nil
}

type Enricher struct {
	Database       Resolver
	TrustedProxies []netip.Prefix
}

func (e Enricher) trusted(ip netip.Addr) bool {
	for _, prefix := range e.TrustedProxies {
		if prefix.Contains(ip) {
			return true
		}
	}
	return false
}

// Walk X-Forwarded-For from the socket peer toward the client, stopping at the
// first untrusted hop. Direct clients cannot choose their location with headers.
func (e Enricher) ClientIP(r *http.Request) netip.Addr {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}
	}
	peer = peer.Unmap()
	if !e.trusted(peer) {
		return peer
	}
	forwarded := strings.Join(r.Header.Values("X-Forwarded-For"), ",")
	if forwarded == "" {
		return peer
	}
	hops := strings.Split(forwarded, ",")
	if len(hops) > 32 {
		return netip.Addr{}
	}
	current := peer
	for i := len(hops) - 1; i >= 0 && e.trusted(current); i-- {
		next, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
		if err != nil {
			return netip.Addr{}
		}
		current = next.Unmap()
	}
	return current
}

func (e Enricher) Enrich(r *http.Request, events []contracts.Event) {
	ip := e.ClientIP(r)
	raw, _ := json.Marshal(e.Lookup(ip))
	for i := range events {
		events[i].Context["geo"] = raw
	}
}

func (e Enricher) Lookup(ip netip.Addr) contracts.Geo {
	geo := contracts.Geo{Status: "not_configured", Source: "none"}
	switch {
	case !ip.IsValid():
		geo.Status = "not_found"
	case !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast():
		geo.Status = "private_ip"
	case e.Database != nil:
		var err error
		geo, err = e.Database.Lookup(ip)
		if err != nil {
			geo = contracts.Geo{Status: "lookup_failed", Source: "ip_database"}
		}
	}
	return geo
}
