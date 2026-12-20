import { useCallback, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  CalendarClock,
  Check,
  CircleHelp,
  Compass,
  Copy,
  Dices,
  Library,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  UserPlus,
} from "lucide-react";
import "./api/client";
import "./App.css";
import {
  addGroupGameTag,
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
  listGroupDiscover,
  listGroupGames,
  listGroupUpcoming,
  listSessionFinder,
  listGroups,
  listLoginProviders,
  listUserOwnership,
  logout,
  previewInvite,
  removeGroupGameTag,
  removeGroupMember,
  refreshGameMetadata,
  removeManualOwnership,
  resetMetadataCorrection,
  rotateGroupInvite,
  syncSteam,
  trackDiscoverGame,
  unlinkPlatformAccount,
  updateGroup,
  updateGroupGameStatus,
  updateGroupMember,
  updateStandingInterest,
  upsertMetadataCorrection,
} from "./api/gen/sdk.gen";
import type {
  DevUserBody,
  DiscoverHitBody,
  GroupDetailBody,
  GroupGameDetailBody,
  GroupGameListItem,
  GroupListItem,
  InvitePreviewBody,
  PlatformAccountBody,
  PlatformStatusBody,
  SessionFinderItem,
  SourceRecord,
  UserBody,
  UserGameOwnershipItem,
} from "./api/gen/types.gen";

type View = "session-finder" | "games" | "upcoming" | "discover" | "needs-info" | "settings";

function parseCap(value: string): number | undefined {
  const parsed = Number(value);
  if (!value.trim() || !Number.isInteger(parsed) || parsed < 1) {
    return undefined;
  }
  return parsed;
}

function GameBadges({
  game,
  detail,
}: {
  game: Pick<
    GroupGameListItem,
    "id" | "multiplayerViaMod" | "freeToPlay" | "singleCopyFriendsPass"
  >;
  detail?: boolean;
}) {
  return (
    <span className="badge-row">
      {game.multiplayerViaMod ? (
        <span
          className="badge mod"
          data-testid={detail ? "badge-mod" : `game-badge-mod-${game.id}`}
        >
          Mod
        </span>
      ) : null}
      {game.freeToPlay ? (
        <span
          className="badge f2p"
          data-testid={detail ? "badge-free-to-play" : `game-badge-f2p-${game.id}`}
        >
          Free to Play
        </span>
      ) : null}
      {game.singleCopyFriendsPass ? (
        <span
          className="badge friends"
          data-testid={detail ? "badge-friends-pass" : `game-badge-friends-${game.id}`}
        >
          Friend&apos;s Pass
        </span>
      ) : null}
    </span>
  );
}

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

const ICON_PROPS = { size: 16, strokeWidth: 1.75, "aria-hidden": true as const };

function LabeledIcon({
  icon: Icon,
  children,
  spin,
}: {
  icon: LucideIcon;
  children: string;
  spin?: boolean;
}) {
  return (
    <>
      <Icon {...ICON_PROPS} className={spin ? "spin" : undefined} />
      {children}
    </>
  );
}

