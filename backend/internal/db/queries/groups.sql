-- name: CreateGroup :one
INSERT INTO groups (name, invite_token, members_can_invite)
VALUES (?, ?, ?)
RETURNING id, name, invite_token, members_can_invite, created_at;

-- name: GetGroup :one
SELECT id, name, invite_token, members_can_invite, created_at
FROM groups
WHERE id = ?;

-- name: GetGroupByInviteToken :one
SELECT id, name, invite_token, members_can_invite, created_at
FROM groups
WHERE invite_token = ?;

-- name: UpdateGroupName :exec
UPDATE groups
SET name = ?
WHERE id = ?;

-- name: UpdateGroupMembersCanInvite :exec
UPDATE groups
SET members_can_invite = ?
WHERE id = ?;

-- name: UpdateGroupInviteToken :exec
UPDATE groups
SET invite_token = ?
WHERE id = ?;

-- name: DeleteGroup :exec
DELETE FROM groups
WHERE id = ?;

-- name: AddGroupMember :exec
INSERT INTO group_members (group_id, user_id, role)
VALUES (?, ?, ?);

-- name: GetGroupMember :one
SELECT group_id, user_id, role, joined_at
FROM group_members
WHERE group_id = ? AND user_id = ?;

-- name: ListGroupsByUser :many
SELECT g.id, g.name, g.members_can_invite, gm.role
FROM groups g
JOIN group_members gm ON gm.group_id = g.id
WHERE gm.user_id = ?
ORDER BY g.name, g.id;

-- name: ListGroupMembers :many
SELECT u.id, u.email, u.display_name, gm.role
FROM group_members gm
JOIN users u ON u.id = gm.user_id
WHERE gm.group_id = ?
ORDER BY gm.joined_at, u.id;

-- name: UpdateGroupMemberRole :exec
UPDATE group_members
SET role = ?
WHERE group_id = ? AND user_id = ?;

-- name: RemoveGroupMember :exec
DELETE FROM group_members
WHERE group_id = ? AND user_id = ?;

-- name: CountGroupOwners :one
SELECT COUNT(*)
FROM group_members
WHERE group_id = ? AND role = 'owner';
