// Package pcgwsync drains the laptop PCGamingWiki queue against a Groop server.
package pcgwsync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/live"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	defaultTarget = "http://127.0.0.1:8080"
	fetchBatch    = 8
	wikiPace      = 1100 * time.Millisecond
)

// Options configures one pcgw-sync run.
type Options struct {
	Target      string
	Token       string
	GameID      int64
	Limit       int
	DryRun      bool
	BotUser     string
	BotPassword string
	Fetch       ports.MetadataSource
	HTTP        *http.Client
	Out         io.Writer
	Sleep       func(context.Context, time.Duration) error
}

type queueGame struct {
	ID         int64  `json:"id"`
	SteamAppID int64  `json:"steamAppId"`
	Name       string `json:"name"`
}

type queueResponse struct {
	Games []queueGame `json:"games"`
}

type uploadItem struct {
	GameID int64              `json:"gameId"`
	Record ports.SourceRecord `json:"record"`
}

// TokenFromEnv prefers the production laptop token, then the local internal token.
func TokenFromEnv(prod, local string) string {
	if strings.TrimSpace(prod) != "" {
		return strings.TrimSpace(prod)
	}
	return strings.TrimSpace(local)
}

// Run lists the queue and, unless DryRun, fetches PCGamingWiki and uploads terminal records.
func Run(ctx context.Context, opts Options) error {
	if opts.Target == "" {
		opts.Target = defaultTarget
	}
	opts.Target = strings.TrimRight(opts.Target, "/")
	if opts.Token == "" {
		return fmt.Errorf("missing X-Internal-Token (set GROOP_PCGW_SYNC_TOKEN or INTERNAL_SYNC_TOKEN)")
	}
	if opts.Out == nil {
		opts.Out = io.Discard
	}
	if opts.HTTP == nil {
		opts.HTTP = &http.Client{Timeout: 30 * time.Second}
	}
	if opts.Sleep == nil {
		opts.Sleep = sleepCtx
	}
	if opts.Fetch == nil && !opts.DryRun {
		opts.Fetch = live.NewPCGamingWiki(opts.BotUser, opts.BotPassword)
	}

	games, err := listQueue(ctx, opts)
	if err != nil {
		return err
	}
	if opts.Limit > 0 && len(games) > opts.Limit {
		games = games[:opts.Limit]
	}
	if len(games) == 0 {
		_, _ = fmt.Fprintln(opts.Out, "queue empty")
		return nil
	}
	for _, g := range games {
		_, _ = fmt.Fprintf(opts.Out, "%d\t%d\t%s\n", g.ID, g.SteamAppID, g.Name)
	}
	if opts.DryRun {
		return nil
	}

	for i := 0; i < len(games); i += fetchBatch {
		end := i + fetchBatch
		if end > len(games) {
			end = len(games)
		}
		batch := games[i:end]
		if i > 0 {
			if err := opts.Sleep(ctx, wikiPace); err != nil {
				return err
			}
		}
		refs := make([]ports.GameRef, 0, len(batch))
		for _, g := range batch {
			refs = append(refs, ports.GameRef{ID: g.ID, SteamAppID: g.SteamAppID, Name: g.Name})
		}
		got, err := fetchWithBackoff(ctx, opts, refs)
		if err != nil {
			return err
		}
		items := make([]uploadItem, 0, len(batch))
		for _, g := range batch {
			rec, ok := got[g.ID]
			if !ok {
				rec = ports.SourceRecord{NotFound: true}
			} else {
				rec.Checked = true
				rec.NotFound = false
			}
			items = append(items, uploadItem{GameID: g.ID, Record: rec})
		}
		if err := uploadBatch(ctx, opts, items); err != nil {
			return err
		}
		_, _ = fmt.Fprintf(opts.Out, "uploaded %d\n", len(items))
	}
	return nil
}

func listQueue(ctx context.Context, opts Options) ([]queueGame, error) {
	q := url.Values{}
	if opts.GameID > 0 {
		q.Set("gameId", strconv.FormatInt(opts.GameID, 10))
	} else if opts.Limit > 0 {
		q.Set("limit", strconv.Itoa(opts.Limit))
	}
	endpoint := opts.Target + "/api/internal/pcgw/queue"
	if encoded := q.Encode(); encoded != "" {
		endpoint += "?" + encoded
	}
	var decoded queueResponse
	if err := doJSON(ctx, opts, http.MethodGet, endpoint, nil, &decoded); err != nil {
		return nil, err
	}
	if decoded.Games == nil {
		decoded.Games = []queueGame{}
	}
	return decoded.Games, nil
}

func uploadBatch(ctx context.Context, opts Options, items []uploadItem) error {
	body, err := json.Marshal(map[string]any{"items": items})
	if err != nil {
		return err
	}
	var decoded struct {
		Updated int `json:"updated"`
	}
	return doJSON(ctx, opts, http.MethodPost, opts.Target+"/api/internal/pcgw/upload", body, &decoded)
}

func fetchWithBackoff(ctx context.Context, opts Options, refs []ports.GameRef) (map[int64]ports.SourceRecord, error) {
	var last error
	for attempt := 0; attempt < 4; attempt++ {
		if attempt > 0 {
			wait := time.Duration(1<<attempt) * time.Second
			if err := opts.Sleep(ctx, wait); err != nil {
				return nil, err
			}
		}
		got, err := opts.Fetch.Fetch(ctx, refs)
		if err == nil {
			if got == nil {
				got = map[int64]ports.SourceRecord{}
			}
			return got, nil
		}
		last = err
		if !strings.Contains(err.Error(), "429") && !strings.Contains(strings.ToLower(err.Error()), "too many") {
			return nil, err
		}
	}
	return nil, last
}

func doJSON(ctx context.Context, opts Options, method, endpoint string, body []byte, dest any) error {
	var rdr io.Reader
	if body != nil {
		rdr = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, rdr)
	if err != nil {
		return err
	}
	req.Header.Set("X-Internal-Token", opts.Token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := opts.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	payload, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return fmt.Errorf("%s %s: status %d", method, endpoint, resp.StatusCode)
	}
	if dest == nil || len(payload) == 0 {
		return nil
	}
	return json.Unmarshal(payload, dest)
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
