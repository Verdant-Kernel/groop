// Package steamaccount syncs a User's Steam Platform Account library.
package steamaccount

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/url"
	"sync"
	"time"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

const (
	providerSteam = "steam"
	sourceSteam   = "steam"
	syncCooldown  = 10 * time.Minute
	refreshAge    = 7 * 24 * time.Hour
	refreshBatch  = 2
	statusError   = "error"
	statusOK      = "ok"
	statusPrivate = "private"
)

// Typed module errors mapped by HTTP to the existing product statuses.
var (
	ErrNotConfigured  = errors.New("steam is not configured")
	ErrInvalidState   = errors.New("invalid steam state")
	ErrCancelled      = errors.New("steam linking cancelled")
	ErrOpenID         = errors.New("steam verification failed")
	ErrAlreadyLinked  = errors.New("steam platform account already linked to another user")
	ErrNotConnected   = errors.New("steam platform account is not connected")
	ErrCooldown       = errors.New("steam sync is on a 10-minute cooldown")
	ErrInProgress     = errors.New("steam sync is already in progress")
	ErrLibraryFetch   = errors.New("steam library sync failed")
	ErrAccountChanged = errors.New("steam platform account changed during sync")
	ErrPersist        = errors.New("steam persist failed")
)

// Account is a connected Steam Platform Account snapshot.
type Account struct {
	Provider        string
	ExternalID      string
	DisplayName     string
	LastSyncedAt    *string
	LastSyncStatus  string
	PrivacyWarning  bool
	SyncedGameCount int64
	NextSyncAt      *string
}

// OpenIDStart is the Steam redirect and CSRF state for connecting a Platform Account.
type OpenIDStart struct {
	RedirectURL string
	State       string
}

// EnrichOwned refreshes the User's unenriched owned Game batch after persist.
type EnrichOwned func(ctx context.Context, userID int64) error

// Module owns Steam Platform Account connect, Sync, unlink, and due refresh.
type Module struct {
	db      *sql.DB
	q       *gendb.Queries
	steam   ports.SteamProvider
	enrich  EnrichOwned
	now     func() time.Time
	devMode    bool
	locks      sync.Map
	beforeLock func()
}

// New builds a Steam Platform Account module from injected dependencies.
func New(sqlDB *sql.DB, steam ports.SteamProvider, enrich EnrichOwned, now func() time.Time, devMode bool) *Module {
	if now == nil {
		now = time.Now
	}
	var q *gendb.Queries
	if sqlDB != nil {
		q = gendb.New(sqlDB)
	}
	return &Module{db: sqlDB, q: q, steam: steam, enrich: enrich, now: now, devMode: devMode}
}

// StartOpenID mints CSRF state and returns the Steam OpenID redirect.
func (m *Module) StartOpenID(returnURL string) (OpenIDStart, error) {
	if m.steam == nil {
		return OpenIDStart{}, ErrNotConfigured
	}
	state, err := randomState()
	if err != nil {
		return OpenIDStart{}, err
	}
	parsed, err := url.Parse(returnURL)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return OpenIDStart{}, errors.New("invalid steam return url")
	}
	q := parsed.Query()
	q.Set("state", state)
	parsed.RawQuery = q.Encode()
	realm := parsed.Scheme + "://" + parsed.Host
	dest, err := m.steam.AuthorizationURL(parsed.String(), realm)
	if err != nil {
		return OpenIDStart{}, err
	}
	return OpenIDStart{RedirectURL: dest, State: state}, nil
}

// FinishOpenID verifies CSRF and OpenID, then connects with keep-link-on-library-error.
func (m *Module) FinishOpenID(ctx context.Context, userID int64, email, queryState, cookieState string, query url.Values) (Account, error) {
	if m.steam == nil {
		return Account{}, ErrNotConfigured
	}
	if !stateOK(queryState, cookieState) {
		return Account{}, ErrInvalidState
	}
	if query == nil {
		query = url.Values{}
	}
	if !returnToStateOK(query.Get("openid.return_to"), queryState, m.devMode) {
		return Account{}, ErrInvalidState
	}
	if query.Get("openid.mode") != "id_res" {
		return Account{}, ErrCancelled
	}
	steamID, err := m.steam.VerifyOpenID(ctx, query)
	if err != nil {
		return Account{}, ErrOpenID
	}
	displayName := steamID
	if m.devMode && steamID == dev.DevSteamSessionSentinel {
		steamID, displayName = dev.SteamAccountForEmail(email)
	}
	return m.connect(ctx, userID, steamID, displayName, true)
}

