package collection

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"net/netip"
	"sync/atomic"
	"time"

	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/ingestion/internal/geolocation"
)

type Publisher interface {
	Publish(context.Context, Envelope) error
	Ready(context.Context) error
}
type API struct {
	Geo                geolocation.Enricher
	Store              Store
	Broker             Publisher
	Log                *slog.Logger
	MaxBody            int64
	MaxEvents          int
	Timeout            time.Duration
	Slots              chan struct{}
	Accepted, Rejected atomic.Uint64
	Suppressed         atomic.Uint64
}

func (a *API) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, map[string]any{"status": "ok"}) })
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if a.Store.Ready(ctx) != nil || a.Broker.Ready(ctx) != nil {
			reply(w, 503, map[string]any{"status": "unavailable"})
			return
		}
		reply(w, 200, map[string]any{"status": "ready"})
	})
	mux.HandleFunc("POST /v1/batch", a.batch)
	mux.HandleFunc("POST /v1/server/batch", a.serverBatch)
	mux.HandleFunc("OPTIONS /v1/batch", a.preflight)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		mux.ServeHTTP(w, r)
	})
}
func (a *API) enter(w http.ResponseWriter, r *http.Request) (context.Context, func(), bool) {
	select {
	case a.Slots <- struct{}{}:
		ctx, cancel := context.WithTimeout(r.Context(), a.Timeout)
		return ctx, func() { cancel(); <-a.Slots }, true
	default:
		a.fail(w, 503, "overloaded", true)
		return nil, func() {}, false
	}
}
func (a *API) preflight(w http.ResponseWriter, r *http.Request) {
	ctx, done, ok := a.enter(w, r)
	if !ok {
		return
	}
	defer done()
	origin := r.Header.Get("Origin")
	if !ValidOrigin(origin) || r.Header.Get("Access-Control-Request-Method") != "POST" {
		a.fail(w, 403, "origin_not_allowed", false)
		return
	}
	allowed, err := a.Store.OriginAllowed(ctx, origin)
	if err != nil {
		a.fail(w, 503, "configuration_unavailable", true)
		return
	}
	if !allowed {
		a.fail(w, 403, "origin_not_allowed", false)
		return
	}
	cors(w, origin)
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	w.WriteHeader(http.StatusNoContent)
}
func (a *API) batch(w http.ResponseWriter, r *http.Request) {
	ctx, done, ok := a.enter(w, r)
	if !ok {
		return
	}
	defer done()
	origin := r.Header.Get("Origin")
	// This endpoint accepts browser keys only. Server authentication is separate.
	if !ValidOrigin(origin) {
		a.fail(w, 403, "origin_required", false)
		return
	}
	// Enables browser diagnostics only for registered origins. POST still checks
	// the origin against the resolved project's own settings below.
	allowed, err := a.Store.OriginAllowed(ctx, origin)
	if err != nil {
		a.fail(w, 503, "configuration_unavailable", true)
		return
	}
	if !allowed {
		a.fail(w, 403, "origin_not_allowed", false)
		return
	}
	cors(w, origin)
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		a.fail(w, 415, "json_required", false)
		return
	}
	if v := r.Header.Get("Content-Encoding"); v != "" && v != "identity" {
		a.fail(w, 415, "encoding_not_supported", false)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, a.MaxBody)
	defer r.Body.Close()
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var b Batch
	err = decoder.Decode(&b)
	if err == nil {
		var extra any
		if decoder.Decode(&extra) != io.EOF {
			err = errors.New("unexpected trailing data")
		}
	}
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			a.fail(w, 413, "batch_too_large", false)
		} else {
			a.fail(w, 400, "invalid_json", false)
		}
		return
	}
	now := time.Now().UTC()
	if err = b.Validate(now, a.MaxEvents); err != nil {
		a.fail(w, 400, err.Error(), false)
		return
	}
	p, err := a.Store.Resolve(ctx, b.ProjectKey)
	if errors.Is(err, ErrKey) {
		a.fail(w, 401, "invalid_collection_key", false)
		return
	}
	if err != nil {
		a.fail(w, 503, "configuration_unavailable", true)
		return
	}
	a.accept(w, r, ctx, p, &b, nil, false)
}

