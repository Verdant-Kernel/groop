import { useCallback, useEffect, useState } from "react";
import "./api/client";
import "./App.css";
import {
  createGroup,
  deleteGroup,
  devLogin,
  getGroup,
  getGroupInvite,
  getMe,
  joinInvite,
  leaveGroup,
  listDevUsers,
  listGroups,
  listLoginProviders,
  logout,
  previewInvite,
  removeGroupMember,
  rotateGroupInvite,
  updateGroup,
  updateGroupMember,
} from "./api/gen/sdk.gen";
import type {
  DevUserBody,
  GroupDetailBody,
  GroupListItem,
  InvitePreviewBody,
  UserBody,
} from "./api/gen/types.gen";

type View = "session-finder" | "games" | "upcoming" | "discover" | "needs-info" | "settings";

function DevUserButtons({
  users,
  className,
  testIdPrefix,
  onPick,
}: {
  users: DevUserBody[];
  className: string;
  testIdPrefix: string;
  onPick: (subject: string) => void;
}) {
  return users.map((devUser) => (
    <button
      key={devUser.subject}
      type="button"
      className={className}
      data-testid={`${testIdPrefix}${devUser.subject}`}
      onClick={() => onPick(devUser.subject)}
    >
      {devUser.displayName}
    </button>
  ));
}

const NAV: { id: View; label: string; testId: string }[] = [
  { id: "session-finder", label: "Session Finder", testId: "nav-session-finder" },
  { id: "games", label: "Games", testId: "nav-games" },
  { id: "upcoming", label: "Upcoming & Early Access", testId: "nav-upcoming" },
  { id: "discover", label: "Discover", testId: "nav-discover" },
  { id: "needs-info", label: "Needs Info", testId: "nav-needs-info" },
  { id: "settings", label: "Settings", testId: "nav-settings" },
];

function inviteTokenFromLocation(): string | null {
  const match = window.location.pathname.match(/^\/invite\/([^/]+)\/?$/);
  if (match) {
    return decodeURIComponent(match[1]);
  }
  return sessionStorage.getItem("groop.pendingInvite");
}

function providerLabel(provider: string | null): string {
  if (provider === "google") {
    return "Google";
  }
  if (provider === "discord") {
    return "Discord";
  }
  return provider || "provider";
}

function initialLocationState(): {
  view: View;
  linkStatus: string | null;
  linkError: string | null;
} {
  const params = new URLSearchParams(window.location.search);
  const view: View = params.get("view") === "settings" ? "settings" : "session-finder";
  const linked = params.get("linked");
  const linkErr = params.get("link_error");
  const errProvider = providerLabel(params.get("provider"));
  let linkError: string | null = null;
  if (linkErr === "conflict") {
    linkError = `That ${errProvider} identity is already linked to another User.`;
  } else if (linkErr === "already_linked") {
    linkError = `A different ${errProvider} identity is already linked to this User.`;
  } else if (linkErr) {
    linkError = "Could not link login provider.";
  }
  return {
    view,
    linkStatus: linked ? `Linked ${providerLabel(linked)}.` : null,
    linkError,
  };
}

function errorDetail(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "detail" in error && typeof error.detail === "string") {
    return error.detail;
  }
  return fallback;
}

function activeGroupKey(userId: number): string {
  return `groop.activeGroup.${userId}`;
}

function pickActiveGroup(userId: number, groups: GroupListItem[]): GroupListItem | null {
  if (groups.length === 0) {
    return null;
  }
  const stored = Number(localStorage.getItem(activeGroupKey(userId)));
  return groups.find((group) => group.id === stored) ?? groups[0];
}

