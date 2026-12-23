import { client } from "../api/client";
import type {
  AddGroupGameTagResponses,
  AddManualOwnershipResponses,
  CreateGroupResponses,
  DevConnectSteamResponses,
  DevLoginResponses,
  DevUserBody,
  DiscoverHitBody,
  ErrorModel,
  GetGroupGameResponses,
  GetGroupInviteResponses,
  GetGroupResponses,
  GetHealthResponses,
  GetMeResponses,
  GetPlatformStatusResponses,
  GroupDetailBody,
  GroupGameDetailBody,
  GroupGameListItem,
  GroupListItem,
  GroupSessionBody,
  InviteBody,
  InvitePreviewBody,
  JoinInviteResponses,
  ListDevUsersResponses,
  ListGroupDiscoverResponses,
  ListGroupGamesResponses,
  ListGroupPlayLogsResponses,
  ListGroupUpcomingResponses,
  ListGroupsResponses,
  ListLoginProvidersResponses,
  ListSessionFinderResponses,
  PlayLogBody,
  ListUserOwnershipResponses,
  MetadataCorrectionBody,
  PlatformAccountBody,
  PreviewInviteResponses,
  RefreshGameMetadataResponses,
  ResetMetadataCorrectionResponses,
  RotateGroupInviteResponses,
  SessionFinderItem,
  SourceBreakdownBody,
  SyncSteamResponses,
  TrackDiscoverGameResponses,
  UpdateGroupGameStatusResponses,
  UpdateGroupResponses,
  UpdateStandingInterestResponses,
  UpsertCorrectionInputBodyWritable,
  UpsertMetadataCorrectionResponses,
  UserBody,
  UserGameOwnershipItem,
} from "../api/gen/types.gen";

export const ada: UserBody = {
  id: 1,
  email: "ada@localhost",
  displayName: "Ada",
  providers: ["dev"],
};
export const blake: UserBody = {
  id: 2,
  email: "blake@localhost",
  displayName: "Blake",
  providers: ["dev"],
};
export const casey: UserBody = {
  id: 3,
  email: "casey@localhost",
  displayName: "Casey",
  providers: ["dev"],
};
export const drew: UserBody = {
  id: 4,
  email: "drew@localhost",
  displayName: "Drew",
  providers: ["dev"],
};

export const personas: DevUserBody[] = [
  { subject: "ada", email: "ada@localhost", displayName: "Ada" },
  { subject: "blake", email: "blake@localhost", displayName: "Blake" },
  { subject: "casey", email: "casey@localhost", displayName: "Casey" },
  { subject: "drew", email: "drew@localhost", displayName: "Drew" },
];

export type TestMember = { id: number; email: string; displayName: string; role: string };
export type TestGroup = {
  id: number;
  name: string;
  membersCanInvite: boolean;
  inviteToken: string;
  members: TestMember[];
};
export type TestSteamAccount = {
  externalId: string;
  displayName: string;
  lastSyncedAt?: string;
  lastSyncStatus: string;
  privacyWarning: boolean;
  nextSyncAt?: string;
};
export type TestKnownGame = {
  gameId: number;
  steamAppId?: number;
  name: string;
};
export type TestCorrectionSeed = {
  onlineMax?: number;
  onlineCoopMax?: number;
  lanMax?: number;
  localMax?: number;
  freeToPlay?: boolean;
  singleCopyFriendsPass?: boolean;
  multiplayerViaMod?: boolean;
  modNote?: string;
  singlePlayerOnly?: boolean;
  updatedByUserId?: number;
  updatedByDisplayName?: string;
  updatedAt?: string;
};
export type TestGameOverride = Partial<GroupGameListItem>;

export type TestApiSeedOptions = {
  signedIn?: typeof ada | typeof blake | typeof casey | typeof drew | null;
  devUsers?: boolean;
  google?: boolean;
  discord?: boolean;
  steamConfigured?: boolean;
  initialSteam?: Record<number, TestSteamAccount>;
  initialSteamOwnership?: Record<number, number[]>;
  initialManualOwnership?: Record<number, number[]>;
  extraKnownGames?: TestKnownGame[];
  onSyncGames?: number[];
  groups?: TestGroup[];
  now?: () => number;
  initialCorrections?: Record<number, TestCorrectionSeed>;
  initialGameOverrides?: Record<number, TestGameOverride>;
  initialGroupStatus?: Record<number, Record<number, string>>;
  initialStandingInterest?: Record<number, Record<number, string>>;
  initialCustomTags?: Record<number, Record<number, string[]>>;
  initialSessions?: Record<number, GroupSessionBody>;
  initialPlayLogs?: Record<number, PlayLogBody[]>;
};

export type TestApiRequest = { method: string; path: string; search: string };

export type InstalledTestApiAdapter = {
  requests: TestApiRequest[];
  sessions: Record<number, GroupSessionBody>;
  playLogs: Record<number, PlayLogBody[]>;
  groups: TestGroup[];
  hold: (match: (request: TestApiRequest) => boolean) => () => void;
  restore: () => void;
};

type StoredCorrection = MetadataCorrectionBody;

function jsonResponse<T>(status: number, body: T): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number, title: string, detail?: string): Response {
  const body: ErrorModel = detail ? { title, status, detail } : { title, status };
  return jsonResponse(status, body);
}

function emptyResponse(status: 204): Response {
  return new Response(null, { status });
}

function parseBody<T>(raw: string): T {
  return JSON.parse(raw || "{}") as T;
}

function cloneGroups(groups: TestGroup[]): TestGroup[] {
  return groups.map((group) => ({
    ...group,
    members: group.members.map((member) => ({ ...member })),
  }));
}