function SearchField({
  testId,
  value,
  placeholder,
  onChange,
}: {
  testId: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field-with-icon">
      <Search className="field-icon" {...ICON_PROPS} />
      <input
        data-testid={testId}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

const NAV: { id: View; label: string; testId: string; icon: LucideIcon }[] = [
  { id: "session-finder", label: "Session Finder", testId: "nav-session-finder", icon: Dices },
  { id: "games", label: "Games", testId: "nav-games", icon: Library },
  { id: "upcoming", label: "Upcoming & Early Access", testId: "nav-upcoming", icon: CalendarClock },
  { id: "discover", label: "Discover", testId: "nav-discover", icon: Compass },
  { id: "needs-info", label: "Needs Info", testId: "nav-needs-info", icon: CircleHelp },
  { id: "settings", label: "Settings", testId: "nav-settings", icon: Settings },
];

function inviteTokenFromLocation(): string | null {
  const match = window.location.pathname.match(/^\/invite\/([^/]+)\/?$/);
  if (match) {
    return decodeURIComponent(match[1]);
  }
  return sessionStorage.getItem("groop.pendingInvite");
}

const VIEW_BY_PATH: Record<string, View> = {
  "/": "session-finder",
  "/session-finder": "session-finder",
  "/games": "games",
  "/upcoming": "upcoming",
  "/discover": "discover",
  "/needs-info": "needs-info",
  "/settings": "settings",
};

function pathForView(view: View): string {
  return view === "session-finder" ? "/" : `/${view}`;
}

function gameDetailPath(groupId: number, gameId: number): string {
  return `/groups/${groupId}/games/${gameId}`;
}

function parseAppRoute(): { view: View; groupId: number | null; gameId: number | null } {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const gameMatch = path.match(/^\/groups\/(\d+)\/games\/(\d+)$/);
  if (gameMatch) {
    return { view: "games", groupId: Number(gameMatch[1]), gameId: Number(gameMatch[2]) };
  }
  const params = new URLSearchParams(window.location.search);
  if (params.get("view") === "settings") {
    return { view: "settings", groupId: null, gameId: null };
  }
  return { view: VIEW_BY_PATH[path] ?? "session-finder", groupId: null, gameId: null };
}

function writePath(path: string, mode: "push" | "replace" = "push") {
  if (window.location.pathname === path && window.location.search === "") {
    return;
  }
  if (mode === "replace") {
    window.history.replaceState({}, "", path);
    return;
  }
  window.history.pushState({}, "", path);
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
  groupId: number | null;
  gameId: number | null;
  linkStatus: string | null;
  linkError: string | null;
} {
  const route = parseAppRoute();
  const params = new URLSearchParams(window.location.search);
  const view: View = route.view;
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
    groupId: route.groupId,
    gameId: route.gameId,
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

const GROUP_STATUSES = ["watching", "backlog", "playing", "played", "dismissed"] as const;
const STANDING_INTERESTS = ["keen", "okay", "pass"] as const;

function formatDomainLabel(value: string): string {
  return value
    .split("_")
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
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
  const [inviteCopied, setInviteCopied] = useState(false);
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
  const [upcomingGames, setUpcomingGames] = useState<GroupGameListItem[]>([]);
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
  const [gamesSearch, setGamesSearch] = useState("");
  const [showSinglePlayer, setShowSinglePlayer] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const [interestFilter, setInterestFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [knownCustomTags, setKnownCustomTags] = useState<string[]>([]);
  const [showDismissed, setShowDismissed] = useState(false);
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
  const [customTagDraft, setCustomTagDraft] = useState("");
  const [selectedGame, setSelectedGame] = useState<GroupGameDetailBody | null>(null);
  const [gamesBusy, setGamesBusy] = useState(false);
  const [needsInfoGames, setNeedsInfoGames] = useState<GroupGameListItem[]>([]);
  const [needsOnlineMax, setNeedsOnlineMax] = useState<Record<number, string>>({});
  const [needsCoopMax, setNeedsCoopMax] = useState<Record<number, string>>({});
  const [needsFreeToPlay, setNeedsFreeToPlay] = useState<Record<number, boolean>>({});
  const [needsFriendsPass, setNeedsFriendsPass] = useState<Record<number, boolean>>({});
  const [correctionOnlineMax, setCorrectionOnlineMax] = useState("");
  const [correctionCoopMax, setCorrectionCoopMax] = useState("");
  const [correctionLanMax, setCorrectionLanMax] = useState("");
  const [correctionLocalMax, setCorrectionLocalMax] = useState("");
  const [correctionFreeToPlay, setCorrectionFreeToPlay] = useState(false);
  const [correctionFriendsPass, setCorrectionFriendsPass] = useState(false);
  const [correctionViaMod, setCorrectionViaMod] = useState(false);
  const [correctionModNote, setCorrectionModNote] = useState("");

  const loadGroupGames = useCallback(
    async (
      groupId: number,
      search: string,
      includeSinglePlayer: boolean,
      status: string,
      interest: string,
      tag: string,
      dismissed: boolean,
    ) => {
      const result = await listGroupGames({
        path: { id: groupId },
        query: {
          q: search || undefined,
          includeSinglePlayer,
          status: status || undefined,
          interest: interest || undefined,
          tag: tag || undefined,
          showDismissed: dismissed,
        },
      });
      if (result.data) {
        setGroupGames(result.data);
        const tags = [...new Set(result.data.flatMap((game) => game.customTags ?? []))].sort();
        if (!status && !interest && !tag) {
          setKnownCustomTags(tags);
        } else {
          setKnownCustomTags((prev) => [...new Set([...prev, ...tags])].sort());
        }
        return;
      }
      setGroupGames([]);
      if (result.error) {
        setError(errorDetail(result.error, "Could not load Games"));
      }
    },
    [],
  );

  const loadNeedsInfo = useCallback(async (groupId: number) => {
    const result = await listGroupGames({ path: { id: groupId }, query: { needsInfo: true } });
    if (result.data) {
      setNeedsInfoGames(result.data);
      return;
    }
    setNeedsInfoGames([]);
    if (result.error) {
      setError(errorDetail(result.error, "Could not load Needs Info"));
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

  const loadUpcoming = useCallback(async (groupId: number) => {
    const result = await listGroupUpcoming({ path: { id: groupId } });
    if (result.data) {
      setUpcomingGames(result.data);
      return;
    }
    setUpcomingGames([]);
    if (result.error) {
      setError(errorDetail(result.error, "Could not load Upcoming & Early Access"));
    }
  }, []);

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

  const openGame = useCallback(
    async (gameId: number, groupId = activeGroup?.id, updateHistory = true) => {
      if (!groupId) {
        return;
      }
      setError(null);
      const result = await getGroupGame({ path: { id: groupId, gameId } });
      if (!result.data) {
        setError(errorDetail(result.error, "Could not load Game"));
        return;
      }
      setView("games");
      setSelectedGame(result.data);
      if (updateHistory) {
        writePath(gameDetailPath(groupId, gameId));
      }
    },
    [activeGroup?.id],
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
      const route = parseAppRoute();
      const chosen = await loadGroups(signedIn, route.groupId ?? undefined);
      if (chosen && !pending) {
        await loadGroupDetail(chosen.id);
        if (route.groupId && chosen.id !== route.groupId) {
          setError("You are not a Member of that Group.");
        } else if (route.gameId) {
          setView("games");
          const detail = await getGroupGame({ path: { id: chosen.id, gameId: route.gameId } });
          if (detail.data) {
            setSelectedGame(detail.data);
          } else {
            setError(errorDetail(detail.error, "Could not load Game"));
          }
        }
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
      setUpcomingGames([]);
      setNeedsInfoGames([]);
      setKnownCustomTags([]);
      setSelectedGame(null);
    }
    setReady(true);
  }, [acceptInvite, loadGroupDetail, loadGroups, loadPlatformAndOwnership]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!groupDetail) {
      setRosterIds([]);
      setRosterGroupId(null);
      return;
    }
    if (rosterGroupId !== groupDetail.id) {
      setRosterIds((groupDetail.members ?? []).map((member) => member.id));
      setRosterGroupId(groupDetail.id);
      setPlayerCountOverride("");
      setFinderTags([]);
      setKnownFinderTags([]);
    }
  }, [groupDetail, rosterGroupId]);

  useEffect(() => {
    if (!user || !activeGroup || view !== "session-finder" || rosterIds.length === 0) {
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
    view,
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
    if (!user || !activeGroup || view !== "games") {
      return;
    }
    void loadGroupGames(
      activeGroup.id,
      gamesSearch,
      showSinglePlayer,
      statusFilter,
      interestFilter,
      tagFilter,
      showDismissed,
    );
  }, [
    user,
    activeGroup,
    view,
    gamesSearch,
    showSinglePlayer,
    statusFilter,
    interestFilter,
    tagFilter,
    showDismissed,
    loadGroupGames,
  ]);

  useEffect(() => {
    if (!user || !activeGroup || view !== "upcoming") {
      return;
    }
    void loadUpcoming(activeGroup.id);
  }, [user, activeGroup, view, loadUpcoming]);

  useEffect(() => {
    if (!user || !activeGroup) {
      return;
    }
    void loadNeedsInfo(activeGroup.id);
  }, [user, activeGroup, loadNeedsInfo]);

  useEffect(() => {
    if (!selectedGame) {
      return;
    }
    const correction = selectedGame.correction;
    setCorrectionOnlineMax(correction?.onlineMax != null ? String(correction.onlineMax) : "");
    setCorrectionCoopMax(correction?.onlineCoopMax != null ? String(correction.onlineCoopMax) : "");
    setCorrectionLanMax(correction?.lanMax != null ? String(correction.lanMax) : "");
    setCorrectionLocalMax(correction?.localMax != null ? String(correction.localMax) : "");
    setCorrectionFreeToPlay(selectedGame.freeToPlay);
    setCorrectionFriendsPass(selectedGame.singleCopyFriendsPass);
    setCorrectionViaMod(selectedGame.multiplayerViaMod);
    setCorrectionModNote(correction?.modNote ?? "");
  }, [selectedGame]);

  useEffect(() => {
    function onPopState() {
      const route = parseAppRoute();
      setView(route.view);
      if (!route.gameId) {
        setSelectedGame(null);
        return;
      }
      if (user && route.groupId) {
        void openGame(route.gameId, route.groupId, false);
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [openGame, user]);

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
      window.history.replaceState({}, "", window.location.pathname);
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
      setInviteCopied(false);
    }
  }, [view]);

  useEffect(() => {
    setDeleteConfirming(false);
    setRenameStatus(null);
    setInviteCopyStatus(null);
    setInviteCopied(false);
  }, [activeGroup?.id]);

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
    setNavOpen(false);
    await loadPlatformAndOwnership();
    const pending = inviteTokenFromLocation();
    setInviteToken(pending);
    const route = parseAppRoute();
    setView(pending ? "session-finder" : route.view);
    const chosen = await loadGroups(result.data, route.groupId ?? undefined);
    if (pending) {
      await acceptInvite(pending, result.data);
    } else if (chosen) {
      await loadGroupDetail(chosen.id);
      if (route.gameId && route.groupId === chosen.id) {
        await openGame(route.gameId, chosen.id, false);
      }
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
    setUpcomingGames([]);
    setFinderGames([]);
    setKnownCustomTags([]);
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
    setStatusFilter("");
    setInterestFilter("");
    setTagFilter("");
    setKnownCustomTags([]);
    setSelectedGame(null);
    writePath(pathForView(view), "replace");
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
    setInviteCopied(false);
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
    setInviteCopied(false);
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
      await loadGroupGames(
        activeGroup.id,
        gamesSearch,
        showSinglePlayer,
        statusFilter,
        interestFilter,
        tagFilter,
        showDismissed,
      );
    }
    if (selectedGame && selectedGame.id === gameId && activeGroup) {
      const detail = await getGroupGame({ path: { id: activeGroup.id, gameId } });
      if (detail.data) {
        setSelectedGame(detail.data);
      }
    }
  }

  function closeGame() {
    setSelectedGame(null);
    writePath("/games");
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
      await loadGroupGames(
        activeGroup.id,
        gamesSearch,
        showSinglePlayer,
        statusFilter,
        interestFilter,
        tagFilter,
        showDismissed,
      );
    } finally {
      setGamesBusy(false);
    }
  }

  async function reloadGamesAndDetail(gameId?: number) {
    if (!activeGroup) {
      return;
    }
    if (view === "games") {
      await loadGroupGames(
        activeGroup.id,
        gamesSearch,
        showSinglePlayer,
        statusFilter,
        interestFilter,
        tagFilter,
        showDismissed,
      );
    }
    if (view === "upcoming") {
      await loadUpcoming(activeGroup.id);
    }
    await loadNeedsInfo(activeGroup.id);
    if (gameId) {
      const detail = await getGroupGame({ path: { id: activeGroup.id, gameId } });
      if (detail.data) {
        setSelectedGame(detail.data);
      }
    }
  }

  async function handleGroupStatus(status: (typeof GROUP_STATUSES)[number] | null) {
    if (!selectedGame || !activeGroup) {
      return;
    }
    setError(null);
    const result = await updateGroupGameStatus({
      path: { id: activeGroup.id, gameId: selectedGame.id },
      body: { status: status as "watching" },
    });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not update Group Status"));
      return;
    }
    setSelectedGame(result.data);
    await reloadGamesAndDetail();
  }

  async function handleStandingInterest(interest: (typeof STANDING_INTERESTS)[number] | null) {
    if (!selectedGame || !activeGroup) {
      return;
    }
    setError(null);
    const result = await updateStandingInterest({
      path: { id: activeGroup.id, gameId: selectedGame.id },
      body: { interest: interest as "keen" },
    });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not update Standing Interest"));
      return;
    }
    setSelectedGame(result.data);
    await reloadGamesAndDetail();
  }

  async function handleAddCustomTag() {
    if (!selectedGame || !activeGroup) {
      return;
    }
    setError(null);
    const result = await addGroupGameTag({
      path: { id: activeGroup.id, gameId: selectedGame.id },
      body: { tag: customTagDraft },
    });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not add Custom Tag"));
      return;
    }
    setCustomTagDraft("");
    setSelectedGame(result.data);
    await reloadGamesAndDetail();
  }

  async function saveCorrection(
    gameId: number,
    body: {
      onlineMax?: number;
      onlineCoopMax?: number;
      lanMax?: number;
      localMax?: number;
      freeToPlay?: boolean;
      singleCopyFriendsPass?: boolean;
      multiplayerViaMod?: boolean;
      modNote?: string;
      singlePlayerOnly?: boolean;
    },
  ) {
    if (!activeGroup) {
      return;
    }
    setError(null);
    const result = await upsertMetadataCorrection({
      path: { id: activeGroup.id, gameId },
      body,
    });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not save Metadata Correction"));
      return;
    }
    if (selectedGame?.id === gameId) {
      setSelectedGame(result.data);
    }
    await reloadGamesAndDetail(selectedGame?.id === gameId ? gameId : undefined);
  }

  async function handleSaveCorrection() {
    if (!selectedGame) {
      return;
    }
    await saveCorrection(selectedGame.id, {
      onlineMax: parseCap(correctionOnlineMax),
      onlineCoopMax: parseCap(correctionCoopMax),
      lanMax: parseCap(correctionLanMax),
      localMax: parseCap(correctionLocalMax),
      freeToPlay:
        selectedGame.correction?.freeToPlay == null &&
        correctionFreeToPlay === selectedGame.freeToPlay
          ? undefined
          : correctionFreeToPlay,
      singleCopyFriendsPass:
        selectedGame.correction?.singleCopyFriendsPass == null &&
        correctionFriendsPass === selectedGame.singleCopyFriendsPass
          ? undefined
          : correctionFriendsPass,
      multiplayerViaMod:
        selectedGame.correction?.multiplayerViaMod == null &&
        correctionViaMod === selectedGame.multiplayerViaMod
          ? undefined
          : correctionViaMod,
      modNote: correctionModNote.trim() || undefined,
      singlePlayerOnly: selectedGame.correction?.singlePlayerOnly,
    });
  }

  async function handleResetCorrection() {
    if (!selectedGame || !activeGroup) {
      return;
    }
    setError(null);
    const result = await resetMetadataCorrection({
      path: { id: activeGroup.id, gameId: selectedGame.id },
    });
    if (!result.data) {
      setError(errorDetail(result.error, "Could not reset Metadata Correction"));
      return;
    }
    setSelectedGame(result.data);
    await reloadGamesAndDetail(selectedGame.id);
  }

  async function handleRemoveCustomTag(tag: string) {
    if (!selectedGame || !activeGroup) {
      return;
    }
    setError(null);
    const result = await removeGroupGameTag({
      path: { id: activeGroup.id, gameId: selectedGame.id, tag },
    });
    if (result.error) {
      setError(errorDetail(result.error, "Could not remove Custom Tag"));
      return;
    }
    await reloadGamesAndDetail(selectedGame.id);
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
  const customTagChoices = [
    ...new Set(knownCustomTags.concat(tagFilter ? [tagFilter] : [])),
  ].sort();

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
                setSelectedGame(null);
                setView(item.id);
                writePath(pathForView(item.id));
                setNavOpen(false);
              }}
            >
              <LabeledIcon icon={item.icon}>{item.label}</LabeledIcon>
              {item.id === "needs-info" ? (
                <span className="nav-count" data-testid="needs-info-count">
                  {needsInfoGames.length}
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
              <section className="card wide" data-testid="group-settings">
                <h1>Group Settings</h1>
                <div className="group-settings-split">
                  <div className="settings-main" data-testid="settings-main-identity">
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
                          <LabeledIcon icon={Pencil}>Rename</LabeledIcon>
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
                      <div className="settings-row">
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
                          className="btn"
                          data-testid="copy-invite-link"
                          onClick={() => void copyInviteLink()}
                        >
                          {inviteCopied ? (
                            <LabeledIcon icon={Check}>Copied</LabeledIcon>
                          ) : (
                            <LabeledIcon icon={Copy}>Copy Invite Link</LabeledIcon>
                          )}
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
                          <LabeledIcon icon={RefreshCw}>Rotate Invite Link</LabeledIcon>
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
                                  <LabeledIcon icon={UserPlus}>Promote to Owner</LabeledIcon>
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
                              <LabeledIcon icon={Trash2}>Delete Group</LabeledIcon>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn danger"
                            data-testid="delete-group"
                            onClick={() => setDeleteConfirming(true)}
                          >
                            <LabeledIcon icon={Trash2}>Delete Group</LabeledIcon>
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
              <section className="card wide" data-testid="group-settings-empty">
                <h1>Group Settings</h1>
                <p>Create or join a Group to manage Members and Invite Links.</p>
              </section>
            )}
            <section className="card wide" data-testid="profile-settings">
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
                        <LabeledIcon icon={RefreshCw} spin={steamBusy}>
                          Sync now
                        </LabeledIcon>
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
                  <SearchField
                    testId="ownership-search"
                    value={ownershipSearch}
                    placeholder="Filter known Games…"
                    onChange={setOwnershipSearch}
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
                  <SearchField
                    testId="games-search"
                    value={gamesSearch}
                    placeholder="Search Games…"
                    onChange={setGamesSearch}
                  />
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
                  <button
                    type="button"
                    className="btn"
                    role="switch"
                    aria-checked={showDismissed}
                    data-testid="show-dismissed"
                    onClick={() => setShowDismissed((open) => !open)}
                  >
                    Show dismissed: {showDismissed ? "on" : "off"}
                  </button>
                </div>
                <div className="filter-row" data-testid="games-filters">
                  <button
                    type="button"
                    className={statusFilter === "" ? "chip active" : "chip"}
                    aria-pressed={statusFilter === ""}
                    data-testid="filter-status-all"
                    onClick={() => setStatusFilter("")}
                  >
                    All statuses
                  </button>
                  {GROUP_STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      className={`${statusFilter === status ? "chip active" : "chip"} status-${status}`}
                      aria-pressed={statusFilter === status}
                      data-testid={`filter-status-${status}`}
                      onClick={() => setStatusFilter(status)}
                    >
                      {formatDomainLabel(status)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={statusFilter === "unset" ? "chip active" : "chip"}
                    aria-pressed={statusFilter === "unset"}
                    data-testid="filter-status-unset"
                    onClick={() => setStatusFilter("unset")}
                  >
                    Untracked
                  </button>
                  <button
                    type="button"
                    className={interestFilter === "" ? "chip active" : "chip"}
                    aria-pressed={interestFilter === ""}
                    data-testid="filter-interest-all"
                    onClick={() => setInterestFilter("")}
                  >
                    All Standing Interest
                  </button>
                  {STANDING_INTERESTS.map((interest) => (
                    <button
                      key={interest}
                      type="button"
                      className={`${interestFilter === interest ? "chip active" : "chip"} interest-${interest}`}
                      aria-pressed={interestFilter === interest}
                      data-testid={`filter-interest-${interest}`}
                      onClick={() => setInterestFilter(interest)}
                    >
                      {formatDomainLabel(interest)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={interestFilter === "unset" ? "chip active" : "chip"}
                    aria-pressed={interestFilter === "unset"}
                    data-testid="filter-interest-unset"
                    onClick={() => setInterestFilter("unset")}
                  >
                    Unset
                  </button>
                  <button
                    type="button"
                    className={tagFilter === "" ? "chip active" : "chip"}
                    aria-pressed={tagFilter === ""}
                    data-testid="filter-tag-all"
                    onClick={() => setTagFilter("")}
                  >
                    All tags
                  </button>
                  {customTagChoices.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={tagFilter === tag ? "chip active" : "chip"}
                      aria-pressed={tagFilter === tag}
                      data-testid={`filter-tag-${tag}`}
                      onClick={() => setTagFilter(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                {selectedGame ? (
                  <div className="game-detail" data-testid="game-detail">
                    <button
                      type="button"
                      className="btn"
                      data-testid="game-detail-back"
                      onClick={() => closeGame()}
                    >
                      Back to Games
                    </button>
                    <h2 data-testid="game-detail-name">{selectedGame.name}</h2>
                    <GameBadges game={selectedGame} detail />
                    <p data-testid="game-detail-status">
                      Group Status:{" "}
                      {selectedGame.groupStatus
                        ? formatDomainLabel(selectedGame.groupStatus)
                        : "Unset"}
                    </p>
                    <div className="filter-row">
                      {GROUP_STATUSES.map((status) => (
                        <button
                          key={status}
                          type="button"
                          className={`chip status-${status}${selectedGame.groupStatus === status ? " active" : ""}`}
                          aria-pressed={selectedGame.groupStatus === status}
                          data-testid={`group-status-${status}`}
                          onClick={() => void handleGroupStatus(status)}
                        >
                          {formatDomainLabel(status)}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="chip"
                        data-testid="group-status-unset"
                        onClick={() => void handleGroupStatus(null)}
                      >
                        Clear status
                      </button>
                    </div>
                    <p data-testid="game-detail-interest">
                      Standing Interest:{" "}
                      {selectedGame.standingInterest
                        ? formatDomainLabel(selectedGame.standingInterest)
                        : "Unset"}
                    </p>
                    <div className="filter-row">
                      {STANDING_INTERESTS.map((interest) => (
                        <button
                          key={interest}
                          type="button"
                          className={`chip interest-${interest}${selectedGame.standingInterest === interest ? " active" : ""}`}
                          aria-pressed={selectedGame.standingInterest === interest}
                          data-testid={`standing-interest-${interest}`}
                          onClick={() => void handleStandingInterest(interest)}
                        >
                          {formatDomainLabel(interest)}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="chip"
                        data-testid="standing-interest-unset"
                        onClick={() => void handleStandingInterest(null)}
                      >
                        Clear Standing Interest
                      </button>
                    </div>
                    <div className="settings-row">
                      <input
                        data-testid="custom-tag-input"
                        value={customTagDraft}
                        placeholder="Custom Tag"
                        onChange={(event) => setCustomTagDraft(event.target.value)}
                      />
                      <button
                        type="button"
                        className="btn"
                        data-testid="custom-tag-add"
                        onClick={() => void handleAddCustomTag()}
                      >
                        Add Custom Tag
                      </button>
                    </div>
                    <div className="filter-row" data-testid="game-detail-tags">
                      {(selectedGame.customTags ?? []).map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className="chip"
                          data-testid={`custom-tag-${tag}`}
                          onClick={() => void handleRemoveCustomTag(tag)}
                        >
                          {tag} ×
                        </button>
                      ))}
                    </div>
                    <p data-testid="game-detail-cap">
                      {selectedGame.cap.value
                        ? `Up to ${selectedGame.cap.value} ${selectedGame.cap.kind ?? "players"} · ${selectedGame.cap.source}`
                        : "Player cap unknown"}
                    </p>
                    <div className="correction-form" data-testid="correction-form">
                      <label>
                        Online max
                        <input
                          data-testid="correction-online-max"
                          inputMode="numeric"
                          value={correctionOnlineMax}
                          onChange={(event) => setCorrectionOnlineMax(event.target.value)}
                        />
                      </label>
                      <label>
                        Online co-op max
                        <input
                          data-testid="correction-online-coop-max"
                          inputMode="numeric"
                          value={correctionCoopMax}
                          onChange={(event) => setCorrectionCoopMax(event.target.value)}
                        />
                      </label>
                      <label>
                        LAN max
                        <input
                          data-testid="correction-lan-max"
                          inputMode="numeric"
                          value={correctionLanMax}
                          onChange={(event) => setCorrectionLanMax(event.target.value)}
                        />
                      </label>
                      <label>
                        Local max
                        <input
                          data-testid="correction-local-max"
                          inputMode="numeric"
                          value={correctionLocalMax}
                          onChange={(event) => setCorrectionLocalMax(event.target.value)}
                        />
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          data-testid="correction-free-to-play"
                          checked={correctionFreeToPlay}
                          onChange={(event) => setCorrectionFreeToPlay(event.target.checked)}
                        />
                        Free to Play
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          data-testid="correction-friends-pass"
                          checked={correctionFriendsPass}
                          onChange={(event) => setCorrectionFriendsPass(event.target.checked)}
                        />
                        Friend&apos;s Pass
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          data-testid="correction-multiplayer-via-mod"
                          checked={correctionViaMod}
                          onChange={(event) => setCorrectionViaMod(event.target.checked)}
                        />
                        Multiplayer via mod
                      </label>
                      <label>
                        Mod note
                        <input
                          data-testid="correction-mod-note"
                          value={correctionModNote}
                          onChange={(event) => setCorrectionModNote(event.target.value)}
                        />
                      </label>
                      {selectedGame.correction ? (
                        <p data-testid="correction-audit">
                          Last edited by {selectedGame.correction.updatedByDisplayName} at{" "}
                          {selectedGame.correction.updatedAt}
                        </p>
                      ) : null}
                      <div className="settings-row">
                        <button
                          type="button"
                          className="btn"
                          data-testid="save-correction"
                          onClick={() => void handleSaveCorrection()}
                        >
                          Save Metadata Correction
                        </button>
                        <button
                          type="button"
                          className="btn"
                          data-testid="reset-correction"
                          onClick={() => void handleResetCorrection()}
                        >
                          Reset Metadata Correction
                        </button>
                      </div>
                    </div>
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
                            <span className="game-title">
                              {game.name}
                              {game.groupStatus ? ` · ${formatDomainLabel(game.groupStatus)}` : ""}
                              <GameBadges game={game} />
                            </span>
                            <span className="game-meta">
                              {formatDomainLabel(game.releaseStage)}
                              {game.standingInterest ? (
                                <>
                                  {" · "}
                                  <span
                                    className={`interest-label interest-${game.standingInterest}`}
                                  >
                                    {formatDomainLabel(game.standingInterest)}
                                  </span>
                                </>
                              ) : null}
                              {(game.customTags ?? []).length > 0
                                ? ` · ${(game.customTags ?? []).join(", ")}`
                                : ""}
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
        ) : view === "discover" ? (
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
                                        setError(errorDetail(result.error, "Could not Track Game"));
                                        return;
                                      }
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
        ) : view === "upcoming" ? (
          <section className="card wide" data-testid="view-upcoming">
            <h1>Upcoming & Early Access</h1>
            {!activeGroup ? (
              <p>Create or join a Group to track upcoming Games.</p>
            ) : upcomingGames.length === 0 ? (
              <p className="lede" data-testid="upcoming-empty">
                No Watching or tracked Upcoming or Early Access Games in this Group yet.
              </p>
            ) : (
              <ul className="games-list" data-testid="upcoming-list">
                {upcomingGames.map((game) => (
                  <li key={game.id}>
                    <button
                      type="button"
                      className="game-row"
                      data-testid={`upcoming-row-${game.id}`}
                      onClick={() => void openGame(game.id)}
                    >
                      {game.coverUrl ? (
                        <img className="game-cover" src={game.coverUrl} alt="" />
                      ) : (
                        <span className="game-cover placeholder" />
                      )}
                      <span className="game-row-body">
                        <span className="game-title">
                          {game.name}
                          {game.groupStatus ? ` · ${formatDomainLabel(game.groupStatus)}` : ""}
                        </span>
                        <span className="game-meta">{formatDomainLabel(game.releaseStage)}</span>
                        <span className="game-meta" data-testid={`upcoming-date-${game.id}`}>
                          {game.releaseDate
                            ? `Expected ${game.releaseDate}`
                            : "Release date unknown"}
                        </span>
                        {game.recentTransition ? (
                          <span
                            className="stage-transition"
                            data-testid={`upcoming-transition-${game.id}`}
                          >
                            {formatDomainLabel(game.recentTransition.fromStage)} →{" "}
                            {formatDomainLabel(game.recentTransition.toStage)}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : view === "needs-info" ? (
          <section className="card wide" data-testid="view-needs-info">
            <h1>Needs Info</h1>
            {!activeGroup ? (
              <p>Create or join a Group to backfill missing player counts.</p>
            ) : needsInfoGames.length === 0 ? (
              <p className="lede" data-testid="needs-info-empty">
                No Games in this Group are missing player-count data.
              </p>
            ) : (
              <ul className="games-list" data-testid="needs-info-list">
                {needsInfoGames.map((game) => (
                  <li
                    key={game.id}
                    className="needs-info-row"
                    data-testid={`needs-info-row-${game.id}`}
                  >
                    <strong>{game.name}</strong>
                    <div className="settings-row">
                      <input
                        data-testid={`needs-info-online-max-${game.id}`}
                        inputMode="numeric"
                        placeholder="Online max"
                        value={needsOnlineMax[game.id] ?? ""}
                        onChange={(event) =>
                          setNeedsOnlineMax((prev) => ({ ...prev, [game.id]: event.target.value }))
                        }
                      />
                      <input
                        data-testid={`needs-info-coop-max-${game.id}`}
                        inputMode="numeric"
                        placeholder="Co-op max"
                        value={needsCoopMax[game.id] ?? ""}
                        onChange={(event) =>
                          setNeedsCoopMax((prev) => ({ ...prev, [game.id]: event.target.value }))
                        }
                      />
                      <label>
                        <input
                          type="checkbox"
                          data-testid={`needs-info-free-to-play-${game.id}`}
                          checked={needsFreeToPlay[game.id] ?? game.freeToPlay}
                          onChange={(event) =>
                            setNeedsFreeToPlay((prev) => ({
                              ...prev,
                              [game.id]: event.target.checked,
                            }))
                          }
                        />
                        Free to Play
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          data-testid={`needs-info-friends-pass-${game.id}`}
                          checked={needsFriendsPass[game.id] ?? game.singleCopyFriendsPass}
                          onChange={(event) =>
                            setNeedsFriendsPass((prev) => ({
                              ...prev,
                              [game.id]: event.target.checked,
                            }))
                          }
                        />
                        Friend&apos;s Pass
                      </label>
                      <button
                        type="button"
                        className="btn"
                        data-testid={`needs-info-save-${game.id}`}
                        onClick={() =>
                          void saveCorrection(game.id, {
                            onlineMax: parseCap(needsOnlineMax[game.id] ?? ""),
                            onlineCoopMax: parseCap(needsCoopMax[game.id] ?? ""),
                            freeToPlay:
                              (needsFreeToPlay[game.id] ?? game.freeToPlay) ? true : undefined,
                            singleCopyFriendsPass:
                              (needsFriendsPass[game.id] ?? game.singleCopyFriendsPass)
                                ? true
                                : undefined,
                          })
                        }
                      >
                        Save Metadata Correction
                      </button>
                      <button
                        type="button"
                        className="btn"
                        data-testid={`needs-info-single-player-${game.id}`}
                        onClick={() => void saveCorrection(game.id, { singlePlayerOnly: true })}
                      >
                        Mark single-player
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <section className="card wide" data-testid="view-session-finder">
            <h1>Session Finder</h1>
            {!activeGroup ? (
              <p>Create or join a Group to pick tonight&apos;s Game.</p>
            ) : (
              <>
                <div className="session-roster" data-testid="session-roster">
                  {(groupDetail?.members ?? []).map((member) => {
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
                          <span className="owner-row" data-testid={`session-coverage-${game.id}`}>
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
                          <span className="game-meta" data-testid={`session-consensus-${game.id}`}>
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
      </main>
    </div>
  );
}
