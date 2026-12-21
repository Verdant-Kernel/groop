import { useCallback, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { CalendarClock, CircleHelp, Compass, Dices, Library, Settings } from "lucide-react";
import "./api/client";
import "./App.css";
import { errorDetail } from "./api/client";
import {
  createGroup,
  devLogin,
  getGroup,
  getMe,
  getPlatformStatus,
  joinInvite,
  listDevUsers,
  listGroupDiscover,
  listGroups,
  listLoginProviders,
  listSessionFinder,
  logout,
  previewInvite,
  trackDiscoverGame,
} from "./api/gen/sdk.gen";
import type {
  DevUserBody,
  DiscoverHitBody,
  GroupDetailBody,
  GroupListItem,
  InvitePreviewBody,
  PlatformStatusBody,
  SessionFinderItem,
  UserBody,
} from "./api/gen/types.gen";
import { type View, useNavigation } from "./navigation";
import {
  DevUserButtons,
  formatDomainLabel,
  formatTimestamp,
  GameBadges,
  GROUP_STATUSES,
  LabeledIcon,
  LOGIN_PROVIDERS,
  providerLabel,
  SearchField,
} from "./ui";
import { fetchNeedsInfoCount, GamePoolWorkspace } from "./workspaces/GamePoolWorkspace";
import { SettingsWorkspace } from "./workspaces/SettingsWorkspace";

const NAV: { id: View; label: string; testId: string; icon: LucideIcon }[] = [
  { id: "session-finder", label: "Session Finder", testId: "nav-session-finder", icon: Dices },
  { id: "games", label: "Games", testId: "nav-games", icon: Library },
  { id: "upcoming", label: "Upcoming & Early Access", testId: "nav-upcoming", icon: CalendarClock },
  { id: "discover", label: "Discover", testId: "nav-discover", icon: Compass },
  { id: "needs-info", label: "Needs Info", testId: "nav-needs-info", icon: CircleHelp },
  { id: "settings", label: "Settings", testId: "nav-settings", icon: Settings },
];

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

function isGamePoolView(view: View): view is "games" | "upcoming" | "needs-info" {
  return view === "games" || view === "upcoming" || view === "needs-info";
}

export function App() {
  const [user, setUser] = useState<UserBody | null>(null);
  const [devUsers, setDevUsers] = useState<DevUserBody[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [groups, setGroups] = useState<GroupListItem[]>([]);
  const [groupsReady, setGroupsReady] = useState(false);
  const [activeGroup, setActiveGroup] = useState<GroupListItem | null>(null);
  const [groupDetail, setGroupDetail] = useState<GroupDetailBody | null>(null);
  const [invitePreview, setInvitePreview] = useState<InvitePreviewBody | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteJoinedId, setInviteJoinedId] = useState<number | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [platformStatus, setPlatformStatus] = useState<PlatformStatusBody | null>(null);
  const [discoverHits, setDiscoverHits] = useState<DiscoverHitBody[]>([]);
  const [discoverSearched, setDiscoverSearched] = useState(false);
  const [discoverQ, setDiscoverQ] = useState("");
  const [discoverPlayerCount, setDiscoverPlayerCount] = useState("");
  const [discoverMode, setDiscoverMode] = useState<"" | "multiplayer" | "coop">("");
  const [discoverGenre, setDiscoverGenre] = useState("");
  const [discoverStage, setDiscoverStage] = useState<"" | "upcoming" | "early_access" | "released">(
    "",
  );
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [finderGames, setFinderGames] = useState<SessionFinderItem[]>([]);
  const [rosterIds, setRosterIds] = useState<number[]>([]);
  const [rosterGroupId, setRosterGroupId] = useState<number | null>(null);
  const [playerCountOverride, setPlayerCountOverride] = useState("");
  const [finderMode, setFinderMode] = useState<"any" | "coop" | "pvp" | "singleplayer">("any");
  const [finderOwnership, setFinderOwnership] = useState<
    "everyone" | "at_most_one_missing" | "any"
  >("any");
  const [finderStatuses, setFinderStatuses] = useState<string[]>([]);
  const [excludePlaying, setExcludePlaying] = useState(false);
  const [excludePlayed, setExcludePlayed] = useState(false);
  const [finderShowDismissed, setFinderShowDismissed] = useState(false);
  const [finderTags, setFinderTags] = useState<string[]>([]);
  const [knownFinderTags, setKnownFinderTags] = useState<string[]>([]);
  const [includeUnknownPlayerCount, setIncludeUnknownPlayerCount] = useState(false);
  const [needsInfoCount, setNeedsInfoCount] = useState(0);

  const nav = useNavigation({ ready, isAuthenticated: Boolean(user) });
  const mountedRef = useRef(true);
  const userRef = useRef(user);
  const activeGroupIdRef = useRef<number | null>(null);
  const navRef = useRef(nav);
  const acceptedInviteKeyRef = useRef<string | null>(null);
  const inviteGenRef = useRef(0);
  userRef.current = user;
  activeGroupIdRef.current = activeGroup?.id ?? null;
  navRef.current = nav;

  const visibleGroupDetail = groupDetail?.id === activeGroup?.id ? groupDetail : null;

  const applyActiveGroup = useCallback((next: GroupListItem | null) => {
    activeGroupIdRef.current = next?.id ?? null;
    setActiveGroup(next);
  }, []);

  const loadPlatformStatus = useCallback(async () => {
    const result = await getPlatformStatus();
    if (!mountedRef.current || !userRef.current) {
      return;
    }
    if (result.data) {
      setPlatformStatus(result.data);
    }
  }, []);

  const loadGroups = useCallback(
    async (signedIn: UserBody, preferredId?: number) => {
      const result = await listGroups();
      if (!mountedRef.current || userRef.current?.id !== signedIn.id) {
        return null;
      }
      const next = result.data ?? [];
      setGroups(next);
      setGroupsReady(true);
      const chosen =
        (preferredId ? next.find((group) => group.id === preferredId) : null) ??
        pickActiveGroup(signedIn.id, next);
      applyActiveGroup(chosen);
      if (chosen) {
        localStorage.setItem(activeGroupKey(signedIn.id), String(chosen.id));
      } else {
        localStorage.removeItem(activeGroupKey(signedIn.id));
      }
      return chosen;
    },
    [applyActiveGroup],
  );

  const loadGroupDetail = useCallback(async (groupId: number) => {
    const result = await getGroup({ path: { id: groupId } });
    if (!mountedRef.current || activeGroupIdRef.current !== groupId) {
      return;
    }
    if (!result.data) {
      setGroupDetail(null);
      return;
    }
    setGroupDetail(result.data);
  }, []);

  const refreshNeedsInfoCount = useCallback(async (groupId?: number) => {
    if (!groupId) {
      setNeedsInfoCount(0);
      return;
    }
    const result = await fetchNeedsInfoCount(groupId);
    if (!mountedRef.current || activeGroupIdRef.current !== groupId) {
      return;
    }
    setNeedsInfoCount(result.count);
    if (result.error) {
      setError(result.error);
    }
  }, []);

  const loadSessionFinder = useCallback(
    async (
      groupId: number,
      members: number[],
      playerCount: string,
      mode: string,
      ownership: string,
      statuses: string[],
      playing: boolean,
      played: boolean,
      dismissed: boolean,
      tags: string[],
      unknown: boolean,
    ) => {
      const override = Number(playerCount);
      const result = await listSessionFinder({
        path: { id: groupId },
        query: {
          memberIds: members.join(",") || undefined,
          playerCount: Number.isInteger(override) && override > 0 ? override : undefined,
          mode,
          ownership,
          statuses: statuses.join(",") || undefined,
          excludePlaying: playing,
          excludePlayed: played,
          showDismissed: dismissed,
          tags: tags.join(",") || undefined,
          includeUnknownPlayerCount: unknown,
        },
      });
      if (!mountedRef.current || activeGroupIdRef.current !== groupId) {
        return;
      }
      if (result.data) {
        setFinderGames(result.data);
        const nextTags = [
          ...new Set(
            result.data.flatMap((game) => [...(game.tags ?? []), ...(game.customTags ?? [])]),
          ),
        ].sort();
        setKnownFinderTags((prev) => [...new Set([...prev, ...nextTags])].sort());
        return;
      }
      setFinderGames([]);
      if (result.error) {
        setError(errorDetail(result.error, "Could not load Session Finder"));
      }
    },
    [],
  );

  const loadDiscover = useCallback(
    async (groupId: number) => {
      const playerCount = Number(discoverPlayerCount);
      const result = await listGroupDiscover({
        path: { id: groupId },
        query: {
          q: discoverQ || undefined,
          playerCount: playerCount > 0 ? playerCount : undefined,
          mode: discoverMode || undefined,
          genre: discoverGenre || undefined,
          releaseStage: discoverStage || undefined,
        },
      });
      if (!mountedRef.current || activeGroupIdRef.current !== groupId) {
        return;
      }
      if (result.data) {
        setDiscoverHits(result.data);
        setDiscoverSearched(true);
        return;
      }
      setDiscoverHits([]);
      setDiscoverSearched(true);
      if (result.error) {
        setError(errorDetail(result.error, "Could not search Discover"));
      }
    },
    [discoverGenre, discoverMode, discoverPlayerCount, discoverQ, discoverStage],
  );

  const clearInviteState = useCallback(() => {
    acceptedInviteKeyRef.current = null;
    inviteGenRef.current += 1;
    setInvitePreview(null);
    setInviteError(null);
    setInviteJoinedId(null);
  }, []);

  const acceptInvite = useCallback(
    async (token: string, signedIn: UserBody, gen: number) => {
      const stale = () =>
        !mountedRef.current || inviteGenRef.current !== gen || userRef.current?.id !== signedIn.id;
      const preview = await previewInvite({ path: { token } });
      if (stale()) {
        return;
      }
      if (!preview.data) {
        setInvitePreview(null);
        setInviteError(errorDetail(preview.error, "Invite Link is invalid or has been rotated"));
        return;
      }
      setInvitePreview(preview.data);
      setInviteError(null);
      const joined = await joinInvite({ path: { token } });
      if (stale()) {
        return;
      }
      if (!joined.data) {
        setInviteError(errorDetail(joined.error, "Invite Link is invalid or has been rotated"));
        return;
      }
      setInviteJoinedId(joined.data.id);
      const chosen = await loadGroups(signedIn, joined.data.id);
      if (stale()) {
        return;
      }
      if (chosen) {
        await loadGroupDetail(chosen.id);
      }
    },
    [loadGroupDetail, loadGroups],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setError(null);
      const meResult = await getMe();
      if (cancelled || !mountedRef.current) {
        return;
      }
      const signedIn = meResult.data ?? null;
      setUser(signedIn);
      userRef.current = signedIn;

      const usersResult = await listDevUsers();
      if (cancelled || !mountedRef.current) {
        return;
      }
      setDevUsers(usersResult.data ?? []);
      const providersResult = await listLoginProviders();
      if (cancelled || !mountedRef.current) {
        return;
      }
      setProviders(providersResult.data?.providers ?? []);

      const currentNav = navRef.current;
      if (signedIn) {
        await loadPlatformStatus();
        const chosen = await loadGroups(signedIn, currentNav.routedGroupId ?? undefined);
        if (cancelled || !mountedRef.current) {
          return;
        }
        if (!currentNav.inviteToken) {
          if (chosen) {
            await loadGroupDetail(chosen.id);
            if (currentNav.routedGroupId && chosen.id !== currentNav.routedGroupId) {
              setError("You are not a Member of that Group.");
            }
          } else if (currentNav.routedGroupId) {
            setError("You are not a Member of that Group.");
          }
        }
      } else {
        setGroups([]);
        setGroupsReady(false);
        applyActiveGroup(null);
        setGroupDetail(null);
        setPlatformStatus(null);
        setNeedsInfoCount(0);
      }
      if (!cancelled && mountedRef.current) {
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyActiveGroup, loadGroupDetail, loadGroups, loadPlatformStatus]);

  useEffect(() => {
    const signedIn = userRef.current;
    if (!signedIn || !nav.inviteToken) {
      clearInviteState();
      return;
    }
    const inviteKey = `${signedIn.id}:${nav.inviteToken}`;
    if (acceptedInviteKeyRef.current === inviteKey) {
      return;
    }
    acceptedInviteKeyRef.current = inviteKey;
    const gen = ++inviteGenRef.current;
    void acceptInvite(nav.inviteToken, signedIn, gen);
    return () => {
      inviteGenRef.current += 1;
      acceptedInviteKeyRef.current = null;
    };
  }, [acceptInvite, clearInviteState, nav.inviteToken, user?.id]);

  useEffect(() => {
    if (!visibleGroupDetail) {
      setRosterIds([]);
      setRosterGroupId(null);
      return;
    }
    if (rosterGroupId !== visibleGroupDetail.id) {
      setRosterIds((visibleGroupDetail.members ?? []).map((member) => member.id));
      setRosterGroupId(visibleGroupDetail.id);
      setPlayerCountOverride("");
      setFinderTags([]);
      setKnownFinderTags([]);
    }
  }, [visibleGroupDetail, rosterGroupId]);

  useEffect(() => {
    if (!user || !activeGroup || nav.view !== "session-finder" || rosterIds.length === 0) {
      return;
    }
    void loadSessionFinder(
      activeGroup.id,
      rosterIds,
      playerCountOverride,
      finderMode,
      finderOwnership,
      finderStatuses,
      excludePlaying,
      excludePlayed,
      finderShowDismissed,
      finderTags,
      includeUnknownPlayerCount,
    );
  }, [
    user,
    activeGroup,
    nav.view,
    rosterIds,
    playerCountOverride,
    finderMode,
    finderOwnership,
    finderStatuses,
    excludePlaying,
    excludePlayed,
    finderShowDismissed,
    finderTags,
    includeUnknownPlayerCount,
    loadSessionFinder,
  ]);

  useEffect(() => {
    if (!user || !groupsReady || nav.routedGroupId === null) {
      return;
    }
    const found = groups.find((group) => group.id === nav.routedGroupId);
    if (!found) {
      setError("You are not a Member of that Group.");
      return;
    }
    if (activeGroup?.id !== nav.routedGroupId) {
      applyActiveGroup(found);
      if (user) {
        localStorage.setItem(activeGroupKey(user.id), String(found.id));
      }
      setGroupDetail(null);
      setNeedsInfoCount(0);
      void loadGroupDetail(found.id);
    }
  }, [
    user,
    groups,
    groupsReady,
    nav.routedGroupId,
    activeGroup?.id,
    applyActiveGroup,
    loadGroupDetail,
  ]);

  useEffect(() => {
    if (!user || !activeGroup) {
      setNeedsInfoCount(0);
      return;
    }
    if (!nav.inviteToken) {
      return;
    }
    void refreshNeedsInfoCount(activeGroup.id);
  }, [user, activeGroup, nav.view, nav.inviteToken, refreshNeedsInfoCount]);

  async function signInDev(subject: string) {
    setError(null);
    nav.clearLinkFlash();
    const result = await devLogin({ body: { subject } });
    if (!result.data) {
      setError("Development sign-in failed");
      return;
    }
    setUser(result.data);
    userRef.current = result.data;
    setNavOpen(false);
    const nextLoc = nav.syncFromLocation();
    await loadPlatformStatus();
    const chosen = await loadGroups(result.data, nextLoc.routedGroupId ?? undefined);
    if (!nextLoc.inviteToken) {
      if (chosen) {
        await loadGroupDetail(chosen.id);
        if (nextLoc.routedGroupId && chosen.id !== nextLoc.routedGroupId) {
          setError("You are not a Member of that Group.");
        }
      } else if (nextLoc.routedGroupId) {
        setError("You are not a Member of that Group.");
      }
    }
  }

  async function signOut() {
    setError(null);
    nav.clearLinkFlash();
    const result = await logout();
    if (result.error) {
      setError("Sign out failed");
      return;
    }
    userRef.current = null;
    setUser(null);
    setGroups([]);
    setGroupsReady(false);
    applyActiveGroup(null);
    setGroupDetail(null);
    setPlatformStatus(null);
    setFinderGames([]);
    setRosterIds([]);
    setRosterGroupId(null);
    setKnownFinderTags([]);
    setDiscoverHits([]);
    setDiscoverSearched(false);
    setNeedsInfoCount(0);
    setNavOpen(false);
  }

  async function selectGroup(group: GroupListItem) {
    if (!user) {
      return;
    }
    applyActiveGroup(group);
    localStorage.setItem(activeGroupKey(user.id), String(group.id));
    setSwitcherOpen(false);
    setNavOpen(false);
    setGroupDetail(null);
    setNeedsInfoCount(0);
    nav.navigateToView(nav.view, "replace");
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
    setGroupDetail(null);
    const chosen = await loadGroups(user, result.data.id);
    if (chosen) {
      await loadGroupDetail(chosen.id);
    }
  }

  async function openJoinedInvite() {
    if (!user || inviteJoinedId === null) {
      return;
    }
    const joinedId = inviteJoinedId;
    nav.finishInvite();
    clearInviteState();
    setGroupDetail(null);
    const chosen = await loadGroups(user, joinedId);
    if (chosen) {
      await loadGroupDetail(chosen.id);
    }
  }

  function dismissInvite() {
    nav.finishInvite();
    clearInviteState();
  }

  const handleGroupUpdated = useCallback(async () => {
    if (!user) {
      return;
    }
    const chosen = await loadGroups(user, activeGroup?.id);
    if (chosen) {
      await loadGroupDetail(chosen.id);
    }
  }, [user, activeGroup?.id, loadGroups, loadGroupDetail]);

  const handleGroupRemoved = useCallback(async () => {
    if (!user) {
      return;
    }
    setGroupDetail(null);
    const chosen = await loadGroups(user);
    if (chosen) {
      await loadGroupDetail(chosen.id);
      return;
    }
    setGroupDetail(null);
    setNeedsInfoCount(0);
  }, [user, loadGroups, loadGroupDetail]);

  const handlePlatformChanged = useCallback(async () => {
    await loadPlatformStatus();
    await refreshNeedsInfoCount(activeGroup?.id);
  }, [loadPlatformStatus, refreshNeedsInfoCount, activeGroup?.id]);

  const handleOwnershipChanged = useCallback(async () => {
    await refreshNeedsInfoCount(activeGroup?.id);
  }, [refreshNeedsInfoCount, activeGroup?.id]);

  if (!ready) {
    return (
      <main className="boot" data-testid="app-loading">
        Loading…
      </main>
    );
  }

  if (!user) {
    const signInProviders = LOGIN_PROVIDERS.filter((provider) => providers.includes(provider));
    return (
      <main className="sign-in" data-testid="sign-in-screen">
        <div className="sign-in-card">
          <p className="brand">Groop</p>
          <h1>Sign in</h1>
          <p className="lede">
            {nav.inviteToken
              ? "Sign in to preview and join this Group."
              : "Find games your group can play together."}
          </p>
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : null}
          {signInProviders.length > 0 ? (
            <div className="provider-actions">
              {signInProviders.map((provider) => (
                <a
                  key={provider}
                  className="btn primary"
                  href={`/api/auth/${provider}/start`}
                  data-testid={`sign-in-${provider}`}
                >
                  Continue with {providerLabel(provider)}
                </a>
              ))}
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

  const steamAccount =
    (platformStatus?.accounts ?? []).find((acct) => acct.provider === "steam") ?? null;
  const routedGameId =
    nav.routedGroupId === null || nav.routedGroupId === activeGroup?.id ? nav.routedGameId : null;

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
              className={item.id === nav.view ? "nav-item active" : "nav-item"}
              data-testid={item.testId}
              aria-current={item.id === nav.view ? "page" : undefined}
              onClick={() => {
                nav.navigateToView(item.id);
                setNavOpen(false);
              }}
            >
              <LabeledIcon icon={item.icon}>{item.label}</LabeledIcon>
              {item.id === "needs-info" ? (
                <span className="nav-count" data-testid="needs-info-count">
                  {needsInfoCount}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
        <footer className="user-footer" data-testid="user-footer">
          <div>
            <strong>{user.displayName}</strong>
            <span>{user.email}</span>
          </div>
          {!steamAccount ? (
            <div className="footer-steam" data-testid="footer-steam-status">
              <span className="status-dot muted" aria-hidden="true" />
              <span>Steam not connected</span>
            </div>
          ) : steamAccount.privacyWarning ? (
            <div className="footer-steam" data-testid="footer-steam-status">
              <span
                className="status-dot warn"
                data-testid="footer-steam-warning"
                title="Steam library is private"
              >
                !
              </span>
              <div className="footer-steam-meta">
                <span>Steam library private</span>
                {steamAccount.lastSyncedAt ? (
                  <small data-testid="footer-steam-synced-at">
                    {formatTimestamp(steamAccount.lastSyncedAt)}
                  </small>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="footer-steam" data-testid="footer-steam-status">
              <span
                className={`status-dot ${steamAccount.lastSyncStatus === "error" ? "warn" : "ok"}`}
                aria-hidden="true"
              />
              <div className="footer-steam-meta">
                <span>
                  {steamAccount.lastSyncStatus === "error" ? "Steam sync error" : "Steam synced"}
                </span>
                {steamAccount.lastSyncedAt ? (
                  <small data-testid="footer-steam-synced-at">
                    {formatTimestamp(steamAccount.lastSyncedAt)}
                  </small>
                ) : null}
              </div>
            </div>
          )}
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
        {nav.inviteToken ? (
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
        ) : (
          <>
            <GamePoolWorkspace
              key={`pool:${user.id}:${activeGroup?.id ?? "no-group"}`}
              activeGroup={activeGroup}
              view={isGamePoolView(nav.view) ? nav.view : "games"}
              hidden={!isGamePoolView(nav.view)}
              routedGameId={routedGameId}
              onOpenGameRoute={nav.openGameRoute}
              onCloseGameRoute={nav.closeGameRoute}
              onNeedsInfoCountChange={setNeedsInfoCount}
              onError={setError}
            />
            {nav.view === "settings" ? (
              <SettingsWorkspace
                key={`settings:${user.id}:${activeGroup?.id ?? "no-group"}`}
                user={user}
                providers={providers}
                devMode={devUsers.length > 0}
                activeGroup={activeGroup}
                groupDetail={visibleGroupDetail}
                platformStatus={platformStatus}
                linkStatus={nav.linkStatus}
                linkError={nav.linkError}
                onGroupUpdated={handleGroupUpdated}
                onGroupRemoved={handleGroupRemoved}
                onPlatformChanged={handlePlatformChanged}
                onOwnershipChanged={handleOwnershipChanged}
                onError={setError}
              />
            ) : isGamePoolView(nav.view) ? null : nav.view === "discover" ? (
              <>
                <section className="card wide" data-testid="view-discover">
                  <h1>Discover</h1>
                  {!activeGroup ? (
                    <p>Create or join a Group to search IGDB.</p>
                  ) : (
                    <>
                      <div className="settings-row games-toolbar">
                        <SearchField
                          testId="discover-q"
                          value={discoverQ}
                          placeholder="Search IGDB…"
                          onChange={setDiscoverQ}
                        />
                        <input
                          data-testid="discover-player-count"
                          type="number"
                          min={1}
                          placeholder="Players"
                          value={discoverPlayerCount}
                          onChange={(event) => setDiscoverPlayerCount(event.target.value)}
                        />
                        <input
                          data-testid="discover-genre"
                          placeholder="Genre or theme"
                          value={discoverGenre}
                          onChange={(event) => setDiscoverGenre(event.target.value)}
                        />
                        <button
                          type="button"
                          className="btn"
                          data-testid="discover-search"
                          disabled={discoverBusy}
                          onClick={() => {
                            setError(null);
                            setDiscoverBusy(true);
                            void loadDiscover(activeGroup.id).finally(() => setDiscoverBusy(false));
                          }}
                        >
                          Search
                        </button>
                      </div>
                      <div className="filter-row" data-testid="discover-filters">
                        <button
                          type="button"
                          className={discoverMode === "" ? "chip active" : "chip"}
                          aria-pressed={discoverMode === ""}
                          data-testid="discover-mode-any"
                          onClick={() => setDiscoverMode("")}
                        >
                          Any mode
                        </button>
                        <button
                          type="button"
                          className={discoverMode === "multiplayer" ? "chip active" : "chip"}
                          aria-pressed={discoverMode === "multiplayer"}
                          data-testid="discover-mode-multiplayer"
                          onClick={() => setDiscoverMode("multiplayer")}
                        >
                          Multiplayer
                        </button>
                        <button
                          type="button"
                          className={discoverMode === "coop" ? "chip active" : "chip"}
                          aria-pressed={discoverMode === "coop"}
                          data-testid="discover-mode-coop"
                          onClick={() => setDiscoverMode("coop")}
                        >
                          Co-op
                        </button>
                        {(
                          [
                            ["", "Any Release Stage"],
                            ["upcoming", "Upcoming"],
                            ["early_access", "Early Access"],
                            ["released", "Released"],
                          ] as const
                        ).map(([value, label]) => (
                          <button
                            key={value || "any-stage"}
                            type="button"
                            className={discoverStage === value ? "chip active" : "chip"}
                            aria-pressed={discoverStage === value}
                            data-testid={value ? `discover-stage-${value}` : "discover-stage-any"}
                            onClick={() => setDiscoverStage(value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {!discoverSearched ? (
                        <p className="lede" data-testid="discover-empty">
                          Search IGDB to discover Games for this Group.
                        </p>
                      ) : discoverHits.length === 0 ? (
                        <p className="lede" data-testid="discover-no-results">
                          No Discover results matched those filters.
                        </p>
                      ) : (
                        <ul className="games-list" data-testid="discover-list">
                          {discoverHits.map((hit) => (
                            <li key={hit.igdbId}>
                              <div
                                className="game-row discover-row"
                                data-testid={`discover-row-${hit.igdbId}`}
                              >
                                {hit.coverUrl ? (
                                  <img className="game-cover" src={hit.coverUrl} alt="" />
                                ) : (
                                  <span className="game-cover placeholder" />
                                )}
                                <span className="game-row-body">
                                  <span className="game-title">{hit.name}</span>
                                  <span className="game-meta">
                                    {formatDomainLabel(hit.releaseStage)}
                                    {hit.modes?.length ? ` · ${hit.modes.join(", ")}` : ""}
                                  </span>
                                  <span className="badge-row">
                                    {hit.inGroup ? (
                                      <span
                                        className="badge"
                                        data-testid={`discover-in-group-${hit.igdbId}`}
                                      >
                                        In Group
                                        {hit.groupStatus
                                          ? ` · ${formatDomainLabel(hit.groupStatus)}`
                                          : ""}
                                      </span>
                                    ) : null}
                                    <span data-testid={`discover-owned-${hit.igdbId}`}>
                                      Owned by {hit.ownerCount}
                                    </span>
                                  </span>
                                </span>
                                <span className="discover-actions">
                                  {(
                                    [
                                      [
                                        "watching",
                                        "Track Watching",
                                        `discover-track-watching-${hit.igdbId}`,
                                      ],
                                      [
                                        "backlog",
                                        "Track Backlog",
                                        `discover-track-backlog-${hit.igdbId}`,
                                      ],
                                    ] as const
                                  ).map(([status, label, testId]) => (
                                    <button
                                      key={status}
                                      type="button"
                                      className="btn"
                                      data-testid={testId}
                                      disabled={discoverBusy}
                                      onClick={() => {
                                        setError(null);
                                        setDiscoverBusy(true);
                                        void trackDiscoverGame({
                                          path: { id: activeGroup.id },
                                          body: { igdbId: hit.igdbId, status },
                                        })
                                          .then((result) => {
                                            if (!result.data) {
                                              setError(
                                                errorDetail(result.error, "Could not Track Game"),
                                              );
                                              return;
                                            }
                                            void refreshNeedsInfoCount(activeGroup.id);
                                            return loadDiscover(activeGroup.id);
                                          })
                                          .finally(() => setDiscoverBusy(false));
                                      }}
                                    >
                                      {label}
                                    </button>
                                  ))}
                                </span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </section>
              </>
            ) : (
              <section className="card wide" data-testid="view-session-finder">
                <h1>Session Finder</h1>
                {!activeGroup ? (
                  <p>Create or join a Group to pick tonight&apos;s Game.</p>
                ) : (
                  <>
                    <div className="session-roster" data-testid="session-roster">
                      {(visibleGroupDetail?.members ?? []).map((member) => {
                        const selected = rosterIds.includes(member.id);
                        return (
                          <button
                            key={member.id}
                            type="button"
                            className={selected ? "chip roster-pill active" : "chip roster-pill"}
                            aria-pressed={selected}
                            data-testid={`roster-member-${member.id}`}
                            onClick={() =>
                              setRosterIds((prev) => {
                                if (prev.includes(member.id)) {
                                  return prev.length === 1
                                    ? prev
                                    : prev.filter((id) => id !== member.id);
                                }
                                return [...prev, member.id];
                              })
                            }
                          >
                            <span className="owner-avatar">{member.displayName.slice(0, 1)}</span>
                            {member.displayName}
                          </button>
                        );
                      })}
                      <p className="game-meta" data-testid="session-player-count">
                        {playerCountOverride.trim() || String(rosterIds.length)} players
                      </p>
                      <label className="player-override">
                        Player count
                        <input
                          data-testid="session-player-count-override"
                          inputMode="numeric"
                          value={playerCountOverride}
                          placeholder={String(rosterIds.length)}
                          onChange={(event) => setPlayerCountOverride(event.target.value)}
                        />
                      </label>
                    </div>
                    <div className="filter-bar" data-testid="session-filters">
                      <div className="filter-row">
                        {(
                          [
                            ["any", "Any multiplayer"],
                            ["coop", "Co-op"],
                            ["pvp", "PvP / Competitive"],
                            ["singleplayer", "Single-player"],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            className={finderMode === mode ? "chip active" : "chip"}
                            aria-pressed={finderMode === mode}
                            data-testid={`session-mode-${mode}`}
                            onClick={() => setFinderMode(mode)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <div className="filter-row">
                        {(
                          [
                            ["everyone", "Everyone owns"],
                            ["at_most_one_missing", "At most 1 missing"],
                            ["any", "Any"],
                          ] as const
                        ).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            className={finderOwnership === value ? "chip active" : "chip"}
                            aria-pressed={finderOwnership === value}
                            data-testid={`session-ownership-${value}`}
                            onClick={() => setFinderOwnership(value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <div className="filter-row">
                        {GROUP_STATUSES.filter((status) => status !== "dismissed").map((status) => (
                          <button
                            key={status}
                            type="button"
                            className={`${finderStatuses.includes(status) ? "chip active" : "chip"} status-${status}`}
                            aria-pressed={finderStatuses.includes(status)}
                            data-testid={`session-status-${status}`}
                            onClick={() =>
                              setFinderStatuses((prev) =>
                                prev.includes(status)
                                  ? prev.filter((item) => item !== status)
                                  : [...prev, status],
                              )
                            }
                          >
                            {formatDomainLabel(status)}
                          </button>
                        ))}
                        <button
                          type="button"
                          className={finderStatuses.includes("unset") ? "chip active" : "chip"}
                          aria-pressed={finderStatuses.includes("unset")}
                          data-testid="session-status-unset"
                          onClick={() =>
                            setFinderStatuses((prev) =>
                              prev.includes("unset")
                                ? prev.filter((item) => item !== "unset")
                                : [...prev, "unset"],
                            )
                          }
                        >
                          Untracked
                        </button>
                        <button
                          type="button"
                          className={excludePlaying ? "chip exclude active" : "chip exclude"}
                          aria-pressed={excludePlaying}
                          data-testid="session-exclude-playing"
                          onClick={() => setExcludePlaying((open) => !open)}
                        >
                          Exclude Playing
                        </button>
                        <button
                          type="button"
                          className={excludePlayed ? "chip exclude active" : "chip exclude"}
                          aria-pressed={excludePlayed}
                          data-testid="session-exclude-played"
                          onClick={() => setExcludePlayed((open) => !open)}
                        >
                          Exclude Played
                        </button>
                        <button
                          type="button"
                          className="btn"
                          role="switch"
                          aria-checked={finderShowDismissed}
                          data-testid="session-show-dismissed"
                          onClick={() => setFinderShowDismissed((open) => !open)}
                        >
                          Show dismissed: {finderShowDismissed ? "on" : "off"}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          role="switch"
                          aria-checked={includeUnknownPlayerCount}
                          data-testid="session-include-unknown"
                          onClick={() => setIncludeUnknownPlayerCount((open) => !open)}
                        >
                          Include unknown player count: {includeUnknownPlayerCount ? "on" : "off"}
                        </button>
                      </div>
                      <div className="filter-row">
                        {knownFinderTags.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            className={finderTags.includes(tag) ? "chip active" : "chip"}
                            aria-pressed={finderTags.includes(tag)}
                            data-testid={`session-tag-${tag}`}
                            onClick={() =>
                              setFinderTags((prev) =>
                                prev.includes(tag)
                                  ? prev.filter((item) => item !== tag)
                                  : [...prev, tag],
                              )
                            }
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    </div>
                    {finderGames.length === 0 ? (
                      <p className="lede" data-testid="session-finder-empty">
                        No Games match tonight&apos;s roster and filters.
                      </p>
                    ) : (
                      <ul className="games-list" data-testid="session-finder-list">
                        {finderGames.map((game) => (
                          <li
                            key={game.id}
                            className="game-row session-row"
                            data-testid={`session-row-${game.id}`}
                          >
                            <span className="session-rank" data-testid={`session-rank-${game.id}`}>
                              {game.rank}
                            </span>
                            {game.coverUrl ? (
                              <img className="game-cover" src={game.coverUrl} alt="" />
                            ) : (
                              <span className="game-cover placeholder" />
                            )}
                            <span className="game-row-body">
                              <span className="game-title">
                                {game.name}
                                {game.groupStatus ? (
                                  <span className={`badge status-${game.groupStatus}`}>
                                    {formatDomainLabel(game.groupStatus)}
                                  </span>
                                ) : null}
                                <GameBadges game={game} />
                              </span>
                              <span className="game-meta" data-testid={`session-cap-${game.id}`}>
                                {game.cap.value
                                  ? `Up to ${game.cap.value} ${game.cap.kind ?? "players"} · ${game.cap.source}`
                                  : "Player cap unknown"}
                              </span>
                              <span
                                className="owner-row"
                                data-testid={`session-coverage-${game.id}`}
                              >
                                {(game.owners ?? []).map((owner) => (
                                  <span
                                    key={owner.userId}
                                    className="owner-avatar"
                                    title={owner.displayName}
                                  >
                                    {owner.displayName.slice(0, 1)}
                                  </span>
                                ))}
                                <span>
                                  {game.rosterCoverage}/{game.rosterSize} own
                                </span>
                              </span>
                              <span
                                className="game-meta"
                                data-testid={`session-consensus-${game.id}`}
                              >
                                {game.keenCount} Keen · {game.passCount} Pass
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