function defaultGroups(): TestGroup[] {
  return [
    {
      id: 1,
      name: "Dev Group",
      membersCanInvite: false,
      inviteToken: "dev-invite",
      members: [
        { id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" },
        { id: 2, email: "blake@localhost", displayName: "Blake", role: "member" },
        { id: 3, email: "casey@localhost", displayName: "Casey", role: "member" },
      ],
    },
  ];
}

function catalogGames(): GroupGameListItem[] {
  const owners = [
    { userId: 1, displayName: "Ada" },
    { userId: 2, displayName: "Blake" },
  ];
  return [
    {
      id: 1,
      name: "HELLDIVERS 2",
      steamAppId: 553850,
      coverUrl: "https://cdn.example/helldivers.jpg",
      releaseStage: "released",
      releaseDate: "2024-02-08",
      tags: ["TPS"],
      owners,
      ownerCount: 2,
      singlePlayerOnly: false,
      freeToPlay: false,
      singleCopyFriendsPass: false,
      multiplayerViaMod: false,
      cap: { value: 4, source: "PCGamingWiki", kind: "co-op" },
      modes: ["coop"],
      enrichmentStatus: "ok",
      ownedByMe: true,
      manualOwnedByMe: false,
      customTags: [],
    },
    {
      id: 4,
      name: "Stellaris",
      coverUrl: "",
      releaseStage: "released",
      tags: ["Grand Strategy"],
      owners: [{ userId: 1, displayName: "Ada" }],
      ownerCount: 1,
      singlePlayerOnly: false,
      freeToPlay: false,
      singleCopyFriendsPass: false,
      multiplayerViaMod: false,
      cap: {},
      modes: ["multiplayer", "pvp"],
      enrichmentStatus: "ok",
      ownedByMe: true,
      manualOwnedByMe: false,
      customTags: [],
    },
    {
      id: 8,
      name: "Subnautica",
      coverUrl: "",
      releaseStage: "released",
      tags: ["Survival"],
      owners: [{ userId: 1, displayName: "Ada" }],
      ownerCount: 1,
      singlePlayerOnly: true,
      freeToPlay: false,
      singleCopyFriendsPass: false,
      multiplayerViaMod: false,
      cap: {},
      modes: ["singleplayer"],
      enrichmentStatus: "ok",
      ownedByMe: true,
      manualOwnedByMe: false,
      customTags: [],
    },
    {
      id: 9,
      name: "Starminer",
      coverUrl: "",
      releaseStage: "early_access",
      releaseDate: "2027-06-01",
      tags: ["Adventure"],
      owners: [{ userId: 2, displayName: "Blake" }],
      ownerCount: 1,
      singlePlayerOnly: false,
      freeToPlay: false,
      singleCopyFriendsPass: false,
      multiplayerViaMod: false,
      cap: { value: 4, source: "PCGamingWiki", kind: "co-op" },
      modes: ["coop"],
      enrichmentStatus: "ok",
      ownedByMe: false,
      manualOwnedByMe: false,
      customTags: [],
      recentTransition: {
        fromStage: "upcoming",
        toStage: "early_access",
        changedAt: "2026-12-01T00:00:00Z",
      },
    },
  ];
}

function gamesListTags(tagsCSV: string | null, alias: string | null): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const part of (tagsCSV ?? "").split(",")) {
    const value = part.trim().toLowerCase();
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    tags.push(value);
  }
  const one = (alias ?? "").trim().toLowerCase();
  if (one && !seen.has(one)) {
    tags.push(one);
  }
  return tags;
}

function gamesModeOK(game: GroupGameListItem, mode: string): boolean {
  const modes = game.modes ?? [];
  const hasMode = (...wants: string[]) =>
    modes.some((item) => wants.some((want) => item.trim().toLowerCase() === want));
  if (mode === "coop") {
    return !game.singlePlayerOnly && (Boolean(game.multiplayerViaMod) || hasMode("coop", "co-op"));
  }
  return !game.singlePlayerOnly && hasMode("pvp", "competitive");
}

function gameHasListTag(game: GroupGameListItem, want: string): boolean {
  return (
    (game.customTags ?? []).some((tag) => tag.toLowerCase() === want) ||
    (game.tags ?? []).some((tag) => tag.toLowerCase() === want)
  );
}

function amongUsListItem(status?: string): GroupGameListItem {
  return {
    id: 20,
    name: "Among Us",
    coverUrl: "",
    releaseStage: "released",
    tags: ["Party"],
    owners: [],
    ownerCount: 0,
    singlePlayerOnly: false,
    freeToPlay: false,
    singleCopyFriendsPass: false,
    multiplayerViaMod: false,
    cap: { value: 15, source: "PCGamingWiki", kind: "online" },
    modes: ["multiplayer"],
    enrichmentStatus: "ok",
    ownedByMe: false,
    manualOwnedByMe: false,
    customTags: [],
    groupStatus: status,
  };
}

function valheimListItem(status?: string): GroupGameListItem {
  return {
    id: 21,
    name: "Valheim",
    coverUrl: "",
    releaseStage: "early_access",
    tags: ["Survival"],
    owners: [],
    ownerCount: 0,
    singlePlayerOnly: false,
    freeToPlay: false,
    singleCopyFriendsPass: false,
    multiplayerViaMod: false,
    cap: {},
    modes: ["coop"],
    enrichmentStatus: "ok",
    ownedByMe: false,
    manualOwnedByMe: false,
    customTags: [],
    groupStatus: status,
  };
}

function defaultSources(releaseStage: string): SourceBreakdownBody[] {
  return [
    {
      source: "PCGamingWiki",
      record: {
        onlineCoopMax: 4,
        modes: ["coop"],
        tags: ["TPS"],
        releaseStage,
        freeToPlay: false,
      },
    },
    { source: "IGDB", record: { onlineCoopMax: 0, releaseStage: "released" } },
    { source: "Steam Store", record: { releaseStage: "released" } },
  ];
}

function anyCapGreaterThanOne(
  correction: StoredCorrection | undefined,
  game: GroupGameListItem,
): boolean {
  const caps = [
    correction?.onlineCoopMax,
    correction?.onlineMax,
    correction?.lanMax,
    correction?.localMax,
    game.cap.value,
  ];
  return caps.some((value) => typeof value === "number" && value > 1);
}

