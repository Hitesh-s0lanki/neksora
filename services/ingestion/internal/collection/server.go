package collection

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/neksora/neksora/packages/contracts"
)

type serverEvent struct {
	contracts.Event
	ClientIP string `json:"client_ip,omitempty"`
}
type serverPayload struct {
	SentAt time.Time     `json:"sent_at"`
	SDK    contracts.SDK `json:"sdk"`
	Events []serverEvent `json:"events"`
}
type serverResolver interface {
	ResolveServer(context.Context, string) (Project, error)
}

func (a *API) serverBatch(w http.ResponseWriter, r *http.Request) {
	ctx, done, ok := a.enter(w, r)
	if !ok {
		return
	}
	defer done()
	// This endpoint has no browser/CORS access and never accepts public keys.
	if r.Header.Get("Origin") != "" || r.Header.Get("Sec-Fetch-Site") != "" {
		a.fail(w, 403, "server_requests_only", false)
		return
	}
	auth := r.Header.Get("Authorization")
	key := strings.TrimPrefix(auth, "Bearer ")
	if !strings.HasPrefix(auth, "Bearer sk_") || len(key) != 67 {
		a.fail(w, 401, "invalid_server_key", false)
		return
	}
	if _, err := hex.DecodeString(key[3:]); err != nil {
		a.fail(w, 401, "invalid_server_key", false)
		return
	}
	resolver, ok := a.Store.(serverResolver)
	if !ok {
		a.fail(w, 503, "server_auth_unavailable", true)
		return
	}
	p, err := resolver.ResolveServer(ctx, key)
	if errors.Is(err, ErrKey) {
		a.fail(w, 401, "invalid_server_key", false)
		return
	}
	if err != nil {
		a.fail(w, 503, "server_auth_unavailable", true)
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		a.fail(w, 415, "json_required", false)
		return
	}
	if encoding := r.Header.Get("Content-Encoding"); encoding != "" && encoding != "identity" {
		a.fail(w, 415, "encoding_not_supported", false)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, a.MaxBody)
	defer r.Body.Close()
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var payload serverPayload
	err = decoder.Decode(&payload)
	if err == nil {
		var extra any
		if decoder.Decode(&extra) != io.EOF {
			err = errors.New("trailing data")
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
	batch := Batch{ProjectKey: "pk_server", SentAt: payload.SentAt, SDK: payload.SDK, Events: make([]Event, len(payload.Events))}
	ips := map[string]netip.Addr{}
	for i, item := range payload.Events {
		batch.Events[i] = item.Event
		rawContext, _ := json.Marshal(item.Context)
		if len(rawContext) > 14336 {
			a.fail(w, 400, "context_enrichment_budget_exceeded", false)
			return
		}
		if batch.Events[i].Context != nil {
			batch.Events[i].Context["source"] = json.RawMessage(`"server"`)
		}
		if item.ClientIP != "" {
			ip, err := netip.ParseAddr(item.ClientIP)
			if err != nil || ip.Zone() != "" {
				a.fail(w, 400, "invalid_client_ip", false)
				return
			}
			ips[strings.ToLower(item.ID)] = ip.Unmap()
		}
	}
	if err = batch.ValidateServer(time.Now().UTC(), a.MaxEvents); err != nil {
		a.fail(w, 400, err.Error(), false)
		return
	}
	a.accept(w, r, ctx, p, &batch, ips, true)
}
