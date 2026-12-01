package contracts

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"time"
)

const EventRetention = 90 * 24 * time.Hour
const DeadLetterRetention = 30 * 24 * time.Hour
const ExportRetention = 7 * 24 * time.Hour

// SubjectHash is deliberately scoped; it is a suppression key, not authentication
// or anonymization. Tombstones must outlive event retention and backup replay.
func SubjectHash(kind, value string) string {
	if kind == "visitor" {
		value = strings.ToLower(value)
	}
	sum := sha256.Sum256([]byte(kind + "\x00" + value))
	return hex.EncodeToString(sum[:])
}
func SubjectKeys(e Event) []string {
	keys := []string{SubjectHash("project", "*")}
	if e.UserID != "" {
		keys = append(keys, SubjectHash("user", e.UserID))
	}
	if e.AnonymousID != "" {
		keys = append(keys, SubjectHash("visitor", e.AnonymousID))
	}
	return keys
}
func Suppressed(e Event, keys map[string]bool) bool {
	for _, key := range SubjectKeys(e) {
		if keys[key] {
			return true
		}
	}
	return false
}