export function installTestApiAdapter(options?: TestApiSeedOptions): InstalledTestApiAdapter {
  const previousFetch = client.getConfig().fetch;
  const requests: TestApiRequest[] = [];
  let holdMatch: ((request: TestApiRequest) => boolean) | undefined;
  let holdGate: Promise<void> | undefined;
  const now = options?.now ?? Date.now;
  let user = options?.signedIn ?? null;
  const devUsers = options?.devUsers ?? true;
  const google = options?.google ?? true;
  const discord = options?.discord ?? true;
  const steamConfigured = options?.steamConfigured ?? true;
  const knownGames: TestKnownGame[] = [
    { gameId: 1, steamAppId: 553850, name: "HELLDIVERS 2" },
    { gameId: 2, steamAppId: 548430, name: "Deep Rock Galactic" },
    { gameId: 3, steamAppId: 427520, name: "Factorio" },
    ...(options?.extraKnownGames ?? []),
  ];
  const steamAccounts: Record<number, TestSteamAccount | undefined> = {
    ...(options?.initialSteam ?? {}),
  };
  const steamOwned: Record<number, Set<number>> = {};
  for (const [uid, ids] of Object.entries(options?.initialSteamOwnership ?? {})) {
    steamOwned[Number(uid)] = new Set(ids);
  }
  const manualOwned: Record<number, Set<number>> = {};
  for (const [uid, ids] of Object.entries(options?.initialManualOwnership ?? {})) {
    manualOwned[Number(uid)] = new Set(ids);
  }
  const groupStatus = new Map<string, string>();
  const standingInterest = new Map<string, string>();
  const customTags = new Map<string, string[]>();
  const standingInterestKey = (userId: number, groupId: number, gameId: number) =>
    `${userId}:${groupId}:${gameId}`;
  const seedCuration = (
    target: Map<string, string>,
    seed?: Record<number, Record<number, string>>,
  ) => {
    for (const [groupId, byGame] of Object.entries(seed ?? {})) {
      for (const [gameId, value] of Object.entries(byGame)) {
        target.set(`${groupId}:${gameId}`, value);
      }
    }
  };
  seedCuration(groupStatus, options?.initialGroupStatus);
  for (const [groupId, byGame] of Object.entries(options?.initialStandingInterest ?? {})) {
    for (const [gameId, value] of Object.entries(byGame)) {
      for (const persona of [ada, blake, casey, drew]) {
        standingInterest.set(
          standingInterestKey(persona.id, Number(groupId), Number(gameId)),
          value,
        );
      }
    }
  }
  for (const [groupId, byGame] of Object.entries(options?.initialCustomTags ?? {})) {
    for (const [gameId, tags] of Object.entries(byGame)) {
      customTags.set(`${groupId}:${gameId}`, [...tags]);
    }
  }
  const corrections: Record<number, StoredCorrection> = {};
  const seedUser = options?.signedIn ?? ada;
  for (const [gameId, seed] of Object.entries(options?.initialCorrections ?? {})) {
    corrections[Number(gameId)] = {
      ...seed,
      updatedByUserId: seed.updatedByUserId ?? seedUser.id,
      updatedByDisplayName: seed.updatedByDisplayName ?? seedUser.displayName,
      updatedAt: seed.updatedAt ?? new Date(now()).toISOString(),
    };
  }
  let nextGroupId = 10;
  const groups = cloneGroups(options?.groups ?? defaultGroups());
  const gameOverrides = options?.initialGameOverrides ?? {};
  const sessions: Record<number, GroupSessionBody> = {
    ...(options?.initialSessions ?? {}),
  };
  const playLogs: Record<number, PlayLogBody[]> = {
    ...(options?.initialPlayLogs ?? {}),
  };
  let nextSessionId = 1;
  let nextPlayLogId = 1;

  function inactiveSession(): GroupSessionBody {
    return { active: false, roster: [], signals: [] };
  }

  function sessionFor(groupId: number): GroupSessionBody {
    return sessions[groupId] ?? inactiveSession();
  }

  function gameName(gameId: number): string {
    return catalogGames().find((game) => game.id === gameId)?.name ?? `Game ${gameId}`;
  }

  const curationKey = (groupId: number, gameId: number) => `${groupId}:${gameId}`;

  function membership(group: TestGroup, userId: number) {
    return group.members.find((member) => member.id === userId);
  }

  function listFor(userId: number): GroupListItem[] {
    return groups
      .map((group) => {
        const member = membership(group, userId);
        if (!member) {
          return null;
        }
        const item: GroupListItem = {
          id: group.id,
          name: group.name,
          role: member.role,
          membersCanInvite: group.membersCanInvite,
        };
        return item;
      })
      .filter((group) => group !== null);
  }

  function findGroup(id: number) {
    return groups.find((group) => group.id === id);
  }

  function firstGroupSharingGame(userId: number): number {
    const ids = groups
      .filter((group) => membership(group, userId))
      .map((group) => group.id)
      .sort((left, right) => left - right);
    return ids[0] ?? 1;
  }

  function findByToken(token: string) {
    return groups.find((group) => group.inviteToken === token);
  }

  function groupDetail(group: TestGroup, role: string): GroupDetailBody {
    return {
      id: group.id,
      name: group.name,
      role,
      membersCanInvite: group.membersCanInvite,
      members: group.members,
    };
  }

  function listedGames(groupId: number, currentUser: UserBody): GroupGameListItem[] {
    const games = catalogGames().map((game) => {
      const override = gameOverrides[game.id];
      const base: GroupGameListItem = override
        ? { ...game, ...override, id: game.id }
        : { ...game };
      const correction = corrections[game.id];
      const capValue =
        correction?.onlineCoopMax ??
        correction?.onlineMax ??
        correction?.lanMax ??
        correction?.localMax;
      const multiplayerViaMod = correction?.multiplayerViaMod ?? base.multiplayerViaMod;
      const promoted = Boolean(multiplayerViaMod) && anyCapGreaterThanOne(correction, base);
      const item: GroupGameListItem = {
        ...base,
        groupStatus: groupStatus.get(curationKey(groupId, game.id)),
        standingInterest: standingInterest.get(
          standingInterestKey(currentUser.id, groupId, game.id),
        ),
        customTags: customTags.get(curationKey(groupId, game.id)) ?? [],
        freeToPlay: correction?.freeToPlay ?? base.freeToPlay,
        singleCopyFriendsPass: correction?.singleCopyFriendsPass ?? base.singleCopyFriendsPass,
        multiplayerViaMod,
        modNote: correction?.modNote ?? base.modNote,
        singlePlayerOnly: promoted
          ? false
          : (correction?.singlePlayerOnly ?? base.singlePlayerOnly),
        cap:
          capValue != null
            ? {
                value: capValue,
                source: "Metadata Correction",
                kind: correction?.onlineCoopMax ? "co-op" : "multiplayer",
              }
            : base.cap,
        manualOwnedByMe: (manualOwned[currentUser.id] ?? new Set()).has(game.id),
      };
      return item;
    });
    const valheimStatus = groupStatus.get(curationKey(groupId, 21));
    if (valheimStatus) {
      games.push(valheimListItem(valheimStatus));
    }
    return games;
  }

  function detailFromList(
    listed: GroupGameListItem,
    currentUser: UserBody,
    sources: SourceBreakdownBody[],
  ): GroupGameDetailBody {
    const correction = corrections[listed.id];
    const detail: GroupGameDetailBody = {
      ...listed,
      manualOwnedByMe: (manualOwned[currentUser.id] ?? new Set()).has(listed.id),
      attribution: { cap: listed.cap.source ?? "PCGamingWiki" },
      sources,
      customTags: listed.customTags ?? [],
      description:
        listed.id === 1
          ? "The Galaxy is at war. Dive, fight, and extract with up to four friends."
          : undefined,
      developer: listed.id === 1 ? "Arrowhead Game Studios" : undefined,
      publisher: listed.id === 1 ? "Sony Interactive Entertainment" : undefined,
    };
    if (correction) {
      detail.correction = correction;
    }
    return detail;
  }

  function gameDetail(groupId: number, gameId: number, currentUser: UserBody): GroupGameDetailBody {
    const listed = listedGames(groupId, currentUser).find((game) => game.id === gameId);
    const fallback: GroupGameListItem = {
      id: gameId,
      name: "HELLDIVERS 2",
      coverUrl: "",
      releaseStage: "released",
      tags: ["TPS"],
      owners: [{ userId: 1, displayName: "Ada" }],
      ownerCount: 1,
      singlePlayerOnly: false,
      freeToPlay: false,
      singleCopyFriendsPass: false,
      multiplayerViaMod: false,
      cap: { value: 4, source: "PCGamingWiki", kind: "co-op" },
      modes: ["coop"],
      enrichmentStatus: "ok",
      ownedByMe: true,
      manualOwnedByMe: false,
      customTags: customTags.get(curationKey(groupId, gameId)) ?? [],
      groupStatus: groupStatus.get(curationKey(groupId, gameId)),
      standingInterest: standingInterest.get(standingInterestKey(currentUser.id, groupId, gameId)),
    };
    const game = listed ?? fallback;
    return detailFromList(game, currentUser, defaultSources(game.releaseStage));
  }

  function mergeCorrection(
    gameId: number,
    body: UpsertCorrectionInputBodyWritable,
    currentUser: UserBody,
  ) {
    const existing = corrections[gameId];
    const next: StoredCorrection = {
      updatedByUserId: currentUser.id,
      updatedByDisplayName: currentUser.displayName,
      updatedAt: new Date(now()).toISOString(),
    };
    const assign = <K extends keyof UpsertCorrectionInputBodyWritable>(key: K) => {
      if (body[key] !== undefined) {
        (next[key] as UpsertCorrectionInputBodyWritable[K]) = body[key];
      } else if (existing && existing[key as keyof StoredCorrection] !== undefined) {
        (next[key] as StoredCorrection[keyof StoredCorrection]) =
          existing[key as keyof StoredCorrection];
      }
    };
    assign("onlineMax");
    assign("onlineCoopMax");
    assign("lanMax");
    assign("localMax");
    assign("freeToPlay");
    assign("singleCopyFriendsPass");
    assign("multiplayerViaMod");
    assign("modNote");
    assign("singlePlayerOnly");
    corrections[gameId] = next;
  }

  function platformAccount(userId: number): PlatformAccountBody | null {
    const acct = steamAccounts[userId];
    if (!acct) {
      return null;
    }
    return {
      provider: "steam",
      ...acct,
      syncedGameCount: steamOwned[userId]?.size ?? 0,
    };
  }

  const handler = (async (input, init) => {
    const request =
      input instanceof Request
        ? input
        : new Request(input instanceof URL ? input : String(input), init);
    const url = new URL(request.url, "http://localhost");
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const raw = await request.clone().text();
    const recorded = { method, path, search: url.search };
    requests.push(recorded);
    if (holdMatch?.(recorded) && holdGate) {
      await holdGate;
    }

    // 1. Auth & dev personas
    if (path === "/api/health") {
      const body: GetHealthResponses[200] = { status: "ok", db: "ok" };
      return jsonResponse(200, body);
    }
    if (path === "/api/me") {
      if (!user) {
        return errorResponse(401, "Unauthorized");
      }
      const body: GetMeResponses[200] = user;
      return jsonResponse(200, body);
    }
    if (path === "/api/auth/providers") {
      const configured: string[] = [];
      if (discord) {
        configured.push("discord");
      }
      if (google) {
        configured.push("google");
      }
      const body: ListLoginProvidersResponses[200] = { providers: configured };
      return jsonResponse(200, body);
    }
    if (path === "/api/dev/users") {
      if (!devUsers) {
        return errorResponse(404, "Not Found");
      }
      const body: ListDevUsersResponses[200] = personas;
      return jsonResponse(200, body);
    }
    if (path === "/api/dev/login" && method === "POST") {
      const body = parseBody<{ subject?: string }>(raw);
      user =
        body.subject === "blake"
          ? blake
          : body.subject === "casey"
            ? casey
            : body.subject === "drew"
              ? drew
              : ada;
      const payload: DevLoginResponses[200] = user;
      return jsonResponse(200, payload);
    }
    if (path === "/api/auth/logout" && method === "POST") {
      user = null;
      return emptyResponse(204);
    }
    if (!user) {
      return errorResponse(401, "Unauthorized", "unauthenticated");
    }
    const currentUser = user;

    // 2. Groups, Members & Invite Links
    if (path === "/api/groups" && method === "GET") {
      const body: ListGroupsResponses[200] = listFor(currentUser.id);
      return jsonResponse(200, body);
    }
    if (path === "/api/groups" && method === "POST") {
      const parsed = parseBody<{ name?: string }>(raw);
      const created: TestGroup = {
        id: nextGroupId,
        name: parsed.name ?? "Untitled",
        membersCanInvite: false,
        inviteToken: `token-${nextGroupId}`,
        members: [
          {
            id: currentUser.id,
            email: currentUser.email,
            displayName: currentUser.displayName,
            role: "owner",
          },
        ],
      };
      nextGroupId += 1;
      groups.push(created);
      const body: CreateGroupResponses[201] = {
        id: created.id,
        name: created.name,
        role: "owner",
        membersCanInvite: false,
      };
      return jsonResponse(201, body);
    }

    const groupMatch = path.match(/^\/api\/groups\/(\d+)$/);
    if (groupMatch) {
      const group = findGroup(Number(groupMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member) {
        return errorResponse(404, "Not Found", "group not found");
      }
      if (method === "GET") {
        const body: GetGroupResponses[200] = groupDetail(group, member.role);
        return jsonResponse(200, body);
      }
      if (method === "PATCH") {
        if (member.role !== "owner") {
          return errorResponse(403, "Forbidden", "owner required");
        }
        const parsed = parseBody<{ name?: string; membersCanInvite?: boolean }>(raw);
        if (parsed.name) {
          group.name = parsed.name;
        }
        if (typeof parsed.membersCanInvite === "boolean") {
          group.membersCanInvite = parsed.membersCanInvite;
        }
        const body: UpdateGroupResponses[200] = groupDetail(group, member.role);
        return jsonResponse(200, body);
      }
      if (method === "DELETE") {
        if (member.role !== "owner") {
          return errorResponse(403, "Forbidden", "owner required");
        }
        const index = groups.findIndex((item) => item.id === group.id);
        groups.splice(index, 1);
        return emptyResponse(204);
      }
    }

    const inviteMatch = path.match(/^\/api\/groups\/(\d+)\/invite$/);
    if (inviteMatch && method === "GET") {
      const group = findGroup(Number(inviteMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member) {
        return errorResponse(404, "Not Found", "group not found");
      }
      if (member.role !== "owner" && !group.membersCanInvite) {
        return errorResponse(403, "Forbidden", "invite link is limited to Owners");
      }
      const body: GetGroupInviteResponses[200] = {
        token: group.inviteToken,
        url: `/invite/${group.inviteToken}`,
      };
      return jsonResponse(200, body);
    }

    const rotateMatch = path.match(/^\/api\/groups\/(\d+)\/invite\/rotate$/);
    if (rotateMatch && method === "POST") {
      const group = findGroup(Number(rotateMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member || member.role !== "owner") {
        return errorResponse(403, "Forbidden", "owner required");
      }
      group.inviteToken = `${group.inviteToken}-rotated`;
      const body: RotateGroupInviteResponses[200] = {
        token: group.inviteToken,
        url: `/invite/${group.inviteToken}`,
      } satisfies InviteBody;
      return jsonResponse(200, body);
    }

    const memberMatch = path.match(/^\/api\/groups\/(\d+)\/members\/(\d+)$/);
    if (memberMatch) {
      const group = findGroup(Number(memberMatch[1]));
      const actor = group ? membership(group, currentUser.id) : undefined;
      const target = group ? membership(group, Number(memberMatch[2])) : undefined;
      if (!group || !actor) {
        return errorResponse(404, "Not Found", "group not found");
      }
      if (actor.role !== "owner") {
        return errorResponse(403, "Forbidden", "owner required");
      }
      if (!target) {
        return errorResponse(404, "Not Found", "member not found");
      }
      if (method === "PATCH") {
        const parsed = parseBody<{ role?: string }>(raw);
        const owners = group.members.filter((item) => item.role === "owner").length;
        if (target.role === "owner" && parsed.role === "member" && owners <= 1) {
          return errorResponse(409, "Conflict", "last Owner cannot be demoted");
        }
        target.role = parsed.role ?? target.role;
        return emptyResponse(204);
      }
      if (method === "DELETE") {
        const owners = group.members.filter((item) => item.role === "owner").length;
        if (target.role === "owner" && owners <= 1) {
          return errorResponse(409, "Conflict", "last Owner cannot leave the Group");
        }
        group.members = group.members.filter((item) => item.id !== target.id);
        return emptyResponse(204);
      }
    }

    const leaveMatch = path.match(/^\/api\/groups\/(\d+)\/leave$/);
    if (leaveMatch && method === "POST") {
      const group = findGroup(Number(leaveMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member) {
        return errorResponse(404, "Not Found", "group not found");
      }
      const owners = group.members.filter((item) => item.role === "owner").length;
      if (member.role === "owner" && owners <= 1) {
        return errorResponse(409, "Conflict", "last Owner cannot leave the Group");
      }
      group.members = group.members.filter((item) => item.id !== currentUser.id);
      return emptyResponse(204);
    }

    const previewMatch = path.match(/^\/api\/invites\/([^/]+)$/);
    if (previewMatch && method === "GET") {
      const group = findByToken(decodeURIComponent(previewMatch[1]));
      if (!group) {
        return errorResponse(404, "Not Found", "invite link is invalid or has been rotated");
      }
      const body: PreviewInviteResponses[200] = {
        groupId: group.id,
        name: group.name,
        member: Boolean(membership(group, currentUser.id)),
      } satisfies InvitePreviewBody;
      return jsonResponse(200, body);
    }

    const joinMatch = path.match(/^\/api\/invites\/([^/]+)\/join$/);
    if (joinMatch && method === "POST") {
      const group = findByToken(decodeURIComponent(joinMatch[1]));
      if (!group) {
        return errorResponse(404, "Not Found", "invite link is invalid or has been rotated");
      }
      if (!membership(group, currentUser.id)) {
        group.members.push({
          id: currentUser.id,
          email: currentUser.email,
          displayName: currentUser.displayName,
          role: "member",
        });
      }
      const member = membership(group, currentUser.id);
      const body: JoinInviteResponses[200] = {
        id: group.id,
        name: group.name,
        role: member?.role ?? "member",
        membersCanInvite: group.membersCanInvite,
      };
      return jsonResponse(200, body);
    }

    // 3. Platform Accounts & Ownership
    if (path === "/api/platform" && method === "GET") {
      const account = platformAccount(currentUser.id);
      const body: GetPlatformStatusResponses[200] = {
        steamConfigured,
        accounts: account ? [account] : [],
      };
      return jsonResponse(200, body);
    }

    if (path === "/api/dev/steam/connect" && method === "POST") {
      const isPrivate = currentUser.id === casey.id;
      const nowMs = now();
      steamAccounts[currentUser.id] = {
        externalId: isPrivate ? "76561198000000003" : "76561198000000001",
        displayName: currentUser.displayName,
        lastSyncedAt: new Date(nowMs).toISOString(),
        lastSyncStatus: isPrivate ? "private" : "ok",
        privacyWarning: isPrivate,
        nextSyncAt: new Date(nowMs + 10 * 60_000).toISOString(),
      };
      steamOwned[currentUser.id] = isPrivate ? new Set() : new Set([1, 2]);
      const body: DevConnectSteamResponses[200] = platformAccount(currentUser.id)!;
      return jsonResponse(200, body);
    }

    if (path === "/api/platform/steam/sync" && method === "POST") {
      const acct = steamAccounts[currentUser.id];
      if (!acct) {
        return errorResponse(404, "Not Found", "Steam not connected");
      }
      if (acct.nextSyncAt && new Date(acct.nextSyncAt).getTime() > now()) {
        return errorResponse(429, "Too Many Requests", "Steam sync is on a 10-minute cooldown");
      }
      const nowMs = now();
      acct.lastSyncedAt = new Date(nowMs).toISOString();
      acct.nextSyncAt = new Date(nowMs + 10 * 60_000).toISOString();
      acct.lastSyncStatus = acct.privacyWarning ? "private" : "ok";
      if (!acct.privacyWarning) {
        steamOwned[currentUser.id] = new Set(options?.onSyncGames ?? [1, 2, 3]);
      }
      const body: SyncSteamResponses[200] = platformAccount(currentUser.id)!;
      return jsonResponse(200, body);
    }

    const unlinkMatch = path.match(/^\/api\/platform\/([^/]+)$/);
    if (unlinkMatch && method === "DELETE") {
      delete steamAccounts[currentUser.id];
      delete steamOwned[currentUser.id];
      return emptyResponse(204);
    }

    if (path === "/api/me/ownership" && method === "GET") {
      const sSet = steamOwned[currentUser.id] ?? new Set<number>();
      const mSet = manualOwned[currentUser.id] ?? new Set<number>();
      const body: ListUserOwnershipResponses[200] = knownGames.map((game) => {
        const sources: string[] = [];
        if (sSet.has(game.gameId)) {
          sources.push("steam");
        }
        if (mSet.has(game.gameId)) {
          sources.push("manual");
        }
        const item: UserGameOwnershipItem = {
          gameId: game.gameId,
          steamAppId: game.steamAppId,
          name: game.name,
          sources,
          playtimeMinutes: sSet.has(game.gameId) ? 120 : 0,
        };
        return item;
      });
      return jsonResponse(200, body);
    }

    const manualMatch = path.match(/^\/api\/me\/ownership\/(\d+)$/);
    if (manualMatch) {
      const gameId = Number(manualMatch[1]);
      const game = knownGames.find((item) => item.gameId === gameId);
      if (!game) {
        return errorResponse(404, "Not Found", "game not found");
      }
      const mSet = manualOwned[currentUser.id] ?? new Set<number>();
      manualOwned[currentUser.id] = mSet;
      if (method === "PUT") {
        mSet.add(gameId);
        const sSet = steamOwned[currentUser.id] ?? new Set<number>();
        const sources = [...(sSet.has(gameId) ? ["steam"] : []), "manual"];
        const body: AddManualOwnershipResponses[200] = {
          gameId: game.gameId,
          steamAppId: game.steamAppId,
          name: game.name,
          sources,
          playtimeMinutes: sSet.has(gameId) ? 120 : 0,
        };
        return jsonResponse(200, body);
      }
      if (method === "DELETE") {
        mSet.delete(gameId);
        return emptyResponse(204);
      }
    }

    // 4. Games, Curation, Metadata Corrections & Discover
    const groupGamesMatch = path.match(/^\/api\/groups\/(\d+)\/games$/);
    if (groupGamesMatch && method === "GET") {
      const groupId = Number(groupGamesMatch[1]);
      const includeSP = url.searchParams.get("includeSinglePlayer") === "true";
      const needsInfo = url.searchParams.get("needsInfo") === "true";
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const status = url.searchParams.get("status") ?? "";
      const interest = url.searchParams.get("interest") ?? "";
      const mode = (url.searchParams.get("mode") ?? "").trim().toLowerCase();
      const tags = gamesListTags(url.searchParams.get("tags"), url.searchParams.get("tag"));
      const showDismissed =
        url.searchParams.get("showDismissed") === "true" || status === "dismissed";
      const games = listedGames(groupId, currentUser).filter((game) => {
        if (needsInfo) {
          return !game.singlePlayerOnly && !game.cap.value && game.groupStatus !== "dismissed";
        }
        if (!includeSP && game.singlePlayerOnly) {
          return false;
        }
        if (q && !game.name.toLowerCase().includes(q)) {
          return false;
        }
        if (!showDismissed && game.groupStatus === "dismissed") {
          return false;
        }
        if (
          status &&
          (status === "unset" ? Boolean(game.groupStatus) : game.groupStatus !== status)
        ) {
          return false;
        }
        if (
          interest &&
          (interest === "unset"
            ? Boolean(game.standingInterest)
            : game.standingInterest !== interest)
        ) {
          return false;
        }
        if ((mode === "coop" || mode === "pvp") && !gamesModeOK(game, mode)) {
          return false;
        }
        return tags.every((tag) => gameHasListTag(game, tag));
      });
      const body: ListGroupGamesResponses[200] = games;
      return jsonResponse(200, body);
    }

    if (path.match(/^\/api\/groups\/(\d+)\/upcoming$/) && method === "GET") {
      const groupId = Number(path.match(/^\/api\/groups\/(\d+)\/upcoming$/)![1]);
      const body: ListGroupUpcomingResponses[200] = listedGames(groupId, currentUser).filter(
        (game) => {
          if (game.groupStatus === "dismissed") {
            return false;
          }
          if (game.groupStatus === "watching") {
            return true;
          }
          const tracked = Boolean(game.groupStatus);
          const preRelease =
            game.releaseStage === "upcoming" || game.releaseStage === "early_access";
          return tracked && (preRelease || Boolean(game.recentTransition));
        },
      );
      return jsonResponse(200, body);
    }

    const groupGameMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)$/);
    if (groupGameMatch && method === "GET") {
      const body: GetGroupGameResponses[200] = gameDetail(
        Number(groupGameMatch[1]),
        Number(groupGameMatch[2]),
        currentUser,
      );
      return jsonResponse(200, body);
    }

    const statusMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/status$/);
    if (statusMatch && method === "PATCH") {
      const groupId = Number(statusMatch[1]);
      const gameId = Number(statusMatch[2]);
      const parsed = parseBody<{ status?: string | null }>(raw);
      if (parsed.status) {
        groupStatus.set(curationKey(groupId, gameId), parsed.status);
      } else {
        groupStatus.delete(curationKey(groupId, gameId));
      }
      const body: UpdateGroupGameStatusResponses[200] = gameDetail(groupId, gameId, currentUser);
      return jsonResponse(200, body);
    }

    const interestMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/interest$/);
    if (interestMatch && method === "PATCH") {
      const groupId = Number(interestMatch[1]);
      const gameId = Number(interestMatch[2]);
      const parsed = parseBody<{ interest?: string | null }>(raw);
      if (parsed.interest) {
        standingInterest.set(standingInterestKey(currentUser.id, groupId, gameId), parsed.interest);
      } else {
        standingInterest.delete(standingInterestKey(currentUser.id, groupId, gameId));
      }
      const body: UpdateStandingInterestResponses[200] = gameDetail(groupId, gameId, currentUser);
      return jsonResponse(200, body);
    }

    const addTagMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/tags$/);
    if (addTagMatch && method === "POST") {
      const groupId = Number(addTagMatch[1]);
      const gameId = Number(addTagMatch[2]);
      const parsed = parseBody<{ tag?: string }>(raw);
      const tag = (parsed.tag ?? "").trim().toLowerCase();
      const key = curationKey(groupId, gameId);
      customTags.set(key, [...new Set([...(customTags.get(key) ?? []), tag])]);
      const body: AddGroupGameTagResponses[201] = gameDetail(groupId, gameId, currentUser);
      return jsonResponse(201, body);
    }

    const removeTagMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/tags\/([^/]+)$/);
    if (removeTagMatch && method === "DELETE") {
      const groupId = Number(removeTagMatch[1]);
      const gameId = Number(removeTagMatch[2]);
      const tag = decodeURIComponent(removeTagMatch[3] ?? "");
      const key = curationKey(groupId, gameId);
      customTags.set(
        key,
        (customTags.get(key) ?? []).filter((item) => item !== tag),
      );
      return emptyResponse(204);
    }

    const correctionMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/correction$/);
    if (correctionMatch && (method === "PUT" || method === "DELETE")) {
      const groupId = Number(correctionMatch[1]);
      const gameId = Number(correctionMatch[2]);
      if (method === "DELETE") {
        delete corrections[gameId];
        const body: ResetMetadataCorrectionResponses[200] = gameDetail(
          groupId,
          gameId,
          currentUser,
        );
        return jsonResponse(200, body);
      }
      mergeCorrection(gameId, parseBody<UpsertCorrectionInputBodyWritable>(raw), currentUser);
      const body: UpsertMetadataCorrectionResponses[200] = gameDetail(groupId, gameId, currentUser);
      return jsonResponse(200, body);
    }

    const refreshMatch = path.match(/^\/api\/games\/(\d+)\/refresh-metadata$/);
    if (refreshMatch && method === "POST") {
      const gameId = Number(refreshMatch[1]);
      const body: RefreshGameMetadataResponses[200] = gameDetail(
        firstGroupSharingGame(currentUser.id),
        gameId,
        currentUser,
      );
      return jsonResponse(200, body);
    }

    const discoverMatch = path.match(/^\/api\/groups\/(\d+)\/discover$/);
    if (discoverMatch && method === "GET") {
      const groupId = Number(discoverMatch[1]);
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const playerCount = Number(url.searchParams.get("playerCount") ?? "0");
      const mode = url.searchParams.get("mode") ?? "";
      const genre = (url.searchParams.get("genre") ?? "").toLowerCase();
      const stage = url.searchParams.get("releaseStage") ?? "";
      const amongStatus = groupStatus.get(curationKey(groupId, 20));
      const hits: DiscoverHitBody[] = [
        {
          igdbId: 119133,
          steamAppId: 553850,
          name: "HELLDIVERS 2",
          coverUrl: "",
          releaseStage: "released",
          genres: ["Shooter"],
          themes: [],
          modes: ["coop"],
          inGroup: true,
          groupStatus: groupStatus.get(curationKey(groupId, 1)),
          ownerCount: 2,
        },
        {
          igdbId: 1942,
          steamAppId: 945360,
          name: "Among Us",
          coverUrl: "",
          releaseStage: "released",
          genres: ["Indie"],
          themes: ["Party"],
          modes: ["multiplayer"],
          inGroup: Boolean(amongStatus),
          groupStatus: amongStatus,
          ownerCount: 0,
        },
        {
          igdbId: 136625,
          steamAppId: 892970,
          name: "Valheim",
          coverUrl: "",
          releaseStage: "early_access",
          genres: ["Survival"],
          themes: [],
          modes: ["coop"],
          inGroup: Boolean(groupStatus.get(curationKey(groupId, 21))),
          groupStatus: groupStatus.get(curationKey(groupId, 21)),
          ownerCount: 0,
        },
      ].filter((hit) => {
        if (q && !hit.name.toLowerCase().includes(q)) {
          return false;
        }
        if (mode && !(hit.modes ?? []).includes(mode)) {
          return false;
        }
        if (
          genre &&
          ![...(hit.genres ?? []), ...(hit.themes ?? [])].some((item) =>
            item.toLowerCase().includes(genre),
          )
        ) {
          return false;
        }
        if (stage && hit.releaseStage !== stage) {
          return false;
        }
        if (playerCount > 0 && hit.name === "Among Us" && playerCount > 15) {
          return false;
        }
        if (playerCount > 4 && hit.name === "HELLDIVERS 2") {
          return false;
        }
        return true;
      });
      const body: ListGroupDiscoverResponses[200] = hits;
      return jsonResponse(200, body);
    }

    const trackMatch = path.match(/^\/api\/groups\/(\d+)\/discover\/track$/);
    if (trackMatch && method === "POST") {
      const groupId = Number(trackMatch[1]);
      const parsed = parseBody<{ igdbId?: number; status?: string }>(raw);
      if (parsed.igdbId === 1942 && parsed.status) {
        groupStatus.set(curationKey(groupId, 20), parsed.status);
      }
      if (parsed.igdbId === 136625 && parsed.status) {
        groupStatus.set(curationKey(groupId, 21), parsed.status);
        const listed = valheimListItem(parsed.status);
        const body: TrackDiscoverGameResponses[200] = detailFromList(
          {
            ...listed,
            groupStatus: groupStatus.get(curationKey(groupId, 21)) ?? parsed.status,
            customTags: customTags.get(curationKey(groupId, 21)) ?? [],
          },
          currentUser,
          [],
        );
        return jsonResponse(200, body);
      }
      const listed = amongUsListItem(parsed.status);
      const body: TrackDiscoverGameResponses[200] = detailFromList(
        {
          ...listed,
          groupStatus: groupStatus.get(curationKey(groupId, 20)) ?? parsed.status,
          customTags: customTags.get(curationKey(groupId, 20)) ?? [],
        },
        currentUser,
        [],
      );
      return jsonResponse(200, body);
    }

    // 5. Session Finder
    const sessionFinderMatch = path.match(/^\/api\/groups\/(\d+)\/session-finder$/);
    if (sessionFinderMatch && method === "GET") {
      const groupId = Number(sessionFinderMatch[1]);
      const group = findGroup(groupId);
      const memberIds = (url.searchParams.get("memberIds") ?? "")
        .split(",")
        .map((value) => Number(value))
        .filter((value) => value > 0);
      const session = sessionFor(groupId);
      const roster =
        session.active && (session.roster ?? []).length > 0
          ? (session.roster ?? [])
          : memberIds.length > 0
            ? memberIds
            : (group?.members ?? []).map((member) => member.id);
      const playerCount = Number(url.searchParams.get("playerCount") || roster.length);
      const mode = url.searchParams.get("mode") || "any";
      const ownership = url.searchParams.get("ownership") || "any";
      const statuses = (url.searchParams.get("statuses") ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      const tags = (url.searchParams.get("tags") ?? "")
        .split(",")
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      const includeUnknown = url.searchParams.get("includeUnknownPlayerCount") === "true";
      const showDismissedFinder =
        url.searchParams.get("showDismissed") === "true" || statuses.includes("dismissed");
      const excludePlaying = url.searchParams.get("excludePlaying") === "true";
      const excludePlayed = url.searchParams.get("excludePlayed") === "true";
      const games = listedGames(groupId, currentUser)
        .filter((game) => {
          if (mode === "singleplayer") {
            return game.singlePlayerOnly;
          }
          if (game.singlePlayerOnly) {
            return false;
          }
          if (mode === "coop") {
            return (game.modes ?? []).some((item) => item === "coop" || item === "co-op");
          }
          if (mode === "pvp") {
            return (game.modes ?? []).some((item) => item === "pvp" || item === "competitive");
          }
          return true;
        })
        .filter((game) => {
          if (mode === "singleplayer") {
            return true;
          }
          if (!game.cap.value) {
            return includeUnknown;
          }
          return game.cap.value >= playerCount;
        })
        .filter((game) => showDismissedFinder || game.groupStatus !== "dismissed")
        .filter((game) => !(excludePlaying && game.groupStatus === "playing"))
        .filter((game) => !(excludePlayed && game.groupStatus === "played"))
        .filter((game) => {
          if (statuses.length === 0) {
            return true;
          }
          if (!game.groupStatus) {
            return statuses.includes("unset");
          }
          return statuses.includes(game.groupStatus);
        })
        .filter((game) =>
          tags.every(
            (tag) =>
              (game.customTags ?? []).some((item) => item.toLowerCase() === tag) ||
              (game.tags ?? []).some((item) => item.toLowerCase() === tag),
          ),
        )
        .map((game) => {
          const rosterOwnerCount = (game.owners ?? []).filter((owner) =>
            roster.includes(owner.userId),
          ).length;
          let rosterCoverage = rosterOwnerCount;
          if (game.freeToPlay || (game.singleCopyFriendsPass && rosterOwnerCount >= 1)) {
            rosterCoverage = roster.length;
          }
          const session = sessionFor(groupId);
          const rosterIds = session.active ? (session.roster ?? []) : [];
          const signals = session.active
            ? (session.signals ?? []).filter((signal) => rosterIds.includes(signal.userId))
            : [];
          let keenCount = 0;
          let okayCount = 0;
          let passCount = 0;
          const rosterInterests = [];
          for (const memberId of roster) {
            const interest = standingInterest.get(standingInterestKey(memberId, groupId, game.id));
            if (interest === "keen") {
              keenCount += 1;
            } else if (interest === "okay") {
              okayCount += 1;
            } else if (interest === "pass") {
              passCount += 1;
            }
            if (interest && memberId !== currentUser.id) {
              rosterInterests.push({ userId: memberId, interest });
            }
          }
          const item: SessionFinderItem = {
            ...game,
            rosterSize: roster.length,
            rosterOwnerCount,
            rosterCoverage,
            keenCount,
            okayCount,
            passCount,
            rosterInterests,
            boostCount: signals.filter(
              (signal) => signal.gameId === game.id && signal.signal === "boost",
            ).length,
            vetoCount: signals.filter(
              (signal) => signal.gameId === game.id && signal.signal === "veto",
            ).length,
            lastPlayedAt: (playLogs[groupId] ?? []).find((entry) => entry.gameId === game.id)
              ?.playedAt,
            rank: 0,
          };
          return item;
        })
        .filter((game) => {
          if (ownership === "everyone") {
            return game.rosterCoverage === roster.length;
          }
          if (ownership === "at_most_one_missing") {
            return roster.length - game.rosterCoverage <= 1;
          }
          return true;
        })
        .sort((left, right) => {
          const leftBlocked = left.vetoCount > 0 || left.passCount > 0;
          const rightBlocked = right.vetoCount > 0 || right.passCount > 0;
          if (leftBlocked !== rightBlocked) {
            return leftBlocked ? 1 : -1;
          }
          const leftScore = left.boostCount + left.keenCount;
          const rightScore = right.boostCount + right.keenCount;
          if (leftScore !== rightScore) {
            return rightScore - leftScore;
          }
          if (left.keenCount !== right.keenCount) {
            return right.keenCount - left.keenCount;
          }
          if (left.okayCount !== right.okayCount) {
            return right.okayCount - left.okayCount;
          }
          if (left.rosterCoverage !== right.rosterCoverage) {
            return right.rosterCoverage - left.rosterCoverage;
          }
          const leftTracked =
            left.groupStatus === "playing" || left.groupStatus === "backlog" ? 1 : 0;
          const rightTracked =
            right.groupStatus === "playing" || right.groupStatus === "backlog" ? 1 : 0;
          if (leftTracked !== rightTracked) {
            return rightTracked - leftTracked;
          }
          const leftName = left.name.toLowerCase();
          const rightName = right.name.toLowerCase();
          if (leftName !== rightName) {
            return leftName < rightName ? -1 : 1;
          }
          return left.id - right.id;
        })
        .map((game, index) => ({ ...game, rank: index + 1 }));
      const body: ListSessionFinderResponses[200] = games;
      return jsonResponse(200, body);
    }

    const sessionMatch = path.match(/^\/api\/groups\/(\d+)\/session$/);
    if (sessionMatch && method === "GET") {
      return jsonResponse(200, sessionFor(Number(sessionMatch[1])));
    }
    if (sessionMatch && method === "POST") {
      const groupId = Number(sessionMatch[1]);
      const existing = sessionFor(groupId);
      if (existing.active) {
        const roster = existing.roster ?? [];
        if (!roster.includes(currentUser.id)) {
          existing.roster = [...roster, currentUser.id];
          sessions[groupId] = existing;
        }
        return jsonResponse(201, existing);
      }
      const parsed = parseBody<{ memberIds?: number[] }>(raw);
      const group = findGroup(groupId);
      const roster =
        parsed.memberIds && parsed.memberIds.length > 0
          ? parsed.memberIds
          : (group?.members ?? []).map((member) => member.id);
      const created: GroupSessionBody = {
        active: true,
        id: nextSessionId++,
        status: "active",
        roster: roster.includes(currentUser.id) ? roster : [...roster, currentUser.id],
        signals: [],
      };
      sessions[groupId] = created;
      return jsonResponse(201, created);
    }
    if (sessionMatch && method === "PATCH") {
      const groupId = Number(sessionMatch[1]);
      const current = sessionFor(groupId);
      if (!current.active) {
        return errorResponse(404, "Not Found", "no active session");
      }
      const parsed = parseBody<{
        memberIds?: number[];
        addUserId?: number;
        removeUserId?: number;
      }>(raw);
      let roster = current.roster ?? [];
      if (parsed.addUserId) {
        if (!roster.includes(parsed.addUserId)) {
          roster = [...roster, parsed.addUserId];
        }
      }
      if (parsed.removeUserId) {
        roster = roster.filter((id) => id !== parsed.removeUserId);
        current.signals = (current.signals ?? []).filter(
          (signal) => signal.userId !== parsed.removeUserId,
        );
      }
      if (parsed.memberIds) {
        roster = parsed.memberIds;
        current.signals = (current.signals ?? []).filter((signal) =>
          roster.includes(signal.userId),
        );
      }
      current.roster = roster;
      sessions[groupId] = current;
      return jsonResponse(200, current);
    }

    const closeMatch = path.match(/^\/api\/groups\/(\d+)\/session\/close$/);
    if (closeMatch && method === "POST") {
      sessions[Number(closeMatch[1])] = inactiveSession();
      return emptyResponse(204);
    }

    const signalMatch = path.match(/^\/api\/groups\/(\d+)\/session\/games\/(\d+)\/signal$/);
    if (signalMatch && (method === "PUT" || method === "DELETE")) {
      const groupId = Number(signalMatch[1]);
      const gameId = Number(signalMatch[2]);
      const current = sessionFor(groupId);
      if (!current.active) {
        return errorResponse(404, "Not Found", "no active session");
      }
      if (!(current.roster ?? []).includes(currentUser.id)) {
        return errorResponse(403, "Forbidden", "join the Session roster first");
      }
      const nextSignals = (current.signals ?? []).filter(
        (signal) => !(signal.userId === currentUser.id && signal.gameId === gameId),
      );
      if (method === "PUT") {
        const parsed = parseBody<{ signal?: "boost" | "veto" }>(raw);
        if (parsed.signal === "boost" || parsed.signal === "veto") {
          nextSignals.push({ userId: currentUser.id, gameId, signal: parsed.signal });
        }
      }
      current.signals = nextSignals;
      sessions[groupId] = current;
      return method === "DELETE" ? emptyResponse(204) : jsonResponse(200, current);
    }

    const proposalMatch = path.match(/^\/api\/groups\/(\d+)\/session\/proposal$/);
    if (proposalMatch && (method === "PUT" || method === "DELETE")) {
      const groupId = Number(proposalMatch[1]);
      const current = sessionFor(groupId);
      if (!current.active) {
        return errorResponse(404, "Not Found", "no active session");
      }
      if (method === "DELETE") {
        current.proposedGameId = undefined;
        current.proposedGameName = undefined;
        current.proposedByUserId = undefined;
        current.proposedByDisplayName = undefined;
      } else {
        const parsed = parseBody<{ gameId?: number }>(raw);
        if (!parsed.gameId) {
          return errorResponse(400, "Bad Request", "gameId required");
        }
        current.proposedGameId = parsed.gameId;
        current.proposedGameName = gameName(parsed.gameId);
        current.proposedByUserId = currentUser.id;
        current.proposedByDisplayName = currentUser.displayName;
      }
      sessions[groupId] = current;
      return jsonResponse(200, current);
    }

    const confirmMatch = path.match(/^\/api\/groups\/(\d+)\/session\/confirm$/);
    if (confirmMatch && method === "POST") {
      const groupId = Number(confirmMatch[1]);
      const current = sessionFor(groupId);
      if (!current.active || !current.proposedGameId) {
        return errorResponse(400, "Bad Request", "session has no proposed Game");
      }
      const entry: PlayLogBody = {
        id: nextPlayLogId++,
        gameId: current.proposedGameId,
        gameName: current.proposedGameName ?? gameName(current.proposedGameId),
        playedAt: new Date(now()).toISOString(),
        memberIds: current.roster ?? [],
        memberNames: (current.roster ?? []).map(
          (memberId) =>
            groups
              .find((group) => group.id === groupId)
              ?.members.find((member) => member.id === memberId)?.displayName ?? "Member",
        ),
      };
      playLogs[groupId] = [entry, ...(playLogs[groupId] ?? [])];
      const decided: GroupSessionBody = {
        active: false,
        id: current.id,
        status: "decided",
        roster: current.roster,
        signals: [],
      };
      sessions[groupId] = decided;
      return jsonResponse(200, decided);
    }

    const playLogsMatch = path.match(/^\/api\/groups\/(\d+)\/play-logs$/);
    if (playLogsMatch && method === "GET") {
      const body: ListGroupPlayLogsResponses[200] = playLogs[Number(playLogsMatch[1])] ?? [];
      return jsonResponse(200, body);
    }

    return errorResponse(500, "Internal Server Error", `unexpected ${method} ${path}`);
  }) as typeof fetch;

  client.setConfig({ fetch: handler });

  return {
    requests,
    sessions,
    playLogs,
    groups,
    hold(match) {
      let release = () => {};
      holdGate = new Promise((resolve) => {
        release = resolve;
      });
      holdMatch = match;
      return () => {
        holdMatch = undefined;
        holdGate = undefined;
        release();
      };
    },
    restore() {
      client.setConfig({ fetch: previousFetch });
    },
  };
}