// ConnectDEV maps the persona SteamID64 and connects without keeping a failed library fetch.
func (m *Module) ConnectDEV(ctx context.Context, userID int64, email string) (Account, error) {
	if m.steam == nil {
		return Account{}, ErrNotConfigured
	}
	steamID, displayName := dev.SteamAccountForEmail(email)
	return m.connect(ctx, userID, steamID, displayName, false)
}

// Sync refreshes the already linked Steam library after cooldown and lock checks.
func (m *Module) Sync(ctx context.Context, userID int64) (Account, error) {
	if m.steam == nil {
		return Account{}, ErrNotConfigured
	}
	acct, err := m.q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   userID,
		Provider: providerSteam,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Account{}, ErrNotConnected
		}
		return Account{}, err
	}
	now := m.now().UTC()
	if nextAt := NextSyncAt(acct.LastSyncedAt, acct.LastSyncStatus); nextAt != nil && now.Before(*nextAt) {
		return Account{}, ErrCooldown
	}
	if m.beforeLock != nil {
		m.beforeLock()
	}
	if !m.tryLock(userID) {
		return Account{}, ErrInProgress
	}
	defer m.unlock(userID)

	acct, err = m.q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   userID,
		Provider: providerSteam,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Account{}, ErrNotConnected
		}
		return Account{}, err
	}
	if nextAt := NextSyncAt(acct.LastSyncedAt, acct.LastSyncStatus); nextAt != nil && m.now().UTC().Before(*nextAt) {
		return Account{}, ErrCooldown
	}

	lib, syncErr := m.steam.GetOwnedGames(ctx, acct.ExternalID)
	if syncErr != nil {
		m.markSyncErrorIfUnchanged(ctx, userID, acct.ExternalID)
		return Account{}, ErrLibraryFetch
	}

	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return Account{}, ErrPersist
	}
	defer func() { _ = tx.Rollback() }()
	q := m.q.WithTx(tx)

	cur, err := q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   userID,
		Provider: providerSteam,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Account{}, ErrNotConnected
		}
		return Account{}, ErrPersist
	}
	if cur.ExternalID != acct.ExternalID {
		return Account{}, ErrAccountChanged
	}

	body, err := persistSteamSyncTx(ctx, q, userID, cur.ExternalID, cur.DisplayName, m.nowString(), lib)
	if err != nil {
		return Account{}, ErrPersist
	}
	if err := tx.Commit(); err != nil {
		return Account{}, ErrPersist
	}
	m.runEnrich(ctx, userID)
	return body, nil
}

// Unlink drops Steam Ownership and the Steam Platform Account under the per-User lock.
func (m *Module) Unlink(ctx context.Context, userID int64) error {
	if !m.tryLock(userID) {
		return ErrInProgress
	}
	defer m.unlock(userID)

	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return ErrPersist
	}
	defer func() { _ = tx.Rollback() }()
	q := m.q.WithTx(tx)
	if err := q.DeleteUserOwnershipBySource(ctx, gendb.DeleteUserOwnershipBySourceParams{
		UserID: userID,
		Source: sourceSteam,
	}); err != nil {
		return ErrPersist
	}
	if err := q.DeletePlatformAccount(ctx, gendb.DeletePlatformAccountParams{
		UserID:   userID,
		Provider: providerSteam,
	}); err != nil {
		return ErrPersist
	}
	if err := tx.Commit(); err != nil {
		return ErrPersist
	}
	return nil
}

// RefreshDue refreshes a bounded batch of due Steam Platform Accounts.
func (m *Module) RefreshDue(ctx context.Context) (int, error) {
	if m.steam == nil {
		return 0, nil
	}
	cutoff := m.now().UTC().Add(-refreshAge).Format(time.RFC3339)
	rows, err := m.q.ListSteamAccountsDueForRefresh(ctx, gendb.ListSteamAccountsDueForRefreshParams{
		LastSyncedAt: sql.NullString{String: cutoff, Valid: true},
		Limit:        refreshBatch,
	})
	if err != nil {
		return 0, err
	}
	refreshed := 0
	for _, acct := range rows {
		if m.beforeLock != nil {
			m.beforeLock()
		}
		if !m.tryLock(acct.UserID) {
			continue
		}
		n, persistErr := m.refreshOne(ctx, acct, cutoff)
		m.unlock(acct.UserID)
		if persistErr != nil {
			return refreshed, persistErr
		}
		refreshed += n
	}
	return refreshed, nil
}

