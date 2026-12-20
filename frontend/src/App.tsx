import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, RefreshCw, Trash2, UserPlus } from "lucide-react";
import "./api/client";
import "./App.css";
import "./prototype/prototype.css";
import {
  ActionLabel,
  CopyInviteControl,
  NavItemLabel,
  SearchFieldIcon,
  SyncLabel,
} from "./prototype/look";
import { PrototypeSwitcher } from "./prototype/PrototypeSwitcher";
import {
  prototypeSwitcherVisible,
  readPrototypeVariant,
  type PrototypeVariant,
} from "./prototype/variant";
import {
  addManualOwnership,
  createGroup,
  deleteGroup,
  devConnectSteam,
  devLogin,
  getGroup,
  getGroupGame,
  getGroupInvite,
  getMe,
  getPlatformStatus,
  joinInvite,
  leaveGroup,
  listDevUsers,
  listGroupGames,
  listGroups,
  listLoginProviders,
  listUserOwnership,
  logout,
  previewInvite,
  removeGroupMember,
  refreshGameMetadata,
  removeManualOwnership,
  rotateGroupInvite,
  syncSteam,
  unlinkPlatformAccount,
  updateGroup,
  updateGroupMember,
} from "./api/gen/sdk.gen";
import type {
  DevUserBody,
  GroupDetailBody,
  GroupGameDetailBody,
  GroupGameListItem,
  GroupListItem,
  InvitePreviewBody,
  PlatformAccountBody,
  PlatformStatusBody,
  SourceRecord,
  UserBody,
  UserGameOwnershipItem,
} from "./api/gen/types.gen";

type View = "session-finder" | "games" | "upcoming" | "discover" | "needs-info" | "settings";

function formatSourceRecord(record: SourceRecord): string {
  const parts: string[] = [];
  if (record.onlineCoopMax) {
    parts.push(`co-op ${record.onlineCoopMax}`);
  }
  if (record.onlineMax) {
    parts.push(`online ${record.onlineMax}`);
  }
  if (record.lanMax) {
    parts.push(`LAN ${record.lanMax}`);
  }
  if (record.localMax) {
    parts.push(`local ${record.localMax}`);
  }
  if ((record.modes ?? []).length > 0) {
    parts.push((record.modes ?? []).join(", "));
  }
  if (record.freeToPlay) {
    parts.push("free-to-play");
  }
  const tags = [...(record.tags ?? []), ...(record.genres ?? [])];
  if (tags.length > 0) {
    parts.push(tags.join(", "));
  }
  if (record.releaseStage) {
    parts.push(record.releaseStage.replace("_", " "));
  }
  return parts.length > 0 ? ` ${parts.join(" · ")}` : " no source fields";
}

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

const LOGIN_PROVIDERS = ["google", "discord"] as const;
const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  discord: "Discord",
};

