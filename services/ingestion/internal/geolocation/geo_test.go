package geolocation

import (
	"encoding/json"
	"errors"
	"github.com/neksora/neksora/services/ingestion/internal/config"
	"net/http/httptest"
	"net/netip"
	"os"
	"testing"

	"github.com/neksora/neksora/packages/contracts"
)

type resolverFunc func(netip.Addr) (contracts.Geo, error)

func (f resolverFunc) Lookup(ip netip.Addr) (contracts.Geo, error) { return f(ip) }

func TestTrustedProxyChain(t *testing.T) {
	e := Enricher{TrustedProxies: []netip.Prefix{netip.MustParsePrefix("10.0.0.0/8")}}
	for _, tc := range []struct{ peer, header, want string }{
		{"8.8.8.8:1234", "1.1.1.1", "8.8.8.8"},
		{"10.0.0.1:1234", "1.1.1.1, 10.0.0.2", "1.1.1.1"},
		{"10.0.0.1:1234", "1.1.1.1, 8.8.8.8", "8.8.8.8"},
		{"10.0.0.1:1234", "garbage", "invalid IP"},
		{"[::ffff:8.8.8.8]:1234", "1.1.1.1", "8.8.8.8"},
	} {
		r := httptest.NewRequest("POST", "/v1/batch", nil)
		r.RemoteAddr = tc.peer
		r.Header.Set("X-Forwarded-For", tc.header)
		if got := e.ClientIP(r).String(); got != tc.want {
			t.Fatalf("peer=%s got %s want %s", tc.peer, got, tc.want)
		}
	}
}
func TestEnrichmentOverridesClientGeoAndDoesNotLeakIP(t *testing.T) {
	for _, status := range []string{"resolved", "private_ip", "not_configured", "lookup_failed"} {
		t.Run(status, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/v1/batch", nil)
			r.RemoteAddr = "8.8.8.8:1234"
			e := Enricher{}
			switch status {
			case "private_ip":
				r.RemoteAddr = "127.0.0.1:1234"
			case "resolved":
				e.Database = resolverFunc(func(ip netip.Addr) (contracts.Geo, error) {
					if ip.String() != "8.8.8.8" {
						t.Fatal("wrong lookup IP")
					}
					return contracts.Geo{Status: "resolved", Source: "ip_database", CountryCode: "US", City: "Example"}, nil
				})
			case "lookup_failed":
				e.Database = resolverFunc(func(netip.Addr) (contracts.Geo, error) { return contracts.Geo{}, errors.New("failed") })
			}
			events := []contracts.Event{{Context: map[string]json.RawMessage{"geo": json.RawMessage(`{"city":"Spoofed"}`)}}}
			e.Enrich(r, events)
			var geo contracts.Geo
			if err := json.Unmarshal(events[0].Context["geo"], &geo); err != nil {
				t.Fatal(err)
			}
			if geo.Status != status {
				t.Fatalf("got %s want %s", geo.Status, status)
			}
			var fields map[string]any
			json.Unmarshal(events[0].Context["geo"], &fields)
			if fields["ip"] != nil || fields["city"] == "Spoofed" {
				t.Fatal("client spoofing or raw IP leak")
			}
		})
	}
}

func TestCityDatabaseIntegration(t *testing.T) {
	if os.Getenv("INGESTION_GEOIP_TEST") != "1" {
		t.Skip("requires installed local City MMDB")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	db, err := Open(c.GeoIPDB)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	geo, err := db.Lookup(netip.MustParseAddr("8.8.8.8"))
	if err != nil {
		t.Fatal(err)
	}
	if geo.Status != "resolved" || len(geo.CountryCode) != 2 {
		t.Fatal("public address did not resolve")
	}
	t.Logf("Public test IP resolved: country=%s city=%s source=%s", geo.CountryCode, geo.City, geo.Source)
}
