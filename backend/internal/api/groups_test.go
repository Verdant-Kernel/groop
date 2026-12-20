package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"testing"
)

type groupListItem struct {
	ID               int64  `json:"id"`
	Name             string `json:"name"`
	Role             string `json:"role"`
	MembersCanInvite bool   `json:"membersCanInvite"`
}

type groupMember struct {
	ID          int64  `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	Role        string `json:"role"`
}

type groupDetail struct {
	ID               int64         `json:"id"`
	Name             string        `json:"name"`
	Role             string        `json:"role"`
	MembersCanInvite bool          `json:"membersCanInvite"`
	Members          []groupMember `json:"members"`
}

type inviteBody struct {
	Token string `json:"token"`
	URL   string `json:"url"`
}

type invitePreview struct {
	GroupID int64  `json:"groupId"`
	Name    string `json:"name"`
	Member  bool   `json:"member"`
}

func TestCreateListAndIsolateGroups(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	drew := devLogin(t, srv.URL, "drew")

	created := createGroup(t, srv.URL, ada, "Friday Night")
	if created.Name != "Friday Night" || created.Role != "owner" {
		t.Fatalf("created=%+v", created)
	}

	adaGroups := listGroups(t, srv.URL, ada)
	if !containsGroup(adaGroups, created.ID) {
		t.Fatalf("ada groups=%v, want created group", adaGroups)
	}

	drewGroups := listGroups(t, srv.URL, drew)
	if containsGroup(drewGroups, created.ID) {
		t.Fatalf("drew should not see ada's group: %v", drewGroups)
	}

	if status := getGroupStatus(t, srv.URL, drew, created.ID); status != http.StatusNotFound {
		t.Fatalf("non-member get status %d, want 404", status)
	}

	drewGroup := createGroup(t, srv.URL, drew, "Drew Circle")
	if status := getGroupStatus(t, srv.URL, ada, drewGroup.ID); status != http.StatusNotFound {
		t.Fatalf("ada get drew group status %d, want 404", status)
	}
	if status := getGroupStatus(t, srv.URL, drew, created.ID); status != http.StatusNotFound {
		t.Fatalf("drew get ada group status %d, want 404", status)
	}
	if status := inviteStatus(t, srv.URL, drew, created.ID); status != http.StatusNotFound {
		t.Fatalf("non-member invite status %d, want 404", status)
	}
	if status := leaveGroupStatus(t, srv.URL, drew, created.ID); status != http.StatusNotFound {
		t.Fatalf("non-member leave status %d, want 404", status)
	}
	resp := doJSON(t, http.MethodPatch, srv.URL+"/api/groups/"+strconv.FormatInt(created.ID, 10), drew, map[string]any{"name": "Stolen"})
	patchStatus := resp.StatusCode
	_ = resp.Body.Close()
	if patchStatus != http.StatusNotFound {
		t.Fatalf("non-member patch status %d, want 404", patchStatus)
	}
	rotate := doJSON(t, http.MethodPost, srv.URL+"/api/groups/"+strconv.FormatInt(created.ID, 10)+"/invite/rotate", drew, nil)
	rotateStatus := rotate.StatusCode
	_ = rotate.Body.Close()
	if rotateStatus != http.StatusNotFound {
		t.Fatalf("non-member rotate status %d, want 404", rotateStatus)
	}
	if status := deleteGroupStatus(t, srv.URL, drew, created.ID); status != http.StatusNotFound {
		t.Fatalf("non-member delete status %d, want 404", status)
	}
	if status := setRoleStatus(t, srv.URL, drew, created.ID, meID(t, srv.URL, ada), "member"); status != http.StatusNotFound {
		t.Fatalf("non-member role status %d, want 404", status)
	}

	got := getGroup(t, srv.URL, ada, created.ID)
	if got.Name != "Friday Night" || len(got.Members) != 1 || got.Members[0].Role != "owner" {
		t.Fatalf("detail=%+v", got)
	}
}

func TestInviteLinkPermissionsRotationAndJoin(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	drew := devLogin(t, srv.URL, "drew")

	group := createGroup(t, srv.URL, ada, "Invite Lab")
	addMember(t, srv.URL, ada, group.ID, blake, "member")

	if status := inviteStatus(t, srv.URL, blake, group.ID); status != http.StatusForbidden {
		t.Fatalf("member invite status %d, want 403 when members cannot invite", status)
	}
	rotateDenied := doJSON(t, http.MethodPost, srv.URL+"/api/groups/"+strconv.FormatInt(group.ID, 10)+"/invite/rotate", blake, nil)
	rotateStatus := rotateDenied.StatusCode
	_ = rotateDenied.Body.Close()
	if rotateStatus != http.StatusForbidden {
		t.Fatalf("member rotate status %d, want 403", rotateStatus)
	}
	patchDenied := doJSON(t, http.MethodPatch, srv.URL+"/api/groups/"+strconv.FormatInt(group.ID, 10), blake, map[string]any{"membersCanInvite": true})
	patchStatus := patchDenied.StatusCode
	_ = patchDenied.Body.Close()
	if patchStatus != http.StatusForbidden {
		t.Fatalf("member toggle status %d, want 403", patchStatus)
	}

	ownerInvite := getInvite(t, srv.URL, ada, group.ID)
	if ownerInvite.Token == "" || ownerInvite.URL == "" {
		t.Fatalf("owner invite=%+v", ownerInvite)
	}

	patchGroup(t, srv.URL, ada, group.ID, map[string]any{"membersCanInvite": true})
	memberInvite := getInvite(t, srv.URL, blake, group.ID)
	if memberInvite.Token != ownerInvite.Token {
		t.Fatalf("member token %q owner token %q", memberInvite.Token, ownerInvite.Token)
	}

	preview := previewInvite(t, srv.URL, drew, ownerInvite.Token)
	if preview.GroupID != group.ID || preview.Name != "Invite Lab" || preview.Member {
		t.Fatalf("preview=%+v", preview)
	}

	joined := joinInvite(t, srv.URL, drew, ownerInvite.Token)
	if joined.ID != group.ID || joined.Role != "member" {
		t.Fatalf("join=%+v", joined)
	}

	again := joinInvite(t, srv.URL, drew, ownerInvite.Token)
	if again.ID != group.ID {
		t.Fatalf("idempotent join=%+v", again)
	}
	ownerAgain := joinInvite(t, srv.URL, ada, ownerInvite.Token)
	if ownerAgain.Role != "owner" {
		t.Fatalf("owner rejoin role=%q, want owner", ownerAgain.Role)
	}

	rotated := rotateInvite(t, srv.URL, ada, group.ID)
	if rotated.Token == "" || rotated.Token == ownerInvite.Token {
		t.Fatalf("rotated=%+v old=%q", rotated, ownerInvite.Token)
	}
	if status := previewInviteStatus(t, srv.URL, drew, ownerInvite.Token); status != http.StatusNotFound {
		t.Fatalf("rotated preview status %d, want 404", status)
	}
	if status := joinInviteStatus(t, srv.URL, drew, ownerInvite.Token); status != http.StatusNotFound {
		t.Fatalf("rotated join status %d, want 404", status)
	}
}

func TestOwnerPromoteDemoteRemoveAndDelete(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")
	casey := devLogin(t, srv.URL, "casey")

	group := createGroup(t, srv.URL, ada, "Co-manage")
	addMember(t, srv.URL, ada, group.ID, blake, "member")
	addMember(t, srv.URL, ada, group.ID, casey, "member")

	if status := setRoleStatus(t, srv.URL, blake, group.ID, meID(t, srv.URL, casey), "owner"); status != http.StatusForbidden {
		t.Fatalf("member promote status %d, want 403", status)
	}

	patchGroup(t, srv.URL, ada, group.ID, map[string]any{"name": "Renamed"})
	if got := getGroup(t, srv.URL, ada, group.ID); got.Name != "Renamed" {
		t.Fatalf("renamed group=%q", got.Name)
	}

	setRole(t, srv.URL, ada, group.ID, meID(t, srv.URL, blake), "owner")
	detail := getGroup(t, srv.URL, ada, group.ID)
	if roleOf(detail, meID(t, srv.URL, blake)) != "owner" {
		t.Fatalf("blake role=%q", roleOf(detail, meID(t, srv.URL, blake)))
	}

	setRole(t, srv.URL, blake, group.ID, meID(t, srv.URL, ada), "member")
	detail = getGroup(t, srv.URL, blake, group.ID)
	if roleOf(detail, meID(t, srv.URL, ada)) != "member" {
		t.Fatalf("ada role=%q", roleOf(detail, meID(t, srv.URL, ada)))
	}

	removeMember(t, srv.URL, blake, group.ID, meID(t, srv.URL, casey))
	if status := getGroupStatus(t, srv.URL, casey, group.ID); status != http.StatusNotFound {
		t.Fatalf("removed member get status %d, want 404", status)
	}

	if status := deleteGroupStatus(t, srv.URL, ada, group.ID); status != http.StatusForbidden {
		t.Fatalf("demoted owner delete status %d, want 403", status)
	}
	deleteGroup(t, srv.URL, blake, group.ID)
	if status := getGroupStatus(t, srv.URL, blake, group.ID); status != http.StatusNotFound {
		t.Fatalf("deleted group status %d, want 404", status)
	}
}

func TestLastOwnerCannotLeaveOrDemoteSelf(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")

	group := createGroup(t, srv.URL, ada, "Last Owner")
	addMember(t, srv.URL, ada, group.ID, blake, "member")

	if status := leaveGroupStatus(t, srv.URL, ada, group.ID); status != http.StatusConflict {
		t.Fatalf("last owner leave status %d, want 409", status)
	}
	if status := setRoleStatus(t, srv.URL, ada, group.ID, meID(t, srv.URL, ada), "member"); status != http.StatusConflict {
		t.Fatalf("last owner self-demote status %d, want 409", status)
	}

	setRole(t, srv.URL, ada, group.ID, meID(t, srv.URL, blake), "owner")
	leaveGroup(t, srv.URL, ada, group.ID)
	if status := getGroupStatus(t, srv.URL, ada, group.ID); status != http.StatusNotFound {
		t.Fatalf("left owner get status %d, want 404", status)
	}
	detail := getGroup(t, srv.URL, blake, group.ID)
	if roleOf(detail, meID(t, srv.URL, blake)) != "owner" {
		t.Fatalf("remaining owner=%q", roleOf(detail, meID(t, srv.URL, blake)))
	}
}

func TestLeaveCleansMembershipWithoutAffectingOtherGroups(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	blake := devLogin(t, srv.URL, "blake")

	keep := createGroup(t, srv.URL, blake, "Keep")
	leave := createGroup(t, srv.URL, ada, "Leave Me")
	addMember(t, srv.URL, ada, leave.ID, blake, "member")

	leaveGroup(t, srv.URL, blake, leave.ID)
	if status := getGroupStatus(t, srv.URL, blake, leave.ID); status != http.StatusNotFound {
		t.Fatalf("left group status %d, want 404", status)
	}
	got := getGroup(t, srv.URL, blake, keep.ID)
	if got.ID != keep.ID {
		t.Fatalf("other group=%+v", got)
	}
}

func TestDevModeSeedsSharedGroupAndUnjoinedUser(t *testing.T) {
	srv := startServer(t, testConfig(t, true), stubGoogle("user@example.com"))
	ada := devLogin(t, srv.URL, "ada")
	drew := devLogin(t, srv.URL, "drew")

	adaGroups := listGroups(t, srv.URL, ada)
	if len(adaGroups) == 0 {
		t.Fatal("ada should start in a seeded Group")
	}
	seeded := getGroup(t, srv.URL, ada, adaGroups[0].ID)
	if len(seeded.Members) < 2 {
		t.Fatalf("seeded members=%v, want multi-Member Group", seeded.Members)
	}

	if groups := listGroups(t, srv.URL, drew); len(groups) != 0 {
		t.Fatalf("drew groups=%v, want unjoined", groups)
	}

	invite := getInvite(t, srv.URL, ada, seeded.ID)
	preview := previewInvite(t, srv.URL, drew, invite.Token)
	if preview.GroupID != seeded.ID {
		t.Fatalf("seeded invite preview=%+v", preview)
	}
}

func createGroup(t *testing.T, base string, session *http.Cookie, name string) groupListItem {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/groups", session, map[string]string{"name": name})
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("create group status %d body %s", resp.StatusCode, body)
	}
	var item groupListItem
	if err := json.NewDecoder(resp.Body).Decode(&item); err != nil {
		t.Fatal(err)
	}
	return item
}

func listGroups(t *testing.T, base string, session *http.Cookie) []groupListItem {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("list groups status %d body %s", resp.StatusCode, body)
	}
	var items []groupListItem
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil {
		t.Fatal(err)
	}
	return items
}

func getGroup(t *testing.T, base string, session *http.Cookie, id int64) groupDetail {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/"+strconv.FormatInt(id, 10), session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("get group status %d body %s", resp.StatusCode, body)
	}
	var detail groupDetail
	if err := json.NewDecoder(resp.Body).Decode(&detail); err != nil {
		t.Fatal(err)
	}
	return detail
}

func getGroupStatus(t *testing.T, base string, session *http.Cookie, id int64) int {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/"+strconv.FormatInt(id, 10), session, nil)
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func getInvite(t *testing.T, base string, session *http.Cookie, id int64) inviteBody {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/"+strconv.FormatInt(id, 10)+"/invite", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("get invite status %d body %s", resp.StatusCode, body)
	}
	var body inviteBody
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return body
}

func inviteStatus(t *testing.T, base string, session *http.Cookie, id int64) int {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/groups/"+strconv.FormatInt(id, 10)+"/invite", session, nil)
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func rotateInvite(t *testing.T, base string, session *http.Cookie, id int64) inviteBody {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/groups/"+strconv.FormatInt(id, 10)+"/invite/rotate", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("rotate invite status %d body %s", resp.StatusCode, body)
	}
	var body inviteBody
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return body
}

func previewInvite(t *testing.T, base string, session *http.Cookie, token string) invitePreview {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/invites/"+token, session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("preview invite status %d body %s", resp.StatusCode, body)
	}
	var preview invitePreview
	if err := json.NewDecoder(resp.Body).Decode(&preview); err != nil {
		t.Fatal(err)
	}
	return preview
}

func previewInviteStatus(t *testing.T, base string, session *http.Cookie, token string) int {
	t.Helper()
	resp := doJSON(t, http.MethodGet, base+"/api/invites/"+token, session, nil)
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func joinInvite(t *testing.T, base string, session *http.Cookie, token string) groupListItem {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/invites/"+token+"/join", session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("join invite status %d body %s", resp.StatusCode, body)
	}
	var item groupListItem
	if err := json.NewDecoder(resp.Body).Decode(&item); err != nil {
		t.Fatal(err)
	}
	return item
}

func joinInviteStatus(t *testing.T, base string, session *http.Cookie, token string) int {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/invites/"+token+"/join", session, nil)
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func patchGroup(t *testing.T, base string, session *http.Cookie, id int64, body map[string]any) {
	t.Helper()
	resp := doJSON(t, http.MethodPatch, base+"/api/groups/"+strconv.FormatInt(id, 10), session, body)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("patch group status %d body %s", resp.StatusCode, b)
	}
}

func addMember(t *testing.T, base string, owner *http.Cookie, groupID int64, member *http.Cookie, role string) {
	t.Helper()
	invite := getInvite(t, base, owner, groupID)
	joinInvite(t, base, member, invite.Token)
	if role == "owner" {
		setRole(t, base, owner, groupID, meID(t, base, member), "owner")
	}
}

func setRole(t *testing.T, base string, session *http.Cookie, groupID, userID int64, role string) {
	t.Helper()
	if status := setRoleStatus(t, base, session, groupID, userID, role); status != http.StatusOK && status != http.StatusNoContent {
		t.Fatalf("set role status %d", status)
	}
}

func setRoleStatus(t *testing.T, base string, session *http.Cookie, groupID, userID int64, role string) int {
	t.Helper()
	resp := doJSON(t, http.MethodPatch, base+"/api/groups/"+strconv.FormatInt(groupID, 10)+"/members/"+strconv.FormatInt(userID, 10), session, map[string]string{"role": role})
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func removeMember(t *testing.T, base string, session *http.Cookie, groupID, userID int64) {
	t.Helper()
	resp := doJSON(t, http.MethodDelete, base+"/api/groups/"+strconv.FormatInt(groupID, 10)+"/members/"+strconv.FormatInt(userID, 10), session, nil)
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("remove member status %d body %s", resp.StatusCode, body)
	}
}

func leaveGroup(t *testing.T, base string, session *http.Cookie, groupID int64) {
	t.Helper()
	if status := leaveGroupStatus(t, base, session, groupID); status != http.StatusOK && status != http.StatusNoContent {
		t.Fatalf("leave status %d", status)
	}
}

func leaveGroupStatus(t *testing.T, base string, session *http.Cookie, groupID int64) int {
	t.Helper()
	resp := doJSON(t, http.MethodPost, base+"/api/groups/"+strconv.FormatInt(groupID, 10)+"/leave", session, nil)
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func deleteGroup(t *testing.T, base string, session *http.Cookie, groupID int64) {
	t.Helper()
	if status := deleteGroupStatus(t, base, session, groupID); status != http.StatusOK && status != http.StatusNoContent {
		t.Fatalf("delete group status %d", status)
	}
}

func deleteGroupStatus(t *testing.T, base string, session *http.Cookie, groupID int64) int {
	t.Helper()
	resp := doJSON(t, http.MethodDelete, base+"/api/groups/"+strconv.FormatInt(groupID, 10), session, nil)
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode
}

func meID(t *testing.T, base string, session *http.Cookie) int64 {
	t.Helper()
	return getMe(t, base, session).ID
}

func containsGroup(groups []groupListItem, id int64) bool {
	for _, g := range groups {
		if g.ID == id {
			return true
		}
	}
	return false
}

func roleOf(detail groupDetail, userID int64) string {
	for _, m := range detail.Members {
		if m.ID == userID {
			return m.Role
		}
	}
	return ""
}

func doJSON(t *testing.T, method, url string, session *http.Cookie, body any) *http.Response {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, url, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if session != nil {
		req.AddCookie(session)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}
