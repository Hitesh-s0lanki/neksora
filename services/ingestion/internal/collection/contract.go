package collection

import "github.com/neksora/neksora/packages/contracts"

type Event = contracts.Event
type Batch = contracts.Batch
type Envelope = contracts.Envelope

func ValidOrigin(origin string) bool { return contracts.ValidOrigin(origin) }