export function App() {
  const [initialLoc] = useState(initialLocationState);
  const [user, setUser] = useState<UserBody | null>(null);
  const [devUsers, setDevUsers] = useState<DevUserBody[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(initialLoc.view);
  const [linkStatus, setLinkStatus] = useState<string | null>(initialLoc.linkStatus);
  const [linkError, setLinkError] = useState<string | null>(initialLoc.linkError);
  const [navOpen, setNavOpen] = useState(false);
  const [groups, setGroups] = useState<GroupListItem[]>([]);
  const [activeGroup, setActiveGroup] = useState<GroupListItem | null>(null);
  const [groupDetail, setGroupDetail] = useState<GroupDetailBody | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(inviteTokenFromLocation);
  const [invitePreview, setInvitePreview] = useState<InvitePreviewBody | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteJoinedId, setInviteJoinedId] = useState<number | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const loadGroups = useCallback(async (signedIn: UserBody, preferredId?: number) => {
    const result = await listGroups();
    const next = result.data ?? [];
    setGroups(next);
    const chosen =
      (preferredId ? next.find((group) => group.id === preferredId) : null) ??
      pickActiveGroup(signedIn.id, next);
    setActiveGroup(chosen);
    if (chosen) {
      localStorage.setItem(activeGroupKey(signedIn.id), String(chosen.id));
    } else {
      localStorage.removeItem(activeGroupKey(signedIn.id));
    }
    return chosen;
  }, []);

  const loadGroupDetail = useCallback(async (groupId: number) => {
    const result = await getGroup({ path: { id: groupId } });
    if (!result.data) {
      setGroupDetail(null);
      setInviteLink(null);
      return;
    }
    setGroupDetail(result.data);
    setRenameValue(result.data.name);
    const invite = await getGroupInvite({ path: { id: groupId } });
    if (invite.data) {
      setInviteLink(`${window.location.origin}${invite.data.url}`);
      return;
    }
    setInviteLink(null);
    if (invite.response?.status !== 403) {
      setError(errorDetail(invite.error, "Could not load Invite Link"));
    }
  }, []);

  const acceptInvite = useCallback(
    async (token: string, signedIn: UserBody) => {
      const preview = await previewInvite({ path: { token } });
      if (!preview.data) {
        setInvitePreview(null);
        setInviteError(errorDetail(preview.error, "Invite Link is invalid or has been rotated"));
        return;
      }
      setInvitePreview(preview.data);
      setInviteError(null);
      const joined = await joinInvite({ path: { token } });
      if (!joined.data) {
        setInviteError(errorDetail(joined.error, "Invite Link is invalid or has been rotated"));
        return;
      }
      setInviteJoinedId(joined.data.id);
      await loadGroups(signedIn, joined.data.id);
      await loadGroupDetail(joined.data.id);
    },
    [loadGroupDetail, loadGroups],
  );

  const refresh = useCallback(async () => {
    setError(null);
    const meResult = await getMe();
    const signedIn = meResult.data ?? null;
    setUser(signedIn);

    const usersResult = await listDevUsers();
    setDevUsers(usersResult.data ?? []);
    const providersResult = await listLoginProviders();
    setProviders(providersResult.data?.providers ?? []);

    const pending = inviteTokenFromLocation();
    setInviteToken(pending);
    if (signedIn) {
      const chosen = await loadGroups(signedIn);
      if (chosen && !pending) {
        await loadGroupDetail(chosen.id);
      }
      if (pending) {
        await acceptInvite(pending, signedIn);
      }
    } else {
      setGroups([]);
      setActiveGroup(null);
      setGroupDetail(null);
    }
    setReady(true);
  }, [acceptInvite, loadGroupDetail, loadGroups]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!ready || !window.location.search) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.has("view") || params.has("linked") || params.has("link_error")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [ready]);

  useEffect(() => {
    if (!user || !inviteToken) {
      return;
    }
    if (sessionStorage.getItem("groop.pendingInvite") === inviteToken) {
      sessionStorage.removeItem("groop.pendingInvite");
      if (window.location.pathname === "/") {
        window.history.replaceState({}, "", `/invite/${inviteToken}`);
      }
    }
  }, [user, inviteToken]);

  async function signInDev(subject: string) {
    setError(null);
    setLinkError(null);
    setLinkStatus(null);
    const result = await devLogin({ body: { subject } });
    if (!result.data) {
      setError("Development sign-in failed");
      return;
    }
    setUser(result.data);
    setView("session-finder");
    setNavOpen(false);
    const pending = inviteTokenFromLocation();
    setInviteToken(pending);
    const chosen = await loadGroups(result.data);
    if (pending) {
      await acceptInvite(pending, result.data);
    } else if (chosen) {
      await loadGroupDetail(chosen.id);
    }
  }

  async function signOut() {
    setError(null);
    setLinkError(null);
    setLinkStatus(null);
    const result = await logout();
    if (result.error) {
      setError("Sign out failed");
      return;
    }
    setUser(null);
    setGroups([]);
    setActiveGroup(null);
    setGroupDetail(null);
    setNavOpen(false);
  }

  async function selectGroup(group: GroupListItem) {
    if (!user) {
      return;
    }
    setActiveGroup(group);
    localStorage.setItem(activeGroupKey(user.id), String(group.id));
    setSwitcherOpen(false);
    setNavOpen(false);
    await loadGroupDetail(group.id);
  }

  async function submitCreateGroup() {
    if (!user) {
      return;
    }
    setError(null);
    const result = await createGroup({ body: { name: newGroupName } });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not create Group"));
      return;
    }
    setNewGroupName("");
    setSwitcherOpen(false);
    await loadGroups(user, result.data.id);
    await loadGroupDetail(result.data.id);
  }

  async function openJoinedInvite() {
    if (!user || inviteJoinedId === null) {
      return;
    }
    sessionStorage.removeItem("groop.pendingInvite");
    window.history.replaceState({}, "", "/");
    setInviteToken(null);
    setInvitePreview(null);
    setInviteJoinedId(null);
    await loadGroups(user, inviteJoinedId);
    await loadGroupDetail(inviteJoinedId);
  }

  function dismissInvite() {
    sessionStorage.removeItem("groop.pendingInvite");
    window.history.replaceState({}, "", "/");
    setInviteToken(null);
    setInvitePreview(null);
    setInviteError(null);
    setInviteJoinedId(null);
  }

  async function saveGroupName() {
    if (!activeGroup) {
      return;
    }
    setError(null);
    const result = await updateGroup({ path: { id: activeGroup.id }, body: { name: renameValue } });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not rename Group"));
      return;
    }
    setGroupDetail(result.data);
    if (user) {
      await loadGroups(user, activeGroup.id);
    }
  }

  async function toggleMembersCanInvite() {
    if (!activeGroup || !groupDetail) {
      return;
    }
    setError(null);
    const result = await updateGroup({
      path: { id: activeGroup.id },
      body: { membersCanInvite: !groupDetail.membersCanInvite },
    });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not update invite settings"));
      return;
    }
    setGroupDetail(result.data);
    await loadGroupDetail(activeGroup.id);
  }

  async function rotateInvite() {
    if (!activeGroup) {
      return;
    }
    setError(null);
    const result = await rotateGroupInvite({ path: { id: activeGroup.id } });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not rotate Invite Link"));
      return;
    }
    setInviteLink(`${window.location.origin}${result.data.url}`);
  }

  async function setMemberRole(memberId: number, role: "owner" | "member") {
    if (!activeGroup) {
      return;
    }
    setError(null);
    const result = await updateGroupMember({
      path: { id: activeGroup.id, userId: memberId },
      body: { role },
    });
    if (result.error) {
      setError(errorDetail(result.error, "Could not update Member role"));
      return;
    }
    await loadGroupDetail(activeGroup.id);
    if (user) {
      await loadGroups(user, activeGroup.id);
    }
  }

  async function removeMember(memberId: number) {
    if (!activeGroup || !user) {
      return;
    }
    setError(null);
    const result = await removeGroupMember({ path: { id: activeGroup.id, userId: memberId } });
    if (result.error) {
      setError(errorDetail(result.error, "Could not remove Member"));
      return;
    }
    await loadGroupDetail(activeGroup.id);
  }

  async function leaveActiveGroup() {
    if (!activeGroup || !user) {
      return;
    }
    setError(null);
    const result = await leaveGroup({ path: { id: activeGroup.id } });
    if (result.error) {
      setError(errorDetail(result.error, "Could not leave Group"));
      return;
    }
    const chosen = await loadGroups(user);
    if (chosen) {
      await loadGroupDetail(chosen.id);
    } else {
      setGroupDetail(null);
      setInviteLink(null);
    }
  }

  async function deleteActiveGroup() {
    if (!activeGroup || !user) {
      return;
    }
    setError(null);
    const result = await deleteGroup({ path: { id: activeGroup.id } });
    if (result.error) {
      setError(errorDetail(result.error, "Could not delete Group"));
      return;
    }
    const chosen = await loadGroups(user);
    if (chosen) {
      await loadGroupDetail(chosen.id);
    } else {
      setGroupDetail(null);
      setInviteLink(null);
    }
  }

  if (!ready) {
    return (
      <main className="boot" data-testid="app-loading">
        Loading…
      </main>
    );
  }

  if (!user) {
    if (inviteToken) {
      sessionStorage.setItem("groop.pendingInvite", inviteToken);
    }
    return (
      <main className="sign-in" data-testid="sign-in-screen">
        <div className="sign-in-card">
          <p className="brand">Groop</p>
          <h1>Sign in</h1>
          <p className="lede">
            {inviteToken
              ? "Sign in to preview and join this Group."
              : "Find games your group can play together."}
          </p>
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : null}
          {providers.includes("google") || providers.includes("discord") ? (
            <div className="provider-actions">
              {providers.includes("google") ? (
                <a
                  className="btn primary"
                  href="/api/auth/google/start"
                  data-testid="sign-in-google"
                >
                  Continue with Google
                </a>
              ) : null}
              {providers.includes("discord") ? (
                <a
                  className="btn primary"
                  href="/api/auth/discord/start"
                  data-testid="sign-in-discord"
                >
                  Continue with Discord
                </a>
              ) : null}
            </div>
          ) : null}
          {devUsers.length > 0 ? (
            <div className="dev-switcher" data-testid="dev-switcher">
              <p>Development Users</p>
              <div className="dev-list">
                <DevUserButtons
                  users={devUsers}
                  className="btn"
                  testIdPrefix="dev-user-"
                  onPick={(subject) => void signInDev(subject)}
                />
              </div>
            </div>
          ) : null}
        </div>
      </main>
    );
  }

  const current = NAV.find((item) => item.id === view) ?? NAV[0];
  const isOwner = groupDetail?.role === "owner";
  const members = groupDetail?.members ?? [];
  const ownerCount = members.filter((member) => member.role === "owner").length;

  return (
    <div className={`shell${navOpen ? " nav-open" : ""}`} data-testid="app-shell">
      <header className="topbar">
        <button
          type="button"
          className="btn nav-toggle"
          data-testid="nav-toggle"
          aria-expanded={navOpen}
          onClick={() => setNavOpen((open) => !open)}
        >
          Menu
        </button>
        <span className="brand">Groop</span>
      </header>
      <aside className="sidebar" data-testid="sidebar">
        <div className="sidebar-brand">Groop</div>
        <div className="group-switcher-wrap">
          <button
            type="button"
            className="group-switcher"
            data-testid="group-switcher"
            aria-expanded={switcherOpen}
            onClick={() => setSwitcherOpen((open) => !open)}
          >
            {activeGroup ? activeGroup.name : "No Group yet"}
          </button>
          {switcherOpen ? (
            <div className="group-switcher-menu" data-testid="group-switcher-menu">
              {groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  className="nav-item"
                  data-testid={`group-option-${group.id}`}
                  onClick={() => void selectGroup(group)}
                >
                  {group.name}
                </button>
              ))}
              <input
                data-testid="create-group-name"
                value={newGroupName}
                placeholder="New Group name"
                onChange={(event) => setNewGroupName(event.target.value)}
              />
              <button
                type="button"
                className="btn"
                data-testid="create-group"
                onClick={() => void submitCreateGroup()}
              >
                Create Group
              </button>
            </div>
          ) : null}
        </div>
        <nav aria-label="Primary">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === view ? "nav-item active" : "nav-item"}
              data-testid={item.testId}
              aria-current={item.id === view ? "page" : undefined}
              onClick={() => {
                setView(item.id);
                setNavOpen(false);
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <footer className="user-footer" data-testid="user-footer">
          <div>
            <strong>{user.displayName}</strong>
            <span>{user.email}</span>
          </div>
          {devUsers.length > 0 ? (
            <div className="dev-switcher compact" data-testid="sidebar-dev-switcher">
              <DevUserButtons
                users={devUsers}
                className="chip"
                testIdPrefix="sidebar-dev-user-"
                onPick={(subject) => void signInDev(subject)}
              />
            </div>
          ) : null}
          <button
            type="button"
            className="btn"
            data-testid="sign-out"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </footer>
      </aside>
      <main className="stage">
        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}
        {inviteToken ? (
          <section className="card" data-testid="invite-join">
            <h1>Join Group</h1>
            {inviteError ? (
              <p role="alert" className="error" data-testid="invite-error">
                {inviteError}
              </p>
            ) : null}
            {invitePreview ? (
              <>
                <p>
                  {invitePreview.member ? "You already belong to " : "You are invited to "}
                  <strong data-testid="invite-group-name">{invitePreview.name}</strong>.
                </p>
                {inviteJoinedId !== null ? (
                  <p data-testid="invite-joined">
                    {invitePreview.member
                      ? `You are in ${invitePreview.name}.`
                      : `You joined ${invitePreview.name}.`}
                  </p>
                ) : null}
                {inviteJoinedId !== null ? (
                  <button
                    type="button"
                    className="btn primary"
                    data-testid="invite-open-group"
                    onClick={() => void openJoinedInvite()}
                  >
                    Open Group
                  </button>
                ) : null}
              </>
            ) : null}
            {inviteError || inviteJoinedId !== null ? (
              <button
                type="button"
                className="btn"
                data-testid="invite-dismiss"
                onClick={() => dismissInvite()}
              >
                Back to Groups
              </button>
            ) : null}
          </section>
        ) : view === "settings" ? (
          <>
            {activeGroup && groupDetail ? (
              <section className="card" data-testid="group-settings">
                <h1>Group Settings</h1>
                {isOwner ? (
                  <div className="settings-row">
                    <input
                      data-testid="group-name"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn"
                      data-testid="rename-group"
                      onClick={() => void saveGroupName()}
                    >
                      Rename
                    </button>
                  </div>
                ) : (
                  <p data-testid="group-name-readonly">{groupDetail.name}</p>
                )}
                {inviteLink ? (
                  <p>
                    Invite Link: <span data-testid="invite-link">{inviteLink}</span>
                  </p>
                ) : isOwner || groupDetail.membersCanInvite ? (
                  <p>Could not load Invite Link.</p>
                ) : (
                  <p>Invite Link is limited to Owners.</p>
                )}
                {isOwner ? (
                  <>
                    <div className="settings-row">
                      <button
                        type="button"
                        className="btn"
                        data-testid="rotate-invite"
                        onClick={() => void rotateInvite()}
                      >
                        Rotate Invite Link
                      </button>
                      <button
                        type="button"
                        className="btn"
                        role="switch"
                        aria-checked={groupDetail.membersCanInvite}
                        data-testid="members-can-invite"
                        onClick={() => void toggleMembersCanInvite()}
                      >
                        Members can invite: {groupDetail.membersCanInvite ? "on" : "off"}
                      </button>
                    </div>
                    <ul className="member-list" data-testid="member-list">
                      {members.map((member) => (
                        <li key={member.id} data-testid={`member-${member.id}`}>
                          <span>{member.displayName}</span>
                          <span data-testid={`member-role-${member.id}`}>
                            {member.role === "owner" ? "Owner" : "Member"}
                          </span>
                          {member.role === "member" ? (
                            <button
                              type="button"
                              className="btn"
                              data-testid={`promote-member-${member.id}`}
                              onClick={() => void setMemberRole(member.id, "owner")}
                            >
                              Promote to Owner
                            </button>
                          ) : member.id !== user.id || ownerCount > 1 ? (
                            <button
                              type="button"
                              className="btn"
                              data-testid={`demote-member-${member.id}`}
                              onClick={() => void setMemberRole(member.id, "member")}
                            >
                              Demote to Member
                            </button>
                          ) : null}
                          {member.id !== user.id ? (
                            <button
                              type="button"
                              className="btn"
                              data-testid={`remove-member-${member.id}`}
                              onClick={() => void removeMember(member.id)}
                            >
                              Remove
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="btn"
                      data-testid="delete-group"
                      onClick={() => void deleteActiveGroup()}
                    >
                      Delete Group
                    </button>
                  </>
                ) : (
                  <ul className="member-list" data-testid="member-list">
                    {members.map((member) => (
                      <li key={member.id} data-testid={`member-${member.id}`}>
                        <span>{member.displayName}</span>
                        <span data-testid={`member-role-${member.id}`}>
                          {member.role === "owner" ? "Owner" : "Member"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  className="btn"
                  data-testid="leave-group"
                  onClick={() => void leaveActiveGroup()}
                >
                  Leave Group
                </button>
              </section>
            ) : (
              <section className="card" data-testid="group-settings-empty">
                <h1>Group Settings</h1>
                <p>Create or join a Group to manage Members and Invite Links.</p>
              </section>
            )}
            <section className="card" data-testid="profile-settings">
              <h1>Profile Settings</h1>
              {linkError ? (
                <p role="alert" className="error" data-testid="profile-link-error">
                  {linkError}
                </p>
              ) : null}
              {linkStatus ? (
                <p role="status" aria-live="polite" data-testid="profile-link-status">
                  {linkStatus}
                </p>
              ) : null}
              <p>
                Email: <span data-testid="profile-email">{user.email}</span>
              </p>
              <div className="settings-row">
                <span>Linked login providers:</span>
                <span className="provider-chips" data-testid="profile-providers">
                  {(user.providers ?? []).map((provider) => (
                    <span
                      key={provider}
                      className="chip"
                      data-testid={`linked-provider-${provider}`}
                    >
                      {provider}
                    </span>
                  ))}
                </span>
              </div>
              {providers.some(
                (provider) =>
                  (provider === "google" || provider === "discord") &&
                  !(user.providers ?? []).includes(provider),
              ) ? (
                <div className="settings-row" data-testid="profile-link-actions">
                  {(["google", "discord"] as const)
                    .filter(
                      (provider) =>
                        providers.includes(provider) && !(user.providers ?? []).includes(provider),
                    )
                    .map((provider) => (
                      <a
                        key={provider}
                        className="btn"
                        href={`/api/auth/${provider}/link`}
                        data-testid={`link-provider-${provider}`}
                      >
                        Link {providerLabel(provider)}
                      </a>
                    ))}
                </div>
              ) : null}
            </section>
          </>
        ) : (
          <section className="card" data-testid={`view-${view}`}>
            <h1>{current.label}</h1>
            <p>
              {activeGroup
                ? `${activeGroup.name} is the active Group.`
                : "Create or join a Group to get started."}
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
