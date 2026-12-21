package api

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	gendb "github.com/Verdant-Kernel/groop/backend/internal/db/gen"
)

const (
	roleOwner  = "owner"
	roleMember = "member"
)

func (s *Server) registerGroups(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listGroups",
		Method:      http.MethodGet,
		Path:        "/api/groups",
		Summary:     "List Groups for the current User",
		Tags:        []string{"groups"},
	}, s.listGroups)

	huma.Register(api, huma.Operation{
		OperationID:   "createGroup",
		Method:        http.MethodPost,
		Path:          "/api/groups",
		Summary:       "Create a Group",
		Tags:          []string{"groups"},
		DefaultStatus: http.StatusCreated,
	}, s.createGroup)

	huma.Register(api, huma.Operation{
		OperationID: "getGroup",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}",
		Summary:     "Get a Group",
		Tags:        []string{"groups"},
	}, s.getGroup)

	huma.Register(api, huma.Operation{
		OperationID: "updateGroup",
		Method:      http.MethodPatch,
		Path:        "/api/groups/{id}",
		Summary:     "Rename a Group or change invite settings",
		Tags:        []string{"groups"},
	}, s.updateGroup)

	huma.Register(api, huma.Operation{
		OperationID:   "deleteGroup",
		Method:        http.MethodDelete,
		Path:          "/api/groups/{id}",
		Summary:       "Delete a Group",
		Tags:          []string{"groups"},
		DefaultStatus: http.StatusNoContent,
	}, s.deleteGroup)

	huma.Register(api, huma.Operation{
		OperationID: "getGroupInvite",
		Method:      http.MethodGet,
		Path:        "/api/groups/{id}/invite",
		Summary:     "Retrieve a Group Invite Link",
		Tags:        []string{"groups"},
	}, s.getGroupInvite)

	huma.Register(api, huma.Operation{
		OperationID: "rotateGroupInvite",
		Method:      http.MethodPost,
		Path:        "/api/groups/{id}/invite/rotate",
		Summary:     "Rotate a Group Invite Link",
		Tags:        []string{"groups"},
	}, s.rotateGroupInvite)

	huma.Register(api, huma.Operation{
		OperationID:   "updateGroupMember",
		Method:        http.MethodPatch,
		Path:          "/api/groups/{id}/members/{userId}",
		Summary:       "Promote or demote a Member",
		Tags:          []string{"groups"},
		DefaultStatus: http.StatusNoContent,
	}, s.updateGroupMember)

	huma.Register(api, huma.Operation{
		OperationID:   "removeGroupMember",
		Method:        http.MethodDelete,
		Path:          "/api/groups/{id}/members/{userId}",
		Summary:       "Remove a Member from a Group",
		Tags:          []string{"groups"},
		DefaultStatus: http.StatusNoContent,
	}, s.removeGroupMember)

	huma.Register(api, huma.Operation{
		OperationID:   "leaveGroup",
		Method:        http.MethodPost,
		Path:          "/api/groups/{id}/leave",
		Summary:       "Leave a Group",
		Tags:          []string{"groups"},
		DefaultStatus: http.StatusNoContent,
	}, s.leaveGroup)

	huma.Register(api, huma.Operation{
		OperationID: "previewInvite",
		Method:      http.MethodGet,
		Path:        "/api/invites/{token}",
		Summary:     "Preview an Invite Link",
		Tags:        []string{"groups"},
	}, s.previewInvite)

	huma.Register(api, huma.Operation{
		OperationID: "joinInvite",
		Method:      http.MethodPost,
		Path:        "/api/invites/{token}/join",
		Summary:     "Join a Group via Invite Link",
		Tags:        []string{"groups"},
	}, s.joinInvite)
}

// GroupListItem is a Group the current User belongs to.
type GroupListItem struct {
	ID               int64  `json:"id"`
	Name             string `json:"name"`
	Role             string `json:"role"`
	MembersCanInvite bool   `json:"membersCanInvite"`
}

