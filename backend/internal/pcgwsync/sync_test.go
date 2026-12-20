package pcgwsync_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/pcgwsync"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

func TestDryRunListsQueueWithoutFetchOrUpload(t *testing.T) {
	var uploads int
	var fetches int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Internal-Token") != "tok" {
			http.Error(w, "no", http.StatusUnauthorized)
			return
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/internal/pcgw/queue":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"games": []map[string]any{{"id": 1, "steamAppId": 553850, "name": "HELLDIVERS 2"}},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/internal/pcgw/upload":
			uploads++
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"updated":1}`))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)

	var out bytes.Buffer
	err := pcgwsync.Run(context.Background(), pcgwsync.Options{
		Target: srv.URL,
		Token:  "tok",
		DryRun: true,
		Out:    &out,
		Sleep: func(context.Context, time.Duration) error { return nil },
		Fetch: fetchFunc(func(context.Context, []ports.GameRef) (map[int64]ports.SourceRecord, error) {
			fetches++
			return nil, nil
		}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if fetches != 0 || uploads != 0 {
		t.Fatalf("dry-run fetched=%d uploaded=%d", fetches, uploads)
	}
	if !strings.Contains(out.String(), "HELLDIVERS 2") {
		t.Fatalf("dry-run output=%q", out.String())
	}
}

func TestDefaultDrainSkipsNothingTheQueueAlreadyFilteredAndGameIDRefetches(t *testing.T) {
	var queueQueries []string
	var uploaded []ports.SourceRecord
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Internal-Token") != "tok" {
			http.Error(w, "no", http.StatusUnauthorized)
			return
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/internal/pcgw/queue":
			queueQueries = append(queueQueries, r.URL.RawQuery)
			games := []map[string]any{{"id": 7, "steamAppId": 427520, "name": "Factorio"}}
			if r.URL.Query().Get("limit") == "1" && r.URL.Query().Get("gameId") == "" {
				games = games[:1]
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"games": games})
		case r.Method == http.MethodPost && r.URL.Path == "/api/internal/pcgw/upload":
			body, _ := io.ReadAll(r.Body)
			var payload struct {
				Items []struct {
					GameID int64              `json:"gameId"`
					Record ports.SourceRecord `json:"record"`
				} `json:"items"`
			}
			if err := json.Unmarshal(body, &payload); err != nil {
				t.Errorf("upload json: %v", err)
			}
			for _, item := range payload.Items {
				uploaded = append(uploaded, item.Record)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"updated": len(payload.Items)})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)

	err := pcgwsync.Run(context.Background(), pcgwsync.Options{
		Target: srv.URL,
		Token:  "tok",
		GameID: 7,
		Out:    io.Discard,
		Sleep:  func(context.Context, time.Duration) error { return nil },
		Fetch: fetchFunc(func(_ context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
			if len(games) != 1 || games[0].ID != 7 {
				t.Fatalf("fetch games=%+v", games)
			}
			return map[int64]ports.SourceRecord{
				7: {OnlineMax: intPtr(8), Modes: []string{"coop"}},
			}, nil
		}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(queueQueries) == 0 || !strings.Contains(queueQueries[0], "gameId=7") {
		t.Fatalf("game-id queue queries=%v", queueQueries)
	}
	if len(uploaded) != 1 || !uploaded[0].Checked || uploaded[0].OnlineMax == nil || *uploaded[0].OnlineMax != 8 {
		t.Fatalf("uploaded=%+v", uploaded)
	}

	uploaded = nil
	err = pcgwsync.Run(context.Background(), pcgwsync.Options{
		Target: srv.URL,
		Token:  "tok",
		Out:    io.Discard,
		Sleep:  func(context.Context, time.Duration) error { return nil },
		Fetch: fetchFunc(func(context.Context, []ports.GameRef) (map[int64]ports.SourceRecord, error) {
			return map[int64]ports.SourceRecord{}, nil
		}),
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(uploaded) != 1 || !uploaded[0].NotFound || uploaded[0].OnlineMax != nil {
		t.Fatalf("missing wiki match should upload notFound, got %+v", uploaded)
	}
}

type fetchFunc func(context.Context, []ports.GameRef) (map[int64]ports.SourceRecord, error)

func (f fetchFunc) Fetch(ctx context.Context, games []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	return f(ctx, games)
}

func intPtr(v int) *int { return &v }
