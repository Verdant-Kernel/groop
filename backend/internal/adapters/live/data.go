package live

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

// DataProvider fetches records from a third-party HTTP API.
type DataProvider struct {
	BaseURL string
	APIKey  string
	HTTP    *http.Client
}

// NewDataProvider constructs a live data client with a bounded HTTP timeout.
func NewDataProvider(baseURL, apiKey string) *DataProvider {
	return &DataProvider{
		BaseURL: baseURL,
		APIKey:  apiKey,
		HTTP:    &http.Client{Timeout: httpTimeout},
	}
}

type livePayload struct {
	Records []struct {
		ID    string `json:"id"`
		Value string `json:"value"`
	} `json:"records"`
}

// Fetch retrieves records with bounded retries and rate-limit awareness.
func (p *DataProvider) Fetch(ctx context.Context) ([]ports.ExternalRecord, error) {
	var lastErr error
	for attempt := 0; attempt <= maxRetries; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(time.Duration(attempt) * 200 * time.Millisecond):
			}
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.BaseURL, nil)
		if err != nil {
			return nil, err
		}
		if p.APIKey != "" {
			req.Header.Set("Authorization", "Bearer "+p.APIKey)
		}

		resp, err := p.HTTP.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		payload, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("external data: status %d", resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 300 {
			return nil, fmt.Errorf("external data: status %d", resp.StatusCode)
		}

		var decoded livePayload
		if err := json.Unmarshal(payload, &decoded); err != nil {
			return nil, fmt.Errorf("decode external data: %w", err)
		}
		out := make([]ports.ExternalRecord, 0, len(decoded.Records))
		for _, r := range decoded.Records {
			out = append(out, ports.ExternalRecord{ID: r.ID, Value: r.Value})
		}
		return out, nil
	}
	return nil, fmt.Errorf("external data request failed: %w", lastErr)
}