func (m *Module) refreshOne(ctx context.Context, acct gendb.PlatformAccount, cutoff string) (int, error) {
	acct, err := m.q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   acct.UserID,
		Provider: providerSteam,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		return 0, err
	}
	if !dueForRefresh(acct, cutoff) {
		return 0, nil
	}
	lib, syncErr := m.steam.GetOwnedGames(ctx, acct.ExternalID)
	if syncErr != nil {
		m.markSyncErrorIfUnchanged(ctx, acct.UserID, acct.ExternalID)
		return 0, nil
	}
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	q := m.q.WithTx(tx)
	cur, err := q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   acct.UserID,
		Provider: providerSteam,
	})
	if err != nil {
		_ = tx.Rollback()
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		return 0, err
	}
	if cur.ExternalID != acct.ExternalID {
		_ = tx.Rollback()
		return 0, nil
	}
	if _, persistErr := persistSteamSyncTx(ctx, q, acct.UserID, cur.ExternalID, cur.DisplayName, m.nowString(), lib); persistErr != nil {
		_ = tx.Rollback()
		return 0, persistErr
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	m.runEnrich(ctx, acct.UserID)
	return 1, nil
}

func (m *Module) connect(ctx context.Context, userID int64, steamID, displayName string, keepLinkOnSyncErr bool) (Account, error) {
	existingByExt, err := m.q.GetPlatformAccountByExternalID(ctx, gendb.GetPlatformAccountByExternalIDParams{
		Provider:   providerSteam,
		ExternalID: steamID,
	})
	if err == nil && existingByExt.UserID != userID {
		return Account{}, ErrAlreadyLinked
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Account{}, err
	}

	if !m.tryLock(userID) {
		return Account{}, ErrInProgress
	}
	defer m.unlock(userID)

	lib, syncErr := m.steam.GetOwnedGames(ctx, steamID)
	if syncErr != nil && !keepLinkOnSyncErr {
		return Account{}, ErrLibraryFetch
	}

	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return Account{}, ErrPersist
	}
	defer func() { _ = tx.Rollback() }()
	q := m.q.WithTx(tx)

	byExt, err := q.GetPlatformAccountByExternalID(ctx, gendb.GetPlatformAccountByExternalIDParams{
		Provider:   providerSteam,
		ExternalID: steamID,
	})
	if err == nil && byExt.UserID != userID {
		return Account{}, ErrAlreadyLinked
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Account{}, ErrPersist
	}

	prev, prevErr := q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   userID,
		Provider: providerSteam,
	})
	if prevErr != nil && !errors.Is(prevErr, sql.ErrNoRows) {
		return Account{}, ErrPersist
	}
	if prevErr == nil && prev.ExternalID != steamID {
		if delErr := q.DeleteUserOwnershipBySource(ctx, gendb.DeleteUserOwnershipBySourceParams{
			UserID: userID,
			Source: sourceSteam,
		}); delErr != nil {
			return Account{}, ErrPersist
		}
	}

	if syncErr != nil {
		saved, upsertErr := q.UpsertPlatformAccount(ctx, gendb.UpsertPlatformAccountParams{
			UserID:         userID,
			Provider:       providerSteam,
			ExternalID:     steamID,
			DisplayName:    displayName,
			LastSyncStatus: statusError,
		})
		if upsertErr != nil {
			return Account{}, ErrPersist
		}
		count, countErr := q.CountUserOwnershipBySource(ctx, gendb.CountUserOwnershipBySourceParams{
			UserID: userID,
			Source: sourceSteam,
		})
		if countErr != nil {
			return Account{}, ErrPersist
		}
		if err := tx.Commit(); err != nil {
			return Account{}, ErrPersist
		}
		return accountFrom(saved, count), nil
	}

	body, err := persistSteamSyncTx(ctx, q, userID, steamID, displayName, m.nowString(), lib)
	if err != nil {
		return Account{}, ErrPersist
	}
	if err := tx.Commit(); err != nil {
		return Account{}, ErrPersist
	}
	m.runEnrich(ctx, userID)
	return body, nil
}

