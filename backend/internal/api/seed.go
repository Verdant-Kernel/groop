package api

import (
	"context"
	"database/sql"
	"errors"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
)

const (
	devGroupName        = "Dev Group"
	devGroupInviteToken = "dev-invite"
)

func (s *Server) seedDevGroups(ctx context.Context) error {
	if s.db == nil || s.q == nil {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	ids := make(map[string]int64, len(dev.Users))
	for _, persona := range dev.Users {
		id, ensureErr := ensureDevUser(ctx, q, persona)
		if ensureErr != nil {
			return ensureErr
		}
		ids[persona.Subject] = id
	}

	seeded := make([]gendb.Game, 0, len(dev.Games))
	for _, game := range dev.Games {
		saved, upsertErr := q.UpsertSteamGame(ctx, gendb.UpsertSteamGameParams{
			SteamAppID: sql.NullInt64{Int64: game.AppID, Valid: true},
			Name:       game.Name,
		})
		if upsertErr != nil {
			return upsertErr
		}
		seeded = append(seeded, saved)
	}

	groups, err := q.ListGroupsByUser(ctx, ids["ada"])
	if err != nil {
		return err
	}
	if len(groups) == 0 {
		group, createErr := q.CreateGroup(ctx, gendb.CreateGroupParams{
			Name:             devGroupName,
			InviteToken:      devGroupInviteToken,
			MembersCanInvite: 0,
		})
		if createErr != nil {
			return createErr
		}
		for _, subject := range []string{"ada", "blake", "casey"} {
			role := roleMember
			if subject == "ada" {
				role = roleOwner
			}
			if addErr := q.AddGroupMember(ctx, gendb.AddGroupMemberParams{
				GroupID: group.ID,
				UserID:  ids[subject],
				Role:    role,
			}); addErr != nil {
				return addErr
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return s.enrichGames(ctx, seeded, false)
}

func ensureDevUser(ctx context.Context, q *gendb.Queries, persona dev.User) (int64, error) {
	ident := persona.Identity()
	existing, err := q.GetIdentity(ctx, gendb.GetIdentityParams{
		Provider: ident.Provider,
		Subject:  ident.Subject,
	})
	if err == nil {
		return existing.UserID, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	ident.Email = config.CanonicalEmail(ident.Email)
	user, err := q.GetUserByEmail(ctx, ident.Email)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			return 0, err
		}
		user, err = q.CreateUser(ctx, gendb.CreateUserParams{
			Email:       ident.Email,
			DisplayName: ident.DisplayName,
		})
		if err != nil {
			return 0, err
		}
	}
	if err := q.CreateIdentity(ctx, gendb.CreateIdentityParams{
		UserID:   user.ID,
		Provider: ident.Provider,
		Subject:  ident.Subject,
	}); err != nil {
		return 0, err
	}
	return user.ID, nil
}
