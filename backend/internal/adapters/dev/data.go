package dev

import (
	"context"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

// DataProvider returns seeded fixture records with zero network calls.
type DataProvider struct{}

// Fetch returns a deterministic fixture payload.
func (DataProvider) Fetch(_ context.Context) ([]ports.ExternalRecord, error) {
	return []ports.ExternalRecord{
		{ID: "fixture-1", Value: "offline-dev-record"},
	}, nil
}