func persistSteamSyncTx(ctx context.Context, q *gendb.Queries, userID int64, steamID, displayName, nowStr string, lib ports.SteamLibrary) (Account, error) {
	status := statusOK
	var privacyFlag int64
	if lib.Private {
		status = statusPrivate
		privacyFlag = 1
	} else {
		if err := q.DeleteUserOwnershipBySource(ctx, gendb.DeleteUserOwnershipBySourceParams{
			UserID: userID,
			Source: sourceSteam,
		}); err != nil {
			return Account{}, err
		}
		for _, g := range lib.Games {
			game, err := q.UpsertSteamGame(ctx, gendb.UpsertSteamGameParams{
				SteamAppID: sql.NullInt64{Int64: g.AppID, Valid: true},
				Name:       g.Name,
			})
			if err != nil {
				return Account{}, err
			}
			if err := q.UpsertUserGameOwnership(ctx, gendb.UpsertUserGameOwnershipParams{
				UserID:          userID,
				GameID:          game.ID,
				Source:          sourceSteam,
				PlaytimeMinutes: g.PlaytimeMinutes,
				SyncedAt:        nowStr,
			}); err != nil {
				return Account{}, err
			}
		}
	}

	saved, err := q.UpsertPlatformAccount(ctx, gendb.UpsertPlatformAccountParams{
		UserID:         userID,
		Provider:       providerSteam,
		ExternalID:     steamID,
		DisplayName:    displayName,
		LastSyncedAt:   sql.NullString{String: nowStr, Valid: true},
		LastSyncStatus: status,
		PrivacyWarning: privacyFlag,
	})
	if err != nil {
		return Account{}, err
	}
	count, err := q.CountUserOwnershipBySource(ctx, gendb.CountUserOwnershipBySourceParams{
		UserID: userID,
		Source: sourceSteam,
	})
	if err != nil {
		return Account{}, err
	}
	return accountFrom(saved, count), nil
}

func accountFrom(acct gendb.PlatformAccount, syncedCount int64) Account {
	var lastSynced *string
	if acct.LastSyncedAt.Valid && acct.LastSyncedAt.String != "" {
		v := acct.LastSyncedAt.String
		lastSynced = &v
	}
	var nextSync *string
	if t := NextSyncAt(acct.LastSyncedAt, acct.LastSyncStatus); t != nil {
		v := t.Format(time.RFC3339)
		nextSync = &v
	}
	return Account{
		Provider:        acct.Provider,
		ExternalID:      acct.ExternalID,
		DisplayName:     acct.DisplayName,
		LastSyncedAt:    lastSynced,
		LastSyncStatus:  acct.LastSyncStatus,
		PrivacyWarning:  acct.PrivacyWarning != 0,
		SyncedGameCount: syncedCount,
		NextSyncAt:      nextSync,
	}
}

// NextSyncAt is the cooldown boundary after a successful or private Sync.
func NextSyncAt(lastSynced sql.NullString, status string) *time.Time {
	if !lastSynced.Valid || lastSynced.String == "" || status == statusError {
		return nil
	}
	t, err := time.Parse(time.RFC3339, lastSynced.String)
	if err != nil {
		return nil
	}
	next := t.Add(syncCooldown).UTC()
	return &next
}

func (m *Module) runEnrich(ctx context.Context, userID int64) {
	if m.enrich == nil {
		return
	}
	_ = m.enrich(ctx, userID)
}

func (m *Module) tryLock(userID int64) bool {
	_, loaded := m.locks.LoadOrStore(userID, struct{}{})
	return !loaded
}

func (m *Module) unlock(userID int64) {
	m.locks.Delete(userID)
}

func (m *Module) markSyncErrorIfUnchanged(ctx context.Context, userID int64, steamID string) {
	cur, err := m.q.GetPlatformAccount(ctx, gendb.GetPlatformAccountParams{
		UserID:   userID,
		Provider: providerSteam,
	})
	if err != nil || cur.ExternalID != steamID {
		return
	}
	_ = m.q.UpdatePlatformAccountSyncStatus(ctx, gendb.UpdatePlatformAccountSyncStatusParams{
		LastSyncStatus: statusError,
		UserID:         userID,
		Provider:       providerSteam,
	})
}

func dueForRefresh(acct gendb.PlatformAccount, cutoff string) bool {
	if acct.LastSyncStatus == "pending" {
		return false
	}
	if !acct.LastSyncedAt.Valid || acct.LastSyncedAt.String == "" {
		return true
	}
	return acct.LastSyncedAt.String < cutoff
}

func (m *Module) nowString() string {
	return m.now().UTC().Format(time.RFC3339)
}

func returnToStateOK(rawReturnTo, wantState string, devMode bool) bool {
	if rawReturnTo == "" {
		return devMode
	}
	parsed, err := url.Parse(rawReturnTo)
	if err != nil {
		return false
	}
	return stateOK(parsed.Query().Get("state"), wantState)
}

func stateOK(got, want string) bool {
	if got == "" || want == "" || len(got) != len(want) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

func randomState() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}