func (a *API) accept(w http.ResponseWriter, r *http.Request, ctx context.Context, p Project, b *Batch, ips map[string]netip.Addr, server bool) {
	tracked := &diagnosticWriter{ResponseWriter: w}
	w = tracked
	defer a.recordOutcome(ctx, p, b, tracked)
	if !server && !p.Allows(r.Header.Get("Origin")) {
		a.fail(w, 403, "origin_not_allowed_for_project", false)
		return
	}
	if !p.AllowIdentified {
		for _, e := range b.Events {
			if e.Mode == "identified" {
				a.fail(w, 403, "identified_collection_disabled", false)
				return
			}
		}
	}
	for _, event := range b.Events {
		if err := contracts.ValidateEmailPolicy(event, p.AllowIdentified && p.AllowEmail); err != nil {
			a.fail(w, 403, err.Error(), false)
			return
		}
	}
	var err error
	originalCount := len(b.Events)
	if policy, ok := a.Store.(interface {
		Filter(context.Context, Project, []Event) ([]Event, error)
	}); ok {
		b.Events, err = policy.Filter(ctx, p, b.Events)
		if err != nil {
			a.fail(w, 503, "lifecycle_policy_unavailable", true)
			return
		}
	}
	suppressed := originalCount - len(b.Events)
	a.Suppressed.Add(uint64(suppressed))
	if len(b.Events) == 0 {
		reply(w, 202, map[string]any{"status": "accepted", "accepted": 0, "suppressed": suppressed})
		return
	}
	permitted, err := a.Store.Reserve(ctx, p, len(b.Events))
	if err != nil {
		a.fail(w, 503, "quota_unavailable", true)
		return
	}
	if !permitted {
		w.Header().Set("Retry-After", "60")
		a.fail(w, 429, "project_rate_limit", false)
		return
	}
	if server {
		for i := range b.Events {
			geo := a.Geo.Lookup(ips[b.Events[i].ID])
			if !ips[b.Events[i].ID].IsValid() {
				geo.Status = "not_provided"
			}
			raw, _ := json.Marshal(geo)
			b.Events[i].Context["geo"] = raw
		}
	} else {
		a.Geo.Enrich(r, b.Events)
	}
	// Validate server enrichment too, before accepting anything into the broker.
	now := time.Now().UTC()
	if server {
		err = b.ValidateServer(now, a.MaxEvents)
	} else {
		err = b.Validate(now, a.MaxEvents)
	}
	if err != nil {
		a.fail(w, 503, "enrichment_invalid", true)
		return
	}
	envelope := Envelope{EmailAllowed: p.AllowIdentified && p.AllowEmail, Version: 1, OrganizationID: p.OrganizationID, ProjectID: p.ID, Environment: p.Environment, ReceivedAt: now, SentAt: b.SentAt, SDK: b.SDK, Events: b.Events}
	if server {
		envelope.Source = "server"
	}
	if err = a.Broker.Publish(ctx, envelope); err != nil {
		a.fail(w, 503, "broker_unavailable", true)
		return
	}
	a.Accepted.Add(uint64(len(b.Events)))
	a.Log.Info("batch accepted", "project_id", p.ID, "events", len(b.Events))
	reply(w, 202, map[string]any{"status": "accepted", "accepted": len(b.Events), "suppressed": suppressed})
}
func cors(w http.ResponseWriter, origin string) {
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Add("Vary", "Origin")
	w.Header().Set("Access-Control-Expose-Headers", "Retry-After")
}
func (a *API) fail(w http.ResponseWriter, status int, code string, retry bool) {
	if tracked, ok := w.(*diagnosticWriter); ok {
		tracked.code = code
	}
	a.Rejected.Add(1)
	if retry {
		w.Header().Set("Retry-After", "5")
	}
	// Neither payloads, database errors nor collection keys belong in logs.
	a.Log.Warn("collection request rejected", "status", status)
	reply(w, status, map[string]any{"error": code})
}
func reply(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