function providerLabel(provider: string | null): string {
  return (provider && PROVIDER_LABELS[provider]) || provider || "provider";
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
  } else if (linkErr === "cancelled") {
    linkError = `Cancelled linking ${errProvider}.`;
  } else if (linkErr) {
    linkError = `Could not link ${errProvider}.`;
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

function formatTimestamp(iso?: string): string {
  if (!iso) {
    return "Never";
  }
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
}

function formatSteamStatus(acct: PlatformAccountBody): string {
  if (acct.privacyWarning) {
    return "Private library";
  }
  if (acct.lastSyncStatus === "error") {
    return "Sync error";
  }
  return `Synced · ${acct.syncedGameCount} ${acct.syncedGameCount === 1 ? "Game" : "Games"}`;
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
  const [inviteCopyStatus, setInviteCopyStatus] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameStatus, setRenameStatus] = useState<string | null>(null);
  const [deleteConfirming, setDeleteConfirming] = useState(false);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const [platformStatus, setPlatformStatus] = useState<PlatformStatusBody | null>(null);
  const [ownershipGames, setOwnershipGames] = useState<UserGameOwnershipItem[]>([]);
  const [ownershipSearch, setOwnershipSearch] = useState("");
  const [steamBusy, setSteamBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [groupGames, setGroupGames] = useState<GroupGameListItem[]>([]);
  const [gamesSearch, setGamesSearch] = useState("");
  const [showSinglePlayer, setShowSinglePlayer] = useState(false);
  const [selectedGame, setSelectedGame] = useState<GroupGameDetailBody | null>(null);
  const [gamesBusy, setGamesBusy] = useState(false);
  const [prototypeVariant, setPrototypeVariant] = useState<PrototypeVariant | null>(
    readPrototypeVariant,
  );
  const [inviteCopied, setInviteCopied] = useState(false);

  const loadGroupGames = useCallback(
    async (groupId: number, search: string, includeSinglePlayer: boolean) => {
      const result = await listGroupGames({
        path: { id: groupId },
        query: { q: search || undefined, includeSinglePlayer },
      });
      if (result.data) {
        setGroupGames(result.data);
        return;
      }
      setGroupGames([]);
      if (result.error) {
        setError(errorDetail(result.error, "Could not load Games"));
      }
    },
    [],
  );

  const loadPlatformAndOwnership = useCallback(async () => {
    const [platformRes, ownershipRes] = await Promise.all([
      getPlatformStatus(),
      listUserOwnership(),
    ]);
    if (platformRes.data) {
      setPlatformStatus(platformRes.data);
    }
    if (ownershipRes.data) {
      setOwnershipGames(ownershipRes.data);
    }
  }, []);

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
      await loadPlatformAndOwnership();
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
      setPlatformStatus(null);
      setOwnershipGames([]);
      setGroupGames([]);
      setSelectedGame(null);
    }
    setReady(true);
  }, [acceptInvite, loadGroupDetail, loadGroups, loadPlatformAndOwnership]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!user || !activeGroup || view !== "games") {
      return;
    }
    void loadGroupGames(activeGroup.id, gamesSearch, showSinglePlayer);
  }, [user, activeGroup, view, gamesSearch, showSinglePlayer, loadGroupGames]);

  const steamNextSyncAt =
    (platformStatus?.accounts ?? []).find((acct) => acct.provider === "steam")?.nextSyncAt ?? null;

  useEffect(() => {
    if (!steamNextSyncAt) {
      return;
    }
    const wait = new Date(steamNextSyncAt).getTime() - Date.now();
    if (wait <= 0) {
      setNowMs(Date.now());
      return;
    }
    const id = window.setTimeout(() => setNowMs(Date.now()), wait + 25);
    return () => window.clearTimeout(id);
  }, [steamNextSyncAt]);

  useEffect(() => {
    if (!ready || !window.location.search) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.has("view") || params.has("linked") || params.has("link_error")) {
      const variant = params.get("variant");
      const next = variant ? `?variant=${encodeURIComponent(variant)}` : "";
      window.history.replaceState({}, "", `${window.location.pathname}${next}`);
    }
  }, [ready]);

  useEffect(() => {
    if (!deleteConfirming) {
      return;
    }
    cancelDeleteRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setDeleteConfirming(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleteConfirming]);

  useEffect(() => {
    if (view !== "settings") {
      setDeleteConfirming(false);
      setRenameStatus(null);
      setInviteCopyStatus(null);
    }
  }, [view]);

  useEffect(() => {
    setDeleteConfirming(false);
    setRenameStatus(null);
    setInviteCopyStatus(null);
    setInviteCopied(false);
  }, [activeGroup?.id]);

  useEffect(() => {
    if (prototypeVariant) {
      document.documentElement.dataset.prototypeVariant = prototypeVariant;
    } else {
      delete document.documentElement.dataset.prototypeVariant;
    }
    return () => {
      delete document.documentElement.dataset.prototypeVariant;
    };
  }, [prototypeVariant]);

  useEffect(() => {
    function onPopState() {
      setPrototypeVariant(readPrototypeVariant());
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!inviteCopied) {
      return;
    }
    const id = window.setTimeout(() => setInviteCopied(false), 1500);
    return () => window.clearTimeout(id);
  }, [inviteCopied]);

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
    await loadPlatformAndOwnership();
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
    setPlatformStatus(null);
    setOwnershipGames([]);
    setGroupGames([]);
    setSelectedGame(null);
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
    if (!activeGroup || !groupDetail) {
      return;
    }
    if (renameValue === groupDetail.name) {
      setRenameStatus(null);
      return;
    }
    setError(null);
    setRenameStatus(null);
    setInviteCopyStatus(null);
    const result = await updateGroup({ path: { id: activeGroup.id }, body: { name: renameValue } });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not rename Group"));
      return;
    }
    setGroupDetail(result.data);
    setRenameStatus("Group renamed");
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

  async function copyInviteLink() {
    if (!inviteLink) {
      return;
    }
    setInviteCopyStatus(null);
    setRenameStatus(null);
    try {
      await navigator.clipboard.writeText(inviteLink);
      setInviteCopyStatus("Invite Link copied");
      setInviteCopied(true);
    } catch {
      setInviteCopied(false);
      setInviteCopyStatus("Could not copy Invite Link. Copy it manually from the link above.");
    }
  }

  async function rotateInvite() {
    if (!activeGroup) {
      return;
    }
    setError(null);
    setInviteCopyStatus(null);
    setRenameStatus(null);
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
    setDeleteConfirming(false);
    const chosen = await loadGroups(user);
    if (chosen) {
      await loadGroupDetail(chosen.id);
    } else {
      setGroupDetail(null);
      setInviteLink(null);
    }
  }

  async function handleConnectSteamDev() {
    setError(null);
    setSteamBusy(true);
    try {
      const result = await devConnectSteam();
      if (!result.data) {
        setError(errorDetail(result.error, "Could not connect Steam"));
        return;
      }
      await loadPlatformAndOwnership();
    } finally {
      setSteamBusy(false);
    }
  }

  async function handleSyncSteam() {
    setError(null);
    setSteamBusy(true);
    try {
      const result = await syncSteam();
      if (!result.data) {
        setError(errorDetail(result.error, "Could not sync Steam library"));
        return;
      }
      await loadPlatformAndOwnership();
    } finally {
      setSteamBusy(false);
    }
  }

  async function handleUnlinkSteam() {
    setError(null);
    setSteamBusy(true);
    try {
      const result = await unlinkPlatformAccount({ path: { provider: "steam" } });
      if (result.error) {
        setError(errorDetail(result.error, "Could not unlink Steam"));
        return;
      }
      await loadPlatformAndOwnership();
    } finally {
      setSteamBusy(false);
    }
  }

  async function handleToggleManualOwnership(gameId: number, currentlyManual: boolean) {
    setError(null);
    if (currentlyManual) {
      const result = await removeManualOwnership({ path: { gameId } });
      if (result.error) {
        setError(errorDetail(result.error, "Could not remove manual Ownership"));
        return;
      }
    } else {
      const result = await addManualOwnership({ path: { gameId } });
      if (result.error) {
        setError(errorDetail(result.error, "Could not add manual Ownership"));
        return;
      }
    }
    const updated = await listUserOwnership();
    if (updated.data) {
      setOwnershipGames(updated.data);
    }
    if (activeGroup && view === "games") {
      await loadGroupGames(activeGroup.id, gamesSearch, showSinglePlayer);
    }
    if (selectedGame && selectedGame.id === gameId && activeGroup) {
      const detail = await getGroupGame({ path: { id: activeGroup.id, gameId } });
      if (detail.data) {
        setSelectedGame(detail.data);
      }
    }
  }

  async function openGame(gameId: number) {
    if (!activeGroup) {
      return;
    }
    setError(null);
    const result = await getGroupGame({ path: { id: activeGroup.id, gameId } });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not load Game"));
      return;
    }
    setSelectedGame(result.data);
  }

  async function handleRefreshMetadata() {
    if (!selectedGame || !activeGroup) {
      return;
    }
    setError(null);
    setGamesBusy(true);
    try {
      const result = await refreshGameMetadata({ path: { gameId: selectedGame.id } });
      if (!result.data) {
        setError(errorDetail(result.error, "Could not refresh metadata"));
        return;
      }
      const detail = await getGroupGame({
        path: { id: activeGroup.id, gameId: selectedGame.id },
      });
      if (detail.data) {
        setSelectedGame(detail.data);
      }
      await loadGroupGames(activeGroup.id, gamesSearch, showSinglePlayer);
    } finally {
      setGamesBusy(false);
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
    const signInProviders = LOGIN_PROVIDERS.filter((provider) => providers.includes(provider));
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

  const current = NAV.find((item) => item.id === view) ?? NAV[0];
  const isOwner = groupDetail?.role === "owner";
  const members = groupDetail?.members ?? [];
  const ownerCount = members.filter((member) => member.role === "owner").length;
  const steamAccount =
    (platformStatus?.accounts ?? []).find((acct) => acct.provider === "steam") ?? null;
  const steamCooldownActive = Boolean(
    steamAccount?.nextSyncAt && new Date(steamAccount.nextSyncAt).getTime() > nowMs,
  );
  const query = ownershipSearch.trim().toLowerCase();
  const visibleOwnership = query
    ? ownershipGames.filter((game) => game.name.toLowerCase().includes(query))
    : ownershipGames;
  const linkedProviders = user.providers ?? [];
  const unlinkedProviders = LOGIN_PROVIDERS.filter(
    (provider) => providers.includes(provider) && !linkedProviders.includes(provider),
  );

  return (
    <div
      className={`shell${navOpen ? " nav-open" : ""}`}
      data-testid="app-shell"
      data-prototype-variant={prototypeVariant ?? undefined}
    >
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
              <NavItemLabel variant={prototypeVariant} id={item.id} label={item.label} />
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
                <div className="group-settings-split">
                  <div className="settings-main">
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
                          <ActionLabel variant={prototypeVariant} icon={Pencil}>
                            Rename
                          </ActionLabel>
                        </button>
                        {renameStatus ? (
                          <p
                            role="status"
                            aria-live="polite"
                            className="lede"
                            data-testid="rename-status"
                          >
                            {renameStatus}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <p data-testid="group-name-readonly">{groupDetail.name}</p>
                    )}
                    {inviteLink ? (
                      <div
                        className={
                          prototypeVariant === "B" ? "settings-row invite-toolbar" : "settings-row"
                        }
                      >
                        <p>
                          Invite Link:{" "}
                          <a
                            className="invite-link"
                            href={inviteLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid="invite-link"
                          >
                            {inviteLink}
                          </a>
                        </p>
                        <button
                          type="button"
                          className={prototypeVariant === "B" ? "btn icon-only" : "btn"}
                          data-testid="copy-invite-link"
                          aria-label="Copy Invite Link"
                          title={prototypeVariant === "B" ? "Copy Invite Link" : undefined}
                          onClick={() => void copyInviteLink()}
                        >
                          <CopyInviteControl variant={prototypeVariant} copied={inviteCopied} />
                        </button>
                        {inviteCopyStatus ? (
                          <p
                            role={inviteCopyStatus.startsWith("Could not") ? "alert" : "status"}
                            aria-live="polite"
                            className={inviteCopyStatus.startsWith("Could not") ? "error" : "lede"}
                            data-testid="invite-link-status"
                          >
                            {inviteCopyStatus}
                          </p>
                        ) : null}
                      </div>
                    ) : isOwner || groupDetail.membersCanInvite ? (
                      <p>Could not load Invite Link.</p>
                    ) : (
                      <p>Invite Link is limited to Owners.</p>
                    )}
                    {isOwner ? (
                      <div className="settings-row">
                        <button
                          type="button"
                          className="btn"
                          data-testid="rotate-invite"
                          onClick={() => void rotateInvite()}
                        >
                          <ActionLabel variant={prototypeVariant} icon={RefreshCw}>
                            Rotate Invite Link
                          </ActionLabel>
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
                    ) : null}
                  </div>
                  <div className="settings-side">
                    {isOwner ? (
                      <>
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
                                  <ActionLabel variant={prototypeVariant} icon={UserPlus}>
                                    Promote to Owner
                                  </ActionLabel>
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
                        {deleteConfirming ? (
                          <div className="settings-row" data-testid="delete-group-confirm">
                            <p>Delete this Group? This cannot be undone.</p>
                            <button
                              ref={cancelDeleteRef}
                              type="button"
                              className="btn"
                              data-testid="cancel-delete-group"
                              onClick={() => setDeleteConfirming(false)}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn danger"
                              data-testid="confirm-delete-group"
                              onClick={() => void deleteActiveGroup()}
                            >
                              <ActionLabel variant={prototypeVariant} icon={Trash2}>
                                Delete Group
                              </ActionLabel>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn danger"
                            data-testid="delete-group"
                            onClick={() => setDeleteConfirming(true)}
                          >
                            <ActionLabel variant={prototypeVariant} icon={Trash2}>
                              Delete Group
                            </ActionLabel>
                          </button>
                        )}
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
                      onClick={() => {
                        setDeleteConfirming(false);
                        void leaveActiveGroup();
                      }}
                    >
                      Leave Group
                    </button>
                  </div>
                </div>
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
                  {linkedProviders.map((provider) => (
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
              {unlinkedProviders.length > 0 ? (
                <div className="settings-row" data-testid="profile-link-actions">
                  {unlinkedProviders.map((provider) => (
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

              <div className="profile-section" data-testid="steam-account-section">
                <h2>Steam Platform Account</h2>
                {!steamAccount ? (
                  <>
                    <p>
                      Status: <span data-testid="steam-sync-status">Not connected</span>
                    </p>
                    {devUsers.length > 0 ? (
                      <button
                        type="button"
                        className="btn primary"
                        data-testid="connect-steam"
                        disabled={steamBusy}
                        onClick={() => void handleConnectSteamDev()}
                      >
                        Connect Steam
                      </button>
                    ) : platformStatus?.steamConfigured ? (
                      <a
                        className="btn primary"
                        href="/api/platform/steam/start"
                        data-testid="connect-steam"
                      >
                        Connect Steam
                      </a>
                    ) : (
                      <p className="lede" data-testid="steam-unconfigured">
                        Steam integration is not configured on this server.
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p>
                      SteamID64:{" "}
                      <span data-testid="steam-external-id">{steamAccount.externalId}</span>
                    </p>
                    <p>
                      Status:{" "}
                      <span data-testid="steam-sync-status">{formatSteamStatus(steamAccount)}</span>
                    </p>
                    <p>
                      Last synced:{" "}
                      <span data-testid="steam-last-synced">
                        {formatTimestamp(steamAccount.lastSyncedAt)}
                      </span>
                    </p>
                    {steamAccount.privacyWarning ? (
                      <div
                        role="status"
                        className="privacy-warning"
                        data-testid="steam-privacy-warning"
                      >
                        <strong>Your Steam library is private.</strong> Open Steam → Edit Profile →
                        Privacy Settings, set <strong>My profile</strong> and{" "}
                        <strong>Game details</strong> to <strong>Public</strong>. Then use{" "}
                        <strong>Sync now</strong> when the cooldown ends, or mark owned Games
                        manually below.
                      </div>
                    ) : null}
                    <div className="settings-row">
                      <button
                        type="button"
                        className="btn"
                        data-testid="sync-steam"
                        disabled={steamBusy || steamCooldownActive}
                        onClick={() => void handleSyncSteam()}
                      >
                        <SyncLabel variant={prototypeVariant} busy={steamBusy} />
                      </button>
                      <button
                        type="button"
                        className="btn"
                        data-testid="unlink-steam"
                        disabled={steamBusy}
                        onClick={() => void handleUnlinkSteam()}
                      >
                        Unlink Steam
                      </button>
                    </div>
                    {steamCooldownActive && steamAccount.nextSyncAt ? (
                      <p className="lede" data-testid="steam-cooldown">
                        Sync cooldown active until {formatTimestamp(steamAccount.nextSyncAt)}.
                      </p>
                    ) : null}
                  </>
                )}
              </div>

              <div className="profile-section" data-testid="manual-ownership-section">
                <h2>Game Ownership</h2>
                <p className="lede">
                  Mark non-Steam copies (Game Pass, Epic Games, GOG) or override while keeping Steam
                  private. Unlinking Steam preserves manual Ownership.
                </p>
                <div className="settings-row">
                  <input
                    data-testid="ownership-search"
                    value={ownershipSearch}
                    placeholder="Filter known Games…"
                    onChange={(event) => setOwnershipSearch(event.target.value)}
                  />
                </div>
                {ownershipGames.length === 0 ? (
                  <p className="lede" data-testid="ownership-empty">
                    No Games known yet. Connect Steam to import your library.
                  </p>
                ) : (
                  <ul className="ownership-list" data-testid="ownership-game-list">
                    {visibleOwnership.map((game) => {
                      const sources = game.sources ?? [];
                      const hasSteam = sources.includes("steam");
                      const hasManual = sources.includes("manual");
                      return (
                        <li key={game.gameId} data-testid={`ownership-game-${game.gameId}`}>
                          <span className="game-title">{game.name}</span>
                          <span
                            className="badge-row"
                            data-testid={`ownership-sources-${game.gameId}`}
                          >
                            {hasSteam ? <span className="badge steam">Steam</span> : null}
                            {hasManual ? <span className="badge manual">Manual</span> : null}
                          </span>
                          <button
                            type="button"
                            className="btn"
                            aria-pressed={hasManual}
                            data-testid={`manual-ownership-toggle-${game.gameId}`}
                            onClick={() => void handleToggleManualOwnership(game.gameId, hasManual)}
                          >
                            {hasManual ? "Remove manual" : "Mark owned"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>
          </>
        ) : view === "games" ? (
          <section className="card wide" data-testid="view-games">
            <h1>Games</h1>
            {!activeGroup ? (
              <p>Create or join a Group to browse Games owned by Members.</p>
            ) : (
              <>
                <div className="settings-row games-toolbar">
                  {prototypeVariant === "C" ? (
                    <div className="field-with-icon">
                      <SearchFieldIcon variant={prototypeVariant} />
                      <input
                        data-testid="games-search"
                        value={gamesSearch}
                        placeholder="Search Games…"
                        onChange={(event) => setGamesSearch(event.target.value)}
                      />
                    </div>
                  ) : (
                    <input
                      data-testid="games-search"
                      value={gamesSearch}
                      placeholder="Search Games…"
                      onChange={(event) => setGamesSearch(event.target.value)}
                    />
                  )}
                  <button
                    type="button"
                    className="btn"
                    role="switch"
                    aria-checked={showSinglePlayer}
                    data-testid="show-single-player"
                    onClick={() => setShowSinglePlayer((open) => !open)}
                  >
                    Show single-player games: {showSinglePlayer ? "on" : "off"}
                  </button>
                </div>
                {selectedGame ? (
                  <div className="game-detail" data-testid="game-detail">
                    <button
                      type="button"
                      className="btn"
                      data-testid="game-detail-back"
                      onClick={() => setSelectedGame(null)}
                    >
                      Back to Games
                    </button>
                    <h2 data-testid="game-detail-name">{selectedGame.name}</h2>
                    <p data-testid="game-detail-cap">
                      {selectedGame.cap.value
                        ? `Up to ${selectedGame.cap.value} ${selectedGame.cap.kind ?? "players"} · ${selectedGame.cap.source}`
                        : "Player cap unknown"}
                    </p>
                    <ul className="source-list" data-testid="game-detail-sources">
                      {(selectedGame.sources ?? []).map((source) => (
                        <li key={source.source} data-testid={`game-source-${source.source}`}>
                          <strong>{source.source}</strong>
                          <span>{formatSourceRecord(source.record)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="settings-row">
                      <button
                        type="button"
                        className="btn"
                        aria-pressed={selectedGame.manualOwnedByMe}
                        data-testid="game-detail-ownership"
                        onClick={() =>
                          void handleToggleManualOwnership(
                            selectedGame.id,
                            selectedGame.manualOwnedByMe,
                          )
                        }
                      >
                        {selectedGame.manualOwnedByMe ? "Remove manual Ownership" : "Mark owned"}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        data-testid="refresh-metadata"
                        disabled={gamesBusy}
                        onClick={() => void handleRefreshMetadata()}
                      >
                        Refresh metadata
                      </button>
                    </div>
                  </div>
                ) : groupGames.length === 0 ? (
                  <p className="lede" data-testid="games-empty">
                    No Games in this Group pool yet. Connect Steam or mark Ownership.
                  </p>
                ) : (
                  <ul className="games-list" data-testid="games-list">
                    {groupGames.map((game) => (
                      <li key={game.id}>
                        <button
                          type="button"
                          className="game-row"
                          data-testid={`game-row-${game.id}`}
                          onClick={() => void openGame(game.id)}
                        >
                          {game.coverUrl ? (
                            <img className="game-cover" src={game.coverUrl} alt="" />
                          ) : (
                            <span className="game-cover placeholder" />
                          )}
                          <span className="game-row-body">
                            <span className="game-title">{game.name}</span>
                            <span className="game-meta">
                              {game.releaseStage.replace("_", " ")}
                              {(game.tags ?? []).length > 0
                                ? ` · ${(game.tags ?? []).join(", ")}`
                                : ""}
                            </span>
                            <span className="game-meta" data-testid={`game-cap-${game.id}`}>
                              {game.cap.value
                                ? `Up to ${game.cap.value} ${game.cap.kind ?? "players"} · ${game.cap.source}`
                                : "Player cap unknown"}
                            </span>
                            <span className="owner-row" data-testid={`game-owners-${game.id}`}>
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
                                {game.ownerCount}{" "}
                                {game.ownerCount === 1 ? "Member owns" : "Members own"}
                              </span>
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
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
      {prototypeSwitcherVisible() ? (
        <PrototypeSwitcher current={prototypeVariant} onChange={setPrototypeVariant} />
      ) : null}
    </div>
  );
}
