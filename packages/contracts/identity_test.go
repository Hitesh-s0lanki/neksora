package contracts

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestEmailBoundaryAndReservedProperties(t *testing.T) {
	now := time.Now().UTC()
	for _, tc := range []struct {
		kind, key, value string
		valid            bool
	}{
		{"identify", "email", `"Name@EXAMPLE.COM"`, true},
		{"identify", "email", `null`, true},
		{"identify", "email", `"bad"`, false},
		{"track", "email", `"a@example.com"`, false},
		{"track", "email", `"[REDACTED]"`, true},
		{"identify", "email", `{"email":"a@example.com"}`, false},
		{"identify", "nested", `{"email":"a@example.com"}`, false},
		{"identify", "email", `"a\u0001@example.com"`, false},
		{"identify", "email", `"a\u00a0@example.com"`, false},
		{"track", "$session_id", `"fake"`, false},
		{"identify", "$email", `"a@example.com"`, false},
	} {
		t.Run(tc.kind+tc.key+tc.value, func(t *testing.T) {
			b := fixture(now)
			e := &b.Events[0]
			e.Mode = "identified"
			e.UserID = "account"
			e.Type = tc.kind
			e.Properties[tc.key] = json.RawMessage(tc.value)
			if err := b.Validate(now, 100); (err == nil) != tc.valid {
				t.Fatalf("valid=%v err=%v", tc.valid, err)
			}
			if tc.valid && tc.key == "email" && tc.value != `"[REDACTED]"` {
				if ValidateEmailPolicy(*e, false) == nil {
					t.Fatal("email policy must default to disabled")
				}
				if ValidateEmailPolicy(*e, true) != nil {
					t.Fatal("enabled identify email rejected")
				}
			}
		})
	}
}
func TestCustomerIDScopeAndStability(t *testing.T) {
	org, project := "aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002"
	id := CustomerID(org, project, "test", "account")
	if !uuidPattern.MatchString(id) || id[14] != '8' || id[19] != '8' {
		t.Fatal("invalid UUIDv8", id)
	}
	if id != CustomerID(org, project, "test", "account") {
		t.Fatal("customer UUID is unstable")
	}
	for _, other := range []string{CustomerID(project, org, "test", "account"), CustomerID(org, project, "production", "account"), CustomerID(org, project, "test", "other")} {
		if id == other {
			t.Fatal("scope collision")
		}
	}
}

func TestLegacyNestedEmailExportRedaction(t *testing.T) {
	props := map[string]json.RawMessage{"email": json.RawMessage(`"private@example.com"`), "nested": json.RawMessage(`[{"customer_email":"private@example.com","plan":"pro"}]`)}
	RedactEmailProperties(props)
	raw, _ := json.Marshal(props)
	if strings.Contains(string(raw), "private@example.com") || !strings.Contains(string(raw), "pro") {
		t.Fatal("legacy email export was not safely redacted", string(raw))
	}
}
