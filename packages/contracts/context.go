package contracts

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"
	_ "time/tzdata"
)

// Geo is resolved by ingestion. Raw IP addresses never enter the event envelope.
type Geo struct {
	Status      string `json:"status"`
	Source      string `json:"source"`
	CountryCode string `json:"country_code,omitempty"`
	Country     string `json:"country,omitempty"`
	Region      string `json:"region,omitempty"`
	City        string `json:"city,omitempty"`
	Timezone    string `json:"timezone,omitempty"`
}

func object(raw json.RawMessage, target any) bool {
	return len(raw) > 0 && bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{")) && json.Unmarshal(raw, target) == nil
}

func validateContext(e Event) error {
	fail := func() error { return errors.New("invalid analytics context") }
	if raw, ok := e.Context["timezone"]; ok {
		var name string
		if json.Unmarshal(raw, &name) != nil || name == "" || len(name) > 128 || strings.Contains(name, "..") || strings.HasPrefix(name, "/") {
			return fail()
		}
		if _, err := time.LoadLocation(name); err != nil {
			return fail()
		}
	}
	if raw, ok := e.Context["timezone_offset_minutes"]; ok {
		var value int
		if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) || json.Unmarshal(raw, &value) != nil || value < -840 || value > 840 {
			return fail()
		}
	}
	if raw, ok := e.Context["visitor_type"]; ok {
		var value string
		if json.Unmarshal(raw, &value) != nil || (value != "new" && value != "returning") || e.Mode == "anonymous" {
			return fail()
		}
	}
	if raw, ok := e.Context["session"]; ok {
		var session struct {
			ID          string            `json:"id"`
			Number      int               `json:"number"`
			StartedAt   time.Time         `json:"started_at"`
			LandingPage string            `json:"landing_page"`
			Referrer    string            `json:"referrer"`
			Campaign    map[string]string `json:"campaign"`
		}
		if !object(raw, &session) || !uuidPattern.MatchString(session.ID) || session.Number < 1 || session.StartedAt.IsZero() || session.StartedAt.After(e.Timestamp.Add(5*time.Minute)) {
			return fail()
		}
		u, err := url.Parse(session.LandingPage)
		if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
			return fail()
		}
	}
	if raw, ok := e.Context["device"]; ok {
		var device struct {
			Browser      string   `json:"browser"`
			OS           string   `json:"os"`
			Type         string   `json:"type"`
			Width        int      `json:"viewport_width"`
			Height       int      `json:"viewport_height"`
			ScreenWidth  int      `json:"screen_width"`
			ScreenHeight int      `json:"screen_height"`
			PixelRatio   *float64 `json:"pixel_ratio"`
		}
		if !object(raw, &device) || device.Browser == "" || device.OS == "" || len(device.Browser) > 128 || len(device.OS) > 128 || (device.Type != "mobile" && device.Type != "tablet" && device.Type != "desktop") {
			return fail()
		}
		for _, size := range []int{device.Width, device.Height, device.ScreenWidth, device.ScreenHeight} {
			if size < 0 || size > 100000 {
				return fail()
			}
		}
		if device.PixelRatio != nil && (*device.PixelRatio <= 0 || *device.PixelRatio > 100) {
			return fail()
		}
	}
	if raw, ok := e.Context["geo"]; ok {
		var geo Geo
		if !object(raw, &geo) || (geo.Source != "ip_database" && geo.Source != "none") {
			return fail()
		}
		switch geo.Status {
		case "resolved", "not_configured", "private_ip", "not_found", "lookup_failed", "not_provided":
		default:
			return fail()
		}
		if geo.Status == "resolved" && (geo.Source != "ip_database" || len(geo.CountryCode) != 2) {
			return fail()
		}
		for _, value := range []string{geo.Country, geo.Region, geo.City, geo.Timezone} {
			if len(value) > 256 {
				return fail()
			}
		}
	}
	return nil
}