// GroupMemberBody is a Member of a Group.
type GroupMemberBody struct {
	ID          int64  `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	Role        string `json:"role"`
}

// GroupDetailBody is a Group with its Members.
type GroupDetailBody struct {
	ID               int64             `json:"id"`
	Name             string            `json:"name"`
	Role             string            `json:"role"`
	MembersCanInvite bool              `json:"membersCanInvite"`
	Members          []GroupMemberBody `json:"members"`
}

// InviteBody is a Group Invite Link.
type InviteBody struct {
	Token string `json:"token"`
	URL   string `json:"url"`
}

// InvitePreviewBody is the join preview for an Invite Link.
type InvitePreviewBody struct {
	GroupID int64  `json:"groupId"`
	Name    string `json:"name"`
	Member  bool   `json:"member"`
}

type sessionInput struct {
	Session http.Cookie `cookie:"groop_session"`
}

type groupIDInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
}

type groupMemberInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	UserID  int64       `path:"userId"`
}

type inviteTokenInput struct {
	Session http.Cookie `cookie:"groop_session"`
	Token   string      `path:"token"`
}

type listGroupsOutput struct {
	Body []GroupListItem
}

type createGroupInput struct {
	Session http.Cookie `cookie:"groop_session"`
	Body    struct {
		Name string `json:"name"`
	}
}

type groupItemOutput struct {
	Body GroupListItem
}

type groupDetailOutput struct {
	Body GroupDetailBody
}

type updateGroupInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	Body    struct {
		Name             *string `json:"name,omitempty"`
		MembersCanInvite *bool   `json:"membersCanInvite,omitempty"`
	}
}

type inviteOutput struct {
	Body InviteBody
}

type updateMemberInput struct {
	Session http.Cookie `cookie:"groop_session"`
	ID      int64       `path:"id"`
	UserID  int64       `path:"userId"`
	Body    struct {
		Role string `json:"role" enum:"owner,member"`
	}
}

type emptyOutput struct{}

type invitePreviewOutput struct {
	Body InvitePreviewBody
}

func (s *Server) listGroups(ctx context.Context, in *sessionInput) (*listGroupsOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.ListGroupsByUser(ctx, user.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("group lookup failed")
	}
	out := make([]GroupListItem, 0, len(rows))
	for _, row := range rows {
		out = append(out, GroupListItem{
			ID:               row.ID,
			Name:             row.Name,
			Role:             row.Role,
			MembersCanInvite: row.MembersCanInvite != 0,
		})
	}
	return &listGroupsOutput{Body: out}, nil
}

func (s *Server) createGroup(ctx context.Context, in *createGroupInput) (*groupItemOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	name := strings.TrimSpace(in.Body.Name)
	if name == "" {
		return nil, huma.Error400BadRequest("group name is required")
	}
	token, err := newInviteToken()
	if err != nil {
		return nil, huma.Error500InternalServerError("invite token failed")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("group create failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	group, err := q.CreateGroup(ctx, gendb.CreateGroupParams{
		Name:             name,
		InviteToken:      token,
		MembersCanInvite: 0,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("group create failed")
	}
	if err := q.AddGroupMember(ctx, gendb.AddGroupMemberParams{
		GroupID: group.ID,
		UserID:  user.ID,
		Role:    roleOwner,
	}); err != nil {
		return nil, huma.Error500InternalServerError("group create failed")
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("group create failed")
	}
	return &groupItemOutput{Body: GroupListItem{
		ID:               group.ID,
		Name:             group.Name,
		Role:             roleOwner,
		MembersCanInvite: false,
	}}, nil
}

func (s *Server) getGroup(ctx context.Context, in *groupIDInput) (*groupDetailOutput, error) {
	_, member, group, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	detail, err := s.groupDetail(ctx, s.q, group, member.Role)
	if err != nil {
		return nil, err
	}
	return &groupDetailOutput{Body: detail}, nil
}

func (s *Server) updateGroup(ctx context.Context, in *updateGroupInput) (*groupDetailOutput, error) {
	_, member, group, err := s.requireOwner(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if in.Body.Name != nil {
		name := strings.TrimSpace(*in.Body.Name)
		if name == "" {
			return nil, huma.Error400BadRequest("group name is required")
		}
		if err := s.q.UpdateGroupName(ctx, gendb.UpdateGroupNameParams{Name: name, ID: group.ID}); err != nil {
			return nil, huma.Error500InternalServerError("group update failed")
		}
		group.Name = name
	}
	if in.Body.MembersCanInvite != nil {
		flag := int64(0)
		if *in.Body.MembersCanInvite {
			flag = 1
		}
		if err := s.q.UpdateGroupMembersCanInvite(ctx, gendb.UpdateGroupMembersCanInviteParams{
			MembersCanInvite: flag,
			ID:               group.ID,
		}); err != nil {
			return nil, huma.Error500InternalServerError("group update failed")
		}
		group.MembersCanInvite = flag
	}
	detail, err := s.groupDetail(ctx, s.q, group, member.Role)
	if err != nil {
		return nil, err
	}
	return &groupDetailOutput{Body: detail}, nil
}

func (s *Server) deleteGroup(ctx context.Context, in *groupIDInput) (*emptyOutput, error) {
	_, _, group, err := s.requireOwner(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.q.DeleteGroup(ctx, group.ID); err != nil {
		return nil, huma.Error500InternalServerError("group delete failed")
	}
	return &emptyOutput{}, nil
}

func (s *Server) getGroupInvite(ctx context.Context, in *groupIDInput) (*inviteOutput, error) {
	_, member, group, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if member.Role != roleOwner && group.MembersCanInvite == 0 {
		return nil, huma.Error403Forbidden("invite link is limited to Owners")
	}
	return &inviteOutput{Body: inviteBody(group.InviteToken)}, nil
}

func (s *Server) rotateGroupInvite(ctx context.Context, in *groupIDInput) (*inviteOutput, error) {
	_, _, group, err := s.requireOwner(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	token, err := newInviteToken()
	if err != nil {
		return nil, huma.Error500InternalServerError("invite token failed")
	}
	if err := s.q.UpdateGroupInviteToken(ctx, gendb.UpdateGroupInviteTokenParams{
		InviteToken: token,
		ID:          group.ID,
	}); err != nil {
		return nil, huma.Error500InternalServerError("invite rotate failed")
	}
	return &inviteOutput{Body: inviteBody(token)}, nil
}

func (s *Server) updateGroupMember(ctx context.Context, in *updateMemberInput) (*emptyOutput, error) {
	_, _, group, err := s.requireOwner(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if in.Body.Role != roleOwner && in.Body.Role != roleMember {
		return nil, huma.Error400BadRequest("role must be owner or member")
	}
	if err := s.changeMemberRole(ctx, group.ID, in.UserID, in.Body.Role); err != nil {
		return nil, err
	}
	return &emptyOutput{}, nil
}

func (s *Server) removeGroupMember(ctx context.Context, in *groupMemberInput) (*emptyOutput, error) {
	_, _, group, err := s.requireOwner(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.removeMembership(ctx, group.ID, in.UserID); err != nil {
		return nil, err
	}
	return &emptyOutput{}, nil
}

func (s *Server) leaveGroup(ctx context.Context, in *groupIDInput) (*emptyOutput, error) {
	user, _, group, err := s.requireMember(ctx, in.Session.Value, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.removeMembership(ctx, group.ID, user.ID); err != nil {
		return nil, err
	}
	return &emptyOutput{}, nil
}

func (s *Server) previewInvite(ctx context.Context, in *inviteTokenInput) (*invitePreviewOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}
	group, err := s.q.GetGroupByInviteToken(ctx, in.Token)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("invite link is invalid or has been rotated")
		}
		return nil, huma.Error500InternalServerError("invite lookup failed")
	}
	_, memberErr := s.q.GetGroupMember(ctx, gendb.GetGroupMemberParams{GroupID: group.ID, UserID: user.ID})
	member := memberErr == nil
	if memberErr != nil && !errors.Is(memberErr, sql.ErrNoRows) {
		return nil, huma.Error500InternalServerError("invite lookup failed")
	}
	return &invitePreviewOutput{Body: InvitePreviewBody{
		GroupID: group.ID,
		Name:    group.Name,
		Member:  member,
	}}, nil
}

func (s *Server) joinInvite(ctx context.Context, in *inviteTokenInput) (*groupItemOutput, error) {
	user, err := s.userFromCookie(ctx, in.Session.Value)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, huma.Error500InternalServerError("join failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	group, err := q.GetGroupByInviteToken(ctx, in.Token)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("invite link is invalid or has been rotated")
		}
		return nil, huma.Error500InternalServerError("join failed")
	}
	member, err := q.GetGroupMember(ctx, gendb.GetGroupMemberParams{GroupID: group.ID, UserID: user.ID})
	role := roleMember
	if err == nil {
		role = member.Role
	} else if errors.Is(err, sql.ErrNoRows) {
		if addErr := q.AddGroupMember(ctx, gendb.AddGroupMemberParams{
			GroupID: group.ID,
			UserID:  user.ID,
			Role:    roleMember,
		}); addErr != nil {
			member, retryErr := q.GetGroupMember(ctx, gendb.GetGroupMemberParams{GroupID: group.ID, UserID: user.ID})
			if retryErr != nil {
				return nil, huma.Error500InternalServerError("join failed")
			}
			role = member.Role
		}
	} else {
		return nil, huma.Error500InternalServerError("join failed")
	}
	if err := tx.Commit(); err != nil {
		return nil, huma.Error500InternalServerError("join failed")
	}
	return &groupItemOutput{Body: GroupListItem{
		ID:               group.ID,
		Name:             group.Name,
		Role:             role,
		MembersCanInvite: group.MembersCanInvite != 0,
	}}, nil
}

func (s *Server) requireMember(ctx context.Context, cookie string, groupID int64) (UserBody, gendb.GroupMember, gendb.Group, error) {
	user, err := s.userFromCookie(ctx, cookie)
	if err != nil {
		return UserBody{}, gendb.GroupMember{}, gendb.Group{}, err
	}
	group, err := s.q.GetGroup(ctx, groupID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return UserBody{}, gendb.GroupMember{}, gendb.Group{}, huma.Error404NotFound("group not found")
		}
		return UserBody{}, gendb.GroupMember{}, gendb.Group{}, huma.Error500InternalServerError("group lookup failed")
	}
	member, err := s.q.GetGroupMember(ctx, gendb.GetGroupMemberParams{GroupID: groupID, UserID: user.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return UserBody{}, gendb.GroupMember{}, gendb.Group{}, huma.Error404NotFound("group not found")
		}
		return UserBody{}, gendb.GroupMember{}, gendb.Group{}, huma.Error500InternalServerError("group lookup failed")
	}
	return user, member, group, nil
}

func (s *Server) requireOwner(ctx context.Context, cookie string, groupID int64) (UserBody, gendb.GroupMember, gendb.Group, error) {
	user, member, group, err := s.requireMember(ctx, cookie, groupID)
	if err != nil {
		return UserBody{}, gendb.GroupMember{}, gendb.Group{}, err
	}
	if member.Role != roleOwner {
		return UserBody{}, gendb.GroupMember{}, gendb.Group{}, huma.Error403Forbidden("owner required")
	}
	return user, member, group, nil
}

func (s *Server) groupDetail(ctx context.Context, q *gendb.Queries, group gendb.Group, role string) (GroupDetailBody, error) {
	rows, err := q.ListGroupMembers(ctx, group.ID)
	if err != nil {
		return GroupDetailBody{}, huma.Error500InternalServerError("group lookup failed")
	}
	members := make([]GroupMemberBody, 0, len(rows))
	for _, row := range rows {
		members = append(members, GroupMemberBody{
			ID:          row.ID,
			Email:       row.Email,
			DisplayName: row.DisplayName,
			Role:        row.Role,
		})
	}
	return GroupDetailBody{
		ID:               group.ID,
		Name:             group.Name,
		Role:             role,
		MembersCanInvite: group.MembersCanInvite != 0,
		Members:          members,
	}, nil
}

func (s *Server) changeMemberRole(ctx context.Context, groupID, userID int64, role string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return huma.Error500InternalServerError("member update failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	member, err := q.GetGroupMember(ctx, gendb.GetGroupMemberParams{GroupID: groupID, UserID: userID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return huma.Error404NotFound("member not found")
		}
		return huma.Error500InternalServerError("member update failed")
	}
	if member.Role == role {
		return tx.Commit()
	}
	if member.Role == roleOwner && role == roleMember {
		owners, countErr := q.CountGroupOwners(ctx, groupID)
		if countErr != nil {
			return huma.Error500InternalServerError("member update failed")
		}
		if owners <= 1 {
			return huma.Error409Conflict("last Owner cannot be demoted")
		}
	}
	if err := q.UpdateGroupMemberRole(ctx, gendb.UpdateGroupMemberRoleParams{
		Role:    role,
		GroupID: groupID,
		UserID:  userID,
	}); err != nil {
		return huma.Error500InternalServerError("member update failed")
	}
	if err := tx.Commit(); err != nil {
		return huma.Error500InternalServerError("member update failed")
	}
	return nil
}

func (s *Server) removeMembership(ctx context.Context, groupID, userID int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return huma.Error500InternalServerError("leave failed")
	}
	defer func() { _ = tx.Rollback() }()
	q := s.q.WithTx(tx)

	member, err := q.GetGroupMember(ctx, gendb.GetGroupMemberParams{GroupID: groupID, UserID: userID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return huma.Error404NotFound("member not found")
		}
		return huma.Error500InternalServerError("leave failed")
	}
	if member.Role == roleOwner {
		owners, countErr := q.CountGroupOwners(ctx, groupID)
		if countErr != nil {
			return huma.Error500InternalServerError("leave failed")
		}
		if owners <= 1 {
			return huma.Error409Conflict("last Owner cannot leave the Group")
		}
	}
	if err := q.DeleteStandingInterestsForMember(ctx, gendb.DeleteStandingInterestsForMemberParams{GroupID: groupID, UserID: userID}); err != nil {
		return huma.Error500InternalServerError("leave failed")
	}
	if err := s.cleanupMemberSession(ctx, q, groupID, userID); err != nil {
		return err
	}
	if err := q.RemoveGroupMember(ctx, gendb.RemoveGroupMemberParams{GroupID: groupID, UserID: userID}); err != nil {
		return huma.Error500InternalServerError("leave failed")
	}
	if err := tx.Commit(); err != nil {
		return huma.Error500InternalServerError("leave failed")
	}
	return nil
}

func inviteBody(token string) InviteBody {
	return InviteBody{Token: token, URL: "/invite/" + token}
}

func newInviteToken() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}
