import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App";
import { getHealth, getMe } from "./api/gen/sdk.gen";
import "./api/client";

afterEach(() => {
  cleanup();
  mock.restore();
  window.history.replaceState({}, "", "/");
  localStorage.clear();
  sessionStorage.clear();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

function apiPath(input: RequestInfo | URL): string {
  return new URL(requestUrl(input), "http://localhost").pathname;
}

const ada = {
  id: 1,
  email: "ada@localhost",
  displayName: "Ada",
  providers: ["dev"],
};
const blake = {
  id: 2,
  email: "blake@localhost",
  displayName: "Blake",
  providers: ["dev"],
};
const casey = {
  id: 3,
  email: "casey@localhost",
  displayName: "Casey",
  providers: ["dev"],
};
const drew = {
  id: 4,
  email: "drew@localhost",
  displayName: "Drew",
  providers: ["dev"],
};

const personas = [
  { subject: "ada", email: "ada@localhost", displayName: "Ada" },
  { subject: "blake", email: "blake@localhost", displayName: "Blake" },
  { subject: "casey", email: "casey@localhost", displayName: "Casey" },
  { subject: "drew", email: "drew@localhost", displayName: "Drew" },
];

type StubMember = { id: number; email: string; displayName: string; role: string };
type StubGroup = {
  id: number;
  name: string;
  membersCanInvite: boolean;
  inviteToken: string;
  members: StubMember[];
};

type StubSteamAccount = {
  externalId: string;
  displayName: string;
  lastSyncedAt?: string;
  lastSyncStatus: string;
  privacyWarning: boolean;
  nextSyncAt?: string;
};

type StubKnownGame = {
  gameId: number;
  steamAppId?: number;
  name: string;
};

function stubFetch(options?: {
  signedIn?: typeof ada | typeof blake | typeof casey | typeof drew | null;
  devUsers?: boolean;
  google?: boolean;
  discord?: boolean;
  steamConfigured?: boolean;
  initialSteam?: Record<number, StubSteamAccount>;
  initialSteamOwnership?: Record<number, number[]>;
  initialManualOwnership?: Record<number, number[]>;
  extraKnownGames?: StubKnownGame[];
  onSyncGames?: number[];
  groups?: StubGroup[];
}) {
  let user = options?.signedIn ?? null;
  const devUsers = options?.devUsers ?? true;
  const google = options?.google ?? true;
  const discord = options?.discord ?? true;
  const steamConfigured = options?.steamConfigured ?? true;
  const knownGames: StubKnownGame[] = [
    { gameId: 1, steamAppId: 553850, name: "HELLDIVERS 2" },
    { gameId: 2, steamAppId: 548430, name: "Deep Rock Galactic" },
    { gameId: 3, steamAppId: 427520, name: "Factorio" },
    ...(options?.extraKnownGames ?? []),
  ];
  const steamAccounts: Record<number, StubSteamAccount | undefined> = {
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
  const groupStatus: Record<number, string | undefined> = {};
  const standingInterest: Record<number, string | undefined> = {};
  const customTags: Record<number, string[]> = {};
  const corrections: Record<
    number,
    {
      onlineMax?: number;
      onlineCoopMax?: number;
      lanMax?: number;
      localMax?: number;
      freeToPlay?: boolean;
      singleCopyFriendsPass?: boolean;
      multiplayerViaMod?: boolean;
      modNote?: string;
      singlePlayerOnly?: boolean;
      updatedByUserId: number;
      updatedByDisplayName: string;
      updatedAt: string;
    }
  > = {};
  let nextGroupId = 10;
  const groups: StubGroup[] = options?.groups
    ? options.groups.map((group) => ({ ...group, members: [...group.members] }))
    : [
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

  function membership(group: StubGroup, userId: number) {
    return group.members.find((member) => member.id === userId);
  }

  function listFor(userId: number) {
    return groups
      .map((group) => {
        const member = membership(group, userId);
        if (!member) {
          return null;
        }
        return {
          id: group.id,
          name: group.name,
          role: member.role,
          membersCanInvite: group.membersCanInvite,
        };
      })
      .filter((group) => group !== null);
  }

  function findGroup(id: number) {
    return groups.find((group) => group.id === id);
  }

  function findByToken(token: string) {
    return groups.find((group) => group.inviteToken === token);
  }

  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const path = apiPath(input);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    let raw = typeof init?.body === "string" ? init.body : "";
    if (!raw && input instanceof Request) {
      raw = await input.clone().text();
    }

    if (url.includes("/api/health")) {
      return jsonResponse({ status: "ok", db: "ok" });
    }
    if (path === "/api/me") {
      if (!user) {
        return jsonResponse({ title: "Unauthorized", status: 401 }, 401);
      }
      return jsonResponse(user);
    }
    if (path === "/api/auth/providers") {
      const configured: string[] = [];
      if (discord) {
        configured.push("discord");
      }
      if (google) {
        configured.push("google");
      }
      return jsonResponse({ providers: configured });
    }
    if (path === "/api/dev/users") {
      if (!devUsers) {
        return jsonResponse({ title: "Not Found", status: 404 }, 404);
      }
      return jsonResponse(personas);
    }
    if (path === "/api/dev/login" && method === "POST") {
      const body = JSON.parse(raw || "{}") as { subject?: string };
      user =
        body.subject === "blake"
          ? blake
          : body.subject === "casey"
            ? casey
            : body.subject === "drew"
              ? drew
              : ada;
      return jsonResponse(user);
    }
    if (path === "/api/auth/logout" && method === "POST") {
      user = null;
      return new Response(null, { status: 204 });
    }
    if (!user) {
      return jsonResponse({ title: "Unauthorized", status: 401, detail: "unauthenticated" }, 401);
    }
    const currentUser = user;

    if (path === "/api/groups" && method === "GET") {
      return jsonResponse(listFor(currentUser.id));
    }
    if (path === "/api/groups" && method === "POST") {
      const body = JSON.parse(raw || "{}") as { name?: string };
      const created: StubGroup = {
        id: nextGroupId,
        name: body.name ?? "Untitled",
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
      return jsonResponse(
        {
          id: created.id,
          name: created.name,
          role: "owner",
          membersCanInvite: false,
        },
        201,
      );
    }

    const groupMatch = path.match(/^\/api\/groups\/(\d+)$/);
    if (groupMatch) {
      const group = findGroup(Number(groupMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member) {
        return jsonResponse({ title: "Not Found", status: 404, detail: "group not found" }, 404);
      }
      if (method === "GET") {
        return jsonResponse({
          id: group.id,
          name: group.name,
          role: member.role,
          membersCanInvite: group.membersCanInvite,
          members: group.members,
        });
      }
      if (method === "PATCH") {
        if (member.role !== "owner") {
          return jsonResponse({ title: "Forbidden", status: 403, detail: "owner required" }, 403);
        }
        const body = JSON.parse(raw || "{}") as { name?: string; membersCanInvite?: boolean };
        if (body.name) {
          group.name = body.name;
        }
        if (typeof body.membersCanInvite === "boolean") {
          group.membersCanInvite = body.membersCanInvite;
        }
        return jsonResponse({
          id: group.id,
          name: group.name,
          role: member.role,
          membersCanInvite: group.membersCanInvite,
          members: group.members,
        });
      }
      if (method === "DELETE") {
        if (member.role !== "owner") {
          return jsonResponse({ title: "Forbidden", status: 403, detail: "owner required" }, 403);
        }
        const index = groups.findIndex((item) => item.id === group.id);
        groups.splice(index, 1);
        return new Response(null, { status: 204 });
      }
    }

    const inviteMatch = path.match(/^\/api\/groups\/(\d+)\/invite$/);
    if (inviteMatch && method === "GET") {
      const group = findGroup(Number(inviteMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member) {
        return jsonResponse({ title: "Not Found", status: 404, detail: "group not found" }, 404);
      }
      if (member.role !== "owner" && !group.membersCanInvite) {
        return jsonResponse(
          { title: "Forbidden", status: 403, detail: "invite link is limited to Owners" },
          403,
        );
      }
      return jsonResponse({ token: group.inviteToken, url: `/invite/${group.inviteToken}` });
    }

    const rotateMatch = path.match(/^\/api\/groups\/(\d+)\/invite\/rotate$/);
    if (rotateMatch && method === "POST") {
      const group = findGroup(Number(rotateMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member || member.role !== "owner") {
        return jsonResponse({ title: "Forbidden", status: 403, detail: "owner required" }, 403);
      }
      group.inviteToken = `${group.inviteToken}-rotated`;
      return jsonResponse({ token: group.inviteToken, url: `/invite/${group.inviteToken}` });
    }

    const memberMatch = path.match(/^\/api\/groups\/(\d+)\/members\/(\d+)$/);
    if (memberMatch) {
      const group = findGroup(Number(memberMatch[1]));
      const actor = group ? membership(group, currentUser.id) : undefined;
      const target = group ? membership(group, Number(memberMatch[2])) : undefined;
      if (!group || !actor) {
        return jsonResponse({ title: "Not Found", status: 404, detail: "group not found" }, 404);
      }
      if (actor.role !== "owner") {
        return jsonResponse({ title: "Forbidden", status: 403, detail: "owner required" }, 403);
      }
      if (!target) {
        return jsonResponse({ title: "Not Found", status: 404, detail: "member not found" }, 404);
      }
      if (method === "PATCH") {
        const body = JSON.parse(raw || "{}") as { role?: string };
        const owners = group.members.filter((item) => item.role === "owner").length;
        if (target.role === "owner" && body.role === "member" && owners <= 1) {
          return jsonResponse(
            { title: "Conflict", status: 409, detail: "last Owner cannot be demoted" },
            409,
          );
        }
        target.role = body.role ?? target.role;
        return new Response(null, { status: 204 });
      }
      if (method === "DELETE") {
        const owners = group.members.filter((item) => item.role === "owner").length;
        if (target.role === "owner" && owners <= 1) {
          return jsonResponse(
            { title: "Conflict", status: 409, detail: "last Owner cannot leave the Group" },
            409,
          );
        }
        group.members = group.members.filter((item) => item.id !== target.id);
        return new Response(null, { status: 204 });
      }
    }

    const leaveMatch = path.match(/^\/api\/groups\/(\d+)\/leave$/);
    if (leaveMatch && method === "POST") {
      const group = findGroup(Number(leaveMatch[1]));
      const member = group ? membership(group, currentUser.id) : undefined;
      if (!group || !member) {
        return jsonResponse({ title: "Not Found", status: 404, detail: "group not found" }, 404);
      }
      const owners = group.members.filter((item) => item.role === "owner").length;
      if (member.role === "owner" && owners <= 1) {
        return jsonResponse(
          { title: "Conflict", status: 409, detail: "last Owner cannot leave the Group" },
          409,
        );
      }
      group.members = group.members.filter((item) => item.id !== currentUser.id);
      return new Response(null, { status: 204 });
    }

    const previewMatch = path.match(/^\/api\/invites\/([^/]+)$/);
    if (previewMatch && method === "GET") {
      const group = findByToken(decodeURIComponent(previewMatch[1]));
      if (!group) {
        return jsonResponse(
          {
            title: "Not Found",
            status: 404,
            detail: "invite link is invalid or has been rotated",
          },
          404,
        );
      }
      return jsonResponse({
        groupId: group.id,
        name: group.name,
        member: Boolean(membership(group, currentUser.id)),
      });
    }

    const joinMatch = path.match(/^\/api\/invites\/([^/]+)\/join$/);
    if (joinMatch && method === "POST") {
      const group = findByToken(decodeURIComponent(joinMatch[1]));
      if (!group) {
        return jsonResponse(
          {
            title: "Not Found",
            status: 404,
            detail: "invite link is invalid or has been rotated",
          },
          404,
        );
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
      return jsonResponse({
        id: group.id,
        name: group.name,
        role: member?.role ?? "member",
        membersCanInvite: group.membersCanInvite,
      });
    }

    if (path === "/api/platform" && method === "GET") {
      const acct = steamAccounts[currentUser.id];
      const count = steamOwned[currentUser.id]?.size ?? 0;
      return jsonResponse({
        steamConfigured,
        accounts: acct ? [{ provider: "steam", ...acct, syncedGameCount: count }] : [],
      });
    }

    if (path === "/api/dev/steam/connect" && method === "POST") {
      const isPrivate = currentUser.id === casey.id;
      const nowIso = new Date().toISOString();
      const nextIso = new Date(Date.now() + 10 * 60_000).toISOString();
      steamAccounts[currentUser.id] = {
        externalId: isPrivate ? "76561198000000003" : "76561198000000001",
        displayName: currentUser.displayName,
        lastSyncedAt: nowIso,
        lastSyncStatus: isPrivate ? "private" : "ok",
        privacyWarning: isPrivate,
        nextSyncAt: nextIso,
      };
      steamOwned[currentUser.id] = isPrivate ? new Set() : new Set([1, 2]);
      return jsonResponse({
        provider: "steam",
        ...steamAccounts[currentUser.id],
        syncedGameCount: steamOwned[currentUser.id].size,
      });
    }

    if (path === "/api/platform/steam/sync" && method === "POST") {
      const acct = steamAccounts[currentUser.id];
      if (!acct) {
        return jsonResponse(
          { title: "Not Found", status: 404, detail: "Steam not connected" },
          404,
        );
      }
      if (acct.nextSyncAt && new Date(acct.nextSyncAt).getTime() > Date.now()) {
        return jsonResponse(
          {
            title: "Too Many Requests",
            status: 429,
            detail: "Steam sync is on a 10-minute cooldown",
          },
          429,
        );
      }
      const nowIso = new Date().toISOString();
      const nextIso = new Date(Date.now() + 10 * 60_000).toISOString();
      acct.lastSyncedAt = nowIso;
      acct.nextSyncAt = nextIso;
      acct.lastSyncStatus = acct.privacyWarning ? "private" : "ok";
      if (!acct.privacyWarning) {
        steamOwned[currentUser.id] = new Set(options?.onSyncGames ?? [1, 2, 3]);
      }
      return jsonResponse({
        provider: "steam",
        ...acct,
        syncedGameCount: steamOwned[currentUser.id]?.size ?? 0,
      });
    }

    if (path === "/api/platform/steam" && method === "DELETE") {
      delete steamAccounts[currentUser.id];
      delete steamOwned[currentUser.id];
      return new Response(null, { status: 204 });
    }

    if (path === "/api/me/ownership" && method === "GET") {
      const sSet = steamOwned[currentUser.id] ?? new Set<number>();
      const mSet = manualOwned[currentUser.id] ?? new Set<number>();
      return jsonResponse(
        knownGames.map((game) => {
          const sources: string[] = [];
          if (sSet.has(game.gameId)) {
            sources.push("steam");
          }
          if (mSet.has(game.gameId)) {
            sources.push("manual");
          }
          return {
            gameId: game.gameId,
            steamAppId: game.steamAppId,
            name: game.name,
            sources,
            playtimeMinutes: sSet.has(game.gameId) ? 120 : 0,
          };
        }),
      );
    }

    const stubGames = () => {
      const owners = [
        { userId: 1, displayName: "Ada" },
        { userId: 2, displayName: "Blake" },
      ];
      return [
        {
          id: 1,
          name: "HELLDIVERS 2",
          coverUrl: "",
          releaseStage: "released",
          tags: ["TPS"],
          owners,
          ownerCount: 2,
          singlePlayerOnly: false,
          freeToPlay: false,
          cap: { value: 4, source: "PCGamingWiki", kind: "co-op" },
          modes: ["coop"],
          enrichmentStatus: "ok",
          ownedByMe: true,
          manualOwnedByMe: (manualOwned[currentUser.id] ?? new Set()).has(1),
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
          recentTransition: {
            fromStage: "upcoming",
            toStage: "early_access",
            changedAt: "2026-12-01T00:00:00Z",
          },
        },
      ].map((game) => {
        const correction = corrections[game.id];
        const capValue =
          correction?.onlineCoopMax ??
          correction?.onlineMax ??
          correction?.lanMax ??
          correction?.localMax;
        const promoted =
          Boolean(correction?.multiplayerViaMod) && typeof capValue === "number" && capValue > 1;
        return {
          ...game,
          groupStatus: groupStatus[game.id],
          standingInterest: standingInterest[game.id],
          customTags: customTags[game.id] ?? [],
          freeToPlay: correction?.freeToPlay ?? game.freeToPlay,
          singleCopyFriendsPass:
            correction?.singleCopyFriendsPass ?? game.singleCopyFriendsPass ?? false,
          multiplayerViaMod: correction?.multiplayerViaMod ?? game.multiplayerViaMod ?? false,
          modNote: correction?.modNote,
          singlePlayerOnly: promoted
            ? false
            : (correction?.singlePlayerOnly ?? game.singlePlayerOnly),
          cap:
            capValue != null
              ? {
                  value: capValue,
                  source: "Metadata Correction",
                  kind: correction?.onlineCoopMax ? "co-op" : "multiplayer",
                }
              : game.cap,
        };
      });
    };

    const groupGamesMatch = path.match(/^\/api\/groups\/(\d+)\/games$/);
    if (groupGamesMatch && method === "GET") {
      const params = new URL(url, "http://localhost").searchParams;
      const includeSP = params.get("includeSinglePlayer") === "true";
      const needsInfo = params.get("needsInfo") === "true";
      const q = (params.get("q") ?? "").toLowerCase();
      const status = params.get("status") ?? "";
      const interest = params.get("interest") ?? "";
      const tag = params.get("tag") ?? "";
      const showDismissed = params.get("showDismissed") === "true" || status === "dismissed";
      const games = stubGames()
        .filter((game) => {
          if (needsInfo) {
            return !game.singlePlayerOnly && !game.cap.value && game.groupStatus !== "dismissed";
          }
          return includeSP || !game.singlePlayerOnly;
        })
        .filter((game) => !q || game.name.toLowerCase().includes(q))
        .filter((game) => showDismissed || game.groupStatus !== "dismissed")
        .filter(
          (game) =>
            !status || (status === "unset" ? !game.groupStatus : game.groupStatus === status),
        )
        .filter(
          (game) =>
            !interest ||
            (interest === "unset" ? !game.standingInterest : game.standingInterest === interest),
        )
        .filter((game) => !tag || (game.customTags ?? []).includes(tag));
      return jsonResponse(games);
    }

    const sessionFinderMatch = path.match(/^\/api\/groups\/(\d+)\/session-finder$/);
    if (sessionFinderMatch && method === "GET") {
      const params = new URL(url, "http://localhost").searchParams;
      const group = findGroup(Number(sessionFinderMatch[1]));
      const memberIds = (params.get("memberIds") ?? "")
        .split(",")
        .map((value) => Number(value))
        .filter((value) => value > 0);
      const roster =
        memberIds.length > 0 ? memberIds : (group?.members ?? []).map((member) => member.id);
      const playerCount = Number(params.get("playerCount") || roster.length);
      const mode = params.get("mode") || "any";
      const ownership = params.get("ownership") || "any";
      const statuses = (params.get("statuses") ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      const tags = (params.get("tags") ?? "")
        .split(",")
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      const includeUnknown = params.get("includeUnknownPlayerCount") === "true";
      const showDismissedFinder =
        params.get("showDismissed") === "true" || statuses.includes("dismissed");
      const excludePlaying = params.get("excludePlaying") === "true";
      const excludePlayed = params.get("excludePlayed") === "true";
      const games = stubGames()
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
          return {
            ...game,
            rosterSize: roster.length,
            rosterOwnerCount,
            rosterCoverage,
            keenCount: game.standingInterest === "keen" ? 1 : 0,
            passCount: game.standingInterest === "pass" ? 1 : 0,
          };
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
          if (left.passCount > 0 !== right.passCount > 0) {
            return left.passCount > 0 ? 1 : -1;
          }
          if (left.keenCount !== right.keenCount) {
            return right.keenCount - left.keenCount;
          }
          return right.rosterCoverage - left.rosterCoverage;
        })
        .map((game, index) => ({ ...game, rank: index + 1 }));
      return jsonResponse(games);
    }

    if (path.match(/^\/api\/groups\/(\d+)\/upcoming$/) && method === "GET") {
      return jsonResponse(
        stubGames().filter((game) => {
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
        }),
      );
    }

    const groupGameMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)$/);
    if (groupGameMatch && method === "GET") {
      const gameId = Number(groupGameMatch[2]);
      const listed = stubGames().find((game) => game.id === gameId);
      const manual = (manualOwned[currentUser.id] ?? new Set()).has(gameId);
      return jsonResponse({
        ...(listed ?? {
          id: gameId,
          name: "HELLDIVERS 2",
          coverUrl: "",
          releaseStage: "released",
          tags: ["TPS"],
          owners: [{ userId: 1, displayName: "Ada" }],
          ownerCount: 1,
          singlePlayerOnly: false,
          freeToPlay: false,
          cap: { value: 4, source: "PCGamingWiki", kind: "co-op" },
          modes: ["coop"],
          enrichmentStatus: "ok",
          ownedByMe: true,
          customTags: [],
        }),
        manualOwnedByMe: manual,
        attribution: { cap: listed?.cap.source ?? "PCGamingWiki" },
        correction: corrections[gameId],
        sources: [
          {
            source: "PCGamingWiki",
            record: {
              onlineCoopMax: 4,
              modes: ["coop"],
              tags: ["TPS"],
              releaseStage: listed?.releaseStage ?? "released",
              freeToPlay: false,
            },
          },
          { source: "IGDB", record: { onlineCoopMax: 0, releaseStage: "released" } },
          { source: "Steam Store", record: { releaseStage: "released" } },
        ],
      });
    }

    const statusMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/status$/);
    if (statusMatch && method === "PATCH") {
      const gameId = Number(statusMatch[2]);
      const body = JSON.parse(raw || "{}") as { status?: string | null };
      groupStatus[gameId] = body.status ?? undefined;
      const listed = stubGames().find((game) => game.id === gameId);
      return jsonResponse({ ...listed, attribution: {}, sources: [] });
    }

    const interestMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/interest$/);
    if (interestMatch && method === "PATCH") {
      const gameId = Number(interestMatch[2]);
      const body = JSON.parse(raw || "{}") as { interest?: string | null };
      standingInterest[gameId] = body.interest ?? undefined;
      const listed = stubGames().find((game) => game.id === gameId);
      return jsonResponse({ ...listed, attribution: {}, sources: [] });
    }

    const addTagMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/tags$/);
    if (addTagMatch && method === "POST") {
      const gameId = Number(addTagMatch[2]);
      const body = JSON.parse(raw || "{}") as { tag?: string };
      const tag = (body.tag ?? "").trim().toLowerCase();
      customTags[gameId] = [...new Set([...(customTags[gameId] ?? []), tag])];
      const listed = stubGames().find((game) => game.id === gameId);
      return jsonResponse({ ...listed, attribution: {}, sources: [] }, 201);
    }

    const removeTagMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/tags\/([^/]+)$/);
    if (removeTagMatch && method === "DELETE") {
      const gameId = Number(removeTagMatch[2]);
      const tag = decodeURIComponent(removeTagMatch[3] ?? "");
      customTags[gameId] = (customTags[gameId] ?? []).filter((item) => item !== tag);
      return new Response(null, { status: 204 });
    }

    const correctionMatch = path.match(/^\/api\/groups\/(\d+)\/games\/(\d+)\/correction$/);
    if (correctionMatch && (method === "PUT" || method === "DELETE")) {
      const gameId = Number(correctionMatch[2]);
      if (method === "DELETE") {
        delete corrections[gameId];
      } else {
        const body = JSON.parse(raw || "{}") as (typeof corrections)[number];
        corrections[gameId] = {
          ...corrections[gameId],
          ...body,
          updatedByUserId: currentUser.id,
          updatedByDisplayName: currentUser.displayName,
          updatedAt: "2026-12-20T21:00:00Z",
        };
      }
      const listed = stubGames().find((game) => game.id === gameId);
      return jsonResponse({
        ...(listed ?? { id: gameId, name: "HELLDIVERS 2" }),
        attribution: { cap: listed?.cap.source ?? "PCGamingWiki" },
        correction: corrections[gameId],
        sources: [],
      });
    }

    const discoverMatch = path.match(/^\/api\/groups\/(\d+)\/discover$/);
    if (discoverMatch && method === "GET") {
      const params = new URL(url, "http://localhost").searchParams;
      const q = (params.get("q") ?? "").toLowerCase();
      const playerCount = Number(params.get("playerCount") ?? "0");
      const mode = params.get("mode") ?? "";
      const genre = (params.get("genre") ?? "").toLowerCase();
      const stage = params.get("releaseStage") ?? "";
      const hits = [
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
          groupStatus: groupStatus[1],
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
          inGroup: Boolean(groupStatus[20]),
          groupStatus: groupStatus[20],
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
          inGroup: false,
          ownerCount: 0,
        },
      ].filter((hit) => {
        if (q && !hit.name.toLowerCase().includes(q)) {
          return false;
        }
        if (mode && !hit.modes.includes(mode)) {
          return false;
        }
        if (
          genre &&
          ![...hit.genres, ...hit.themes].some((item) => item.toLowerCase().includes(genre))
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
      return jsonResponse(hits);
    }

    const trackMatch = path.match(/^\/api\/groups\/(\d+)\/discover\/track$/);
    if (trackMatch && method === "POST") {
      const body = JSON.parse(raw || "{}") as { igdbId?: number; status?: string };
      if (body.igdbId === 1942 && body.status) {
        groupStatus[20] = body.status;
      }
      return jsonResponse({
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
        groupStatus: body.status,
        customTags: [],
      });
    }

    const refreshMatch = path.match(/^\/api\/games\/(\d+)\/refresh-metadata$/);
    if (refreshMatch && method === "POST") {
      const gameId = Number(refreshMatch[1]);
      return jsonResponse({
        id: gameId,
        name: "HELLDIVERS 2",
        coverUrl: "",
        releaseStage: "released",
        tags: ["TPS"],
        owners: [],
        ownerCount: 0,
        singlePlayerOnly: false,
        freeToPlay: false,
        cap: { value: 4, source: "PCGamingWiki", kind: "co-op" },
        modes: ["coop"],
        enrichmentStatus: "ok",
        ownedByMe: true,
        manualOwnedByMe: false,
        attribution: { cap: "PCGamingWiki" },
        sources: [{ source: "PCGamingWiki", record: { onlineCoopMax: 4 } }],
      });
    }

    const manualMatch = path.match(/^\/api\/me\/ownership\/(\d+)$/);
    if (manualMatch) {
      const gameId = Number(manualMatch[1]);
      const game = knownGames.find((item) => item.gameId === gameId);
      if (!game) {
        return jsonResponse({ title: "Not Found", status: 404, detail: "game not found" }, 404);
      }
      const mSet = manualOwned[currentUser.id] ?? new Set<number>();
      manualOwned[currentUser.id] = mSet;
      if (method === "PUT") {
        mSet.add(gameId);
        const sSet = steamOwned[currentUser.id] ?? new Set<number>();
        const sources = [...(sSet.has(gameId) ? ["steam"] : []), "manual"];
        return jsonResponse({
          gameId: game.gameId,
          steamAppId: game.steamAppId,
          name: game.name,
          sources,
          playtimeMinutes: sSet.has(gameId) ? 120 : 0,
        });
      }
      if (method === "DELETE") {
        mSet.delete(gameId);
        return new Response(null, { status: 204 });
      }
    }

    return jsonResponse({ error: "unexpected", url, path }, 500);
  }) as unknown as typeof fetch;
}

test("generated client exposes typed health and me operations", async () => {
  stubFetch();

  const health = await getHealth();
  expect(health.data?.status).toBe("ok");
  expect(health.data?.db).toBe("ok");

  const me = await getMe();
  expect(me.data).toBeUndefined();
  expect(me.error).toBeDefined();
});

test("signed-out User sees Google and Discord sign-in and the development persona switcher", async () => {
  stubFetch();
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  expect(screen.getByTestId("sign-in-google").getAttribute("href")).toBe("/api/auth/google/start");
  expect(screen.getByTestId("sign-in-discord").getAttribute("href")).toBe(
    "/api/auth/discord/start",
  );
  expect(screen.getByTestId("dev-user-ada")).toBeDefined();
  expect(screen.getByTestId("dev-user-blake")).toBeDefined();
  expect(screen.getByTestId("dev-user-casey")).toBeDefined();
  expect(screen.getByTestId("dev-user-drew")).toBeDefined();
});

test("signed-out User without Google or Discord configured hides unconfigured buttons", async () => {
  stubFetch({ google: false, discord: false });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  expect(screen.queryByTestId("sign-in-google")).toBeNull();
  expect(screen.queryByTestId("sign-in-discord")).toBeNull();
  expect(screen.getByTestId("dev-user-ada")).toBeDefined();
});

test("signed-out User in production does not see the development switcher", async () => {
  stubFetch({ devUsers: false });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  expect(screen.getByTestId("sign-in-google")).toBeDefined();
  expect(screen.queryByTestId("dev-user-ada")).toBeNull();
});

test("dev persona sign-in opens the shell and Profile Settings", async () => {
  stubFetch();
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("dev-user-ada")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("dev-user-ada"));

  await waitFor(() => {
    expect(screen.getByTestId("app-shell")).toBeDefined();
  });
  expect(screen.getByTestId("user-footer").textContent).toContain("Ada");
  expect(screen.getByTestId("nav-session-finder")).toBeDefined();
  expect(screen.getByTestId("nav-games")).toBeDefined();
  expect(screen.getByTestId("nav-upcoming")).toBeDefined();
  expect(screen.getByTestId("nav-discover")).toBeDefined();
  expect(screen.getByTestId("nav-needs-info")).toBeDefined();

  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("profile-settings")).toBeDefined();
  });
  expect(screen.getByTestId("profile-email").textContent).toContain("ada@localhost");
  expect(screen.getByTestId("profile-providers").textContent).toContain("dev");
});

test("sidebar persona switcher changes the signed-in User", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Ada");
  });
  fireEvent.click(screen.getByTestId("sidebar-dev-user-blake"));

  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Blake");
  });
});

test("sign out returns to the sign-in screen", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-out")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("sign-out"));

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
});

test("Group Switcher shows the active Group, switches Groups, and creates a Group", async () => {
  stubFetch({
    signedIn: ada,
    groups: [
      {
        id: 1,
        name: "Dev Group",
        membersCanInvite: false,
        inviteToken: "dev-invite",
        members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
      },
      {
        id: 2,
        name: "Weekend",
        membersCanInvite: false,
        inviteToken: "weekend",
        members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
      },
    ],
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("group-switcher"));
  fireEvent.click(screen.getByTestId("group-option-2"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Weekend");
  });

  fireEvent.click(screen.getByTestId("group-switcher"));
  fireEvent.change(screen.getByTestId("create-group-name"), { target: { value: "Friday Night" } });
  fireEvent.click(screen.getByTestId("create-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Friday Night");
  });
});

test("opening a valid Invite Link previews and joins the Group", async () => {
  window.history.replaceState({}, "", "/invite/dev-invite");
  stubFetch({ signedIn: drew });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("invite-group-name").textContent).toContain("Dev Group");
  });
  await waitFor(() => {
    expect(screen.getByTestId("invite-joined").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("invite-open-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
  });
});

test("rotated Invite Link is rejected clearly", async () => {
  window.history.replaceState({}, "", "/invite/old-token");
  stubFetch({ signedIn: drew });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("invite-error")).toBeDefined();
  });
  expect(screen.getByTestId("invite-error").textContent).toContain("invalid or has been rotated");
  fireEvent.click(screen.getByTestId("invite-dismiss"));
  await waitFor(() => {
    expect(screen.getByTestId("app-shell")).toBeDefined();
  });
});

test("Owner Group Settings can rotate the Invite Link, toggle Member invites, and promote a Member", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("group-settings")).toBeDefined();
  });
  expect(screen.getByTestId("invite-link").textContent).toContain("/invite/dev-invite");

  fireEvent.click(screen.getByTestId("rotate-invite"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link").textContent).toContain("/invite/dev-invite-rotated");
  });

  fireEvent.click(screen.getByTestId("members-can-invite"));
  fireEvent.click(screen.getByTestId("promote-member-2"));
  await waitFor(() => {
    expect(screen.getByTestId("member-role-2").textContent).toContain("Owner");
  });

  fireEvent.change(screen.getByTestId("group-name"), { target: { value: "Renamed Group" } });
  fireEvent.click(screen.getByTestId("rename-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Renamed Group");
  });

  fireEvent.click(screen.getByTestId("demote-member-2"));
  await waitFor(() => {
    expect(screen.getByTestId("member-role-2").textContent).toContain("Member");
  });

  fireEvent.click(screen.getByTestId("remove-member-3"));
  await waitFor(() => {
    expect(screen.queryByTestId("member-3")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("delete-group"));
  fireEvent.click(screen.getByTestId("confirm-delete-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-settings-empty")).toBeDefined();
  });
});

test("Member can leave a Group from Group Settings", async () => {
  stubFetch({ signedIn: blake });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("leave-group")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("leave-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-settings-empty")).toBeDefined();
  });
});

test("sole Owner cannot leave the Group", async () => {
  stubFetch({
    signedIn: ada,
    groups: [
      {
        id: 1,
        name: "Solo",
        membersCanInvite: false,
        inviteToken: "solo",
        members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
      },
    ],
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Solo");
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("leave-group")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("leave-group"));
  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toContain("last Owner");
  });
});

test("Profile Settings connects Steam, updates sidebar footer, enforces cooldown, and refreshes via Sync now", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("footer-steam-status").textContent).toContain("Steam not connected");
  });

  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("steam-sync-status").textContent).toContain("Not connected");
  });

  fireEvent.click(screen.getByTestId("connect-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("steam-external-id").textContent).toBe("76561198000000001");
  });
  expect(screen.getByTestId("steam-sync-status").textContent).toContain("2 Games");
  expect(screen.getByTestId("steam-last-synced").textContent?.length).toBeGreaterThan(0);
  expect(screen.getByTestId("footer-steam-status").textContent).toContain("Steam synced");
  expect(screen.getByTestId("footer-steam-synced-at")).toBeDefined();
  expect(screen.getByTestId("steam-cooldown")).toBeDefined();
  expect(screen.getByTestId("sync-steam").hasAttribute("disabled")).toBe(true);
});

test("Sync now refreshes Steam Ownership once cooldown expires", async () => {
  const pastSync = new Date(Date.now() - 20 * 60_000).toISOString();
  const pastNext = new Date(Date.now() - 10 * 60_000).toISOString();
  stubFetch({
    signedIn: ada,
    initialSteam: {
      1: {
        externalId: "76561198000000001",
        displayName: "Ada",
        lastSyncedAt: pastSync,
        lastSyncStatus: "ok",
        privacyWarning: false,
        nextSyncAt: pastNext,
      },
    },
    initialSteamOwnership: { 1: [1] },
    onSyncGames: [1, 2, 3],
  });
  window.history.replaceState({}, "", "/?view=settings");
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("steam-sync-status").textContent).toContain("1 Game");
  });
  expect(screen.getByTestId("sync-steam").hasAttribute("disabled")).toBe(false);

  fireEvent.click(screen.getByTestId("sync-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("steam-sync-status").textContent).toContain("3 Games");
  });
  expect(screen.getByTestId("steam-cooldown")).toBeDefined();
});

test("Private Steam library shows actionable warning in Profile Settings and sidebar footer", async () => {
  stubFetch({ signedIn: casey });
  window.history.replaceState({}, "", "/?view=settings");
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("connect-steam"));

  await waitFor(() => {
    expect(screen.getByTestId("steam-privacy-warning")).toBeDefined();
  });
  expect(screen.getByTestId("steam-privacy-warning").textContent).toContain("Game details");
  expect(screen.getByTestId("steam-privacy-warning").textContent).toContain("Public");
  expect(screen.getByTestId("footer-steam-warning")).toBeDefined();

  // Manual Ownership fallback works while library is private.
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-1"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Manual");
  });
});

test("Manual Ownership can be added/removed and survives Steam unlinking", async () => {
  stubFetch({ signedIn: ada });
  window.history.replaceState({}, "", "/?view=settings");
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("connect-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Steam");
  });

  // Mark manual Ownership on Game 1 (also owned on Steam) and Game 3 (non-Steam copy).
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-1"));
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-3"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Manual");
    expect(screen.getByTestId("ownership-sources-3").textContent).toContain("Manual");
  });

  // Add and remove manual Ownership on Game 2 while keeping its Steam Ownership.
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-2"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-2").textContent).toContain("Manual");
  });
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-2"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-2").textContent).not.toContain("Manual");
    expect(screen.getByTestId("ownership-sources-2").textContent).toContain("Steam");
  });

  // Unlink Steam: removes Steam Ownership on Games 1 and 2, preserves Manual Ownership on Games 1 and 3.
  fireEvent.click(screen.getByTestId("unlink-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  expect(screen.getByTestId("footer-steam-status").textContent).toContain("Steam not connected");
  expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Manual");
  expect(screen.getByTestId("ownership-sources-1").textContent).not.toContain("Steam");
  expect(screen.getByTestId("ownership-sources-2").textContent).not.toContain("Steam");
  expect(screen.getByTestId("ownership-sources-3").textContent).toContain("Manual");
});

test("Profile Settings lists every known Game for manual Ownership", async () => {
  stubFetch({
    signedIn: ada,
    extraKnownGames: Array.from({ length: 50 }, (_, index) => ({
      gameId: index + 4,
      steamAppId: 1000 + index,
      name: `Catalog Game ${index + 4}`,
    })),
  });
  window.history.replaceState({}, "", "/?view=settings");
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("ownership-game-53")).toBeDefined();
  });
  expect(screen.getByTestId("manual-ownership-toggle-53")).toBeDefined();
});

test("Sync now re-enables when the Steam cooldown ends", async () => {
  const nextSyncAt = new Date(Date.now() + 250).toISOString();
  stubFetch({
    signedIn: ada,
    initialSteam: {
      1: {
        externalId: "76561198000000001",
        displayName: "Ada",
        lastSyncedAt: new Date().toISOString(),
        lastSyncStatus: "ok",
        privacyWarning: false,
        nextSyncAt,
      },
    },
    initialSteamOwnership: { 1: [1] },
  });
  window.history.replaceState({}, "", "/?view=settings");
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sync-steam").hasAttribute("disabled")).toBe(true);
  });
  await waitFor(() => {
    expect(screen.getByTestId("sync-steam").hasAttribute("disabled")).toBe(false);
  });
});

test("Production Profile Settings links Connect Steam to the OpenID start endpoint", async () => {
  stubFetch({ signedIn: ada, devUsers: false, steamConfigured: true });
  window.history.replaceState({}, "", "/?view=settings");
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  expect(screen.getByTestId("connect-steam").getAttribute("href")).toBe(
    "/api/platform/steam/start",
  );
});

test("Profile Settings shows linked login providers and offers Link actions only for unlinked providers", async () => {
  stubFetch({
    signedIn: {
      id: 1,
      email: "ada@work.example",
      displayName: "Ada",
      providers: ["google"],
    },
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-settings")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-settings"));

  await waitFor(() => {
    expect(screen.getByTestId("profile-settings")).toBeDefined();
  });
  expect(screen.getByTestId("linked-provider-google")).toBeDefined();
  expect(screen.queryByTestId("link-provider-google")).toBeNull();

  const linkDiscord = screen.getByTestId("link-provider-discord");
  expect(linkDiscord.getAttribute("href")).toBe("/api/auth/discord/link");
  expect(linkDiscord.textContent).toContain("Link Discord");
});

test("Profile Settings offers Link Google when Discord is the only linked provider", async () => {
  stubFetch({
    signedIn: {
      id: 1,
      email: "ada@work.example",
      displayName: "Ada",
      providers: ["discord"],
    },
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-settings")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-settings"));

  await waitFor(() => {
    expect(screen.getByTestId("profile-settings")).toBeDefined();
  });
  expect(screen.getByTestId("linked-provider-discord")).toBeDefined();
  expect(screen.queryByTestId("link-provider-discord")).toBeNull();

  const linkGoogle = screen.getByTestId("link-provider-google");
  expect(linkGoogle.getAttribute("href")).toBe("/api/auth/google/link");
  expect(linkGoogle.textContent).toContain("Link Google");
});

test("returning from successful provider link opens Profile Settings and shows newly linked provider", async () => {
  window.history.replaceState({}, "", "/?view=settings&linked=discord");
  stubFetch({
    signedIn: {
      id: 1,
      email: "ada@work.example",
      displayName: "Ada",
      providers: ["discord", "google"],
    },
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("profile-settings")).toBeDefined();
  });
  expect(screen.getByTestId("linked-provider-google")).toBeDefined();
  expect(screen.getByTestId("linked-provider-discord")).toBeDefined();
  expect(screen.queryByTestId("link-provider-google")).toBeNull();
  expect(screen.queryByTestId("link-provider-discord")).toBeNull();
  expect(screen.getByTestId("profile-link-status").textContent).toContain("Discord");
  expect(window.location.search).toBe("");
});

test("Games view hides single-player Games, reveals them on toggle, and opens provenance", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-games")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("games-list")).toBeDefined();
  });
  expect(screen.getByTestId("game-row-1").textContent).toContain("HELLDIVERS 2");
  expect(screen.getByTestId("game-cap-1").textContent).toContain("PCGamingWiki");
  expect(screen.queryByTestId("game-row-8")).toBeNull();

  fireEvent.click(screen.getByTestId("show-single-player"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-8")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
  });
  expect(screen.getByTestId("game-source-PCGamingWiki").textContent).toContain("PCGamingWiki");
  expect(screen.getByTestId("game-source-PCGamingWiki").textContent).toContain("co-op 4");
  expect(screen.getByTestId("game-source-PCGamingWiki").textContent).toContain("coop");
  expect(screen.getByTestId("game-detail-ownership")).toBeDefined();
  fireEvent.click(screen.getByTestId("refresh-metadata"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-cap").textContent).toContain("PCGamingWiki");
  });
});

test("Games view curates Group Status, Standing Interest, and Custom Tags with filters", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-games")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("group-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Backlog");
  });
  fireEvent.click(screen.getByTestId("standing-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Keen");
  });
  fireEvent.change(screen.getByTestId("custom-tag-input"), { target: { value: "optional-pvp" } });
  fireEvent.click(screen.getByTestId("custom-tag-add"));
  await waitFor(() => {
    expect(screen.getByTestId("custom-tag-optional-pvp")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Backlog");
  });
  fireEvent.click(screen.getByTestId("filter-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("filter-interest-keen"));
  fireEvent.click(screen.getByTestId("filter-tag-optional-pvp"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("game-row-9")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("filter-status-all"));
  fireEvent.click(screen.getByTestId("filter-interest-all"));
  fireEvent.click(screen.getByTestId("filter-tag-all"));
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("group-status-unset")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("group-status-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Unset");
  });
  fireEvent.click(screen.getByTestId("standing-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Unset");
  });
  fireEvent.click(screen.getByTestId("custom-tag-optional-pvp"));
  await waitFor(() => {
    expect(screen.queryByTestId("custom-tag-optional-pvp")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("group-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Backlog");
  });
  fireEvent.click(screen.getByTestId("group-status-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Dismissed");
  });
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.queryByTestId("game-row-1")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("show-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Dismissed");
  });
});

test("Upcoming and Early Access view lists Watching and pre-1.0 Games with dates and transitions", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-upcoming")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-upcoming"));
  await waitFor(() => {
    expect(screen.getByTestId("view-upcoming")).toBeDefined();
  });
  expect(screen.queryByTestId("upcoming-row-9")).toBeNull();
  expect(screen.queryByTestId("upcoming-row-1")).toBeNull();

  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-9"));
  await waitFor(() => {
    expect(screen.getByTestId("group-status-backlog")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("group-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Backlog");
  });
  fireEvent.click(screen.getByTestId("nav-upcoming"));
  await waitFor(() => {
    expect(screen.getByTestId("upcoming-row-9").textContent).toContain("Starminer");
  });
  expect(screen.getByTestId("upcoming-date-9").textContent).toContain("2027-06-01");
  expect(screen.getByTestId("upcoming-transition-9").textContent).toContain("Upcoming");
  expect(screen.getByTestId("upcoming-transition-9").textContent).toContain("Early Access");

  fireEvent.click(screen.getByTestId("upcoming-row-9"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("Starminer");
  });
  expect(window.location.pathname).toBe("/groups/1/games/9");
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("group-status-watching")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("group-status-watching"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Watching");
  });
  fireEvent.click(screen.getByTestId("nav-upcoming"));
  await waitFor(() => {
    expect(screen.getByTestId("upcoming-row-1").textContent).toContain("Watching");
  });
});

test("Discover searches IGDB with filters, annotates Group pool rows, and Tracks a Game", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-discover")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-discover"));
  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });

  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "helldivers" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-119133").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("discover-in-group-119133").textContent).toContain("In Group");
  expect(screen.getByTestId("discover-owned-119133").textContent).toContain("Owned by 2");

  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "among" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-1942").textContent).toContain("Among Us");
  });
  expect(screen.queryByTestId("discover-in-group-1942")).toBeNull();
  fireEvent.click(screen.getByTestId("discover-track-watching-1942"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-in-group-1942").textContent).toContain("Watching");
  });
  fireEvent.click(screen.getByTestId("discover-track-backlog-1942"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-in-group-1942").textContent).toContain("Backlog");
  });

  fireEvent.click(screen.getByTestId("discover-mode-coop"));
  fireEvent.change(screen.getByTestId("discover-player-count"), { target: { value: "4" } });
  fireEvent.change(screen.getByTestId("discover-genre"), { target: { value: "Shooter" } });
  fireEvent.click(screen.getByTestId("discover-stage-released"));
  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-119133")).toBeDefined();
  });
  expect(screen.queryByTestId("discover-row-1942")).toBeNull();
});

test("returning from cross-User link conflict opens Profile Settings with a clear error alert", async () => {
  window.history.replaceState({}, "", "/?view=settings&link_error=conflict&provider=discord");
  stubFetch({
    signedIn: {
      id: 2,
      email: "blake@work.example",
      displayName: "Blake",
      providers: ["google"],
    },
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("profile-settings")).toBeDefined();
  });
  const alert = screen.getByTestId("profile-link-error");
  expect(alert.textContent).toContain("Discord");
  expect(alert.textContent).toContain("already linked to another User");
  expect(window.location.search).toBe("");
});

async function openGroupSettings() {
  render(<App />);
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("group-settings")).toBeDefined();
  });
}

test("Group Settings shows the Invite Link as a new-tab link with a copy control", async () => {
  stubFetch({ signedIn: ada });
  await openGroupSettings();

  const link = screen.getByTestId("invite-link");
  expect(link.tagName).toBe("A");
  expect(link.getAttribute("href")).toContain("/invite/dev-invite");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel") ?? "").toContain("noopener");
  expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copy Invite Link");
});

test("Copy Invite Link writes the full URL and shows Invite Link copied", async () => {
  stubFetch({ signedIn: ada });
  const written: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        written.push(value);
      },
    },
  });
  await openGroupSettings();

  const href = screen.getByTestId("invite-link").getAttribute("href") ?? "";
  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link-status").textContent).toBe("Invite Link copied");
  });
  expect(written).toEqual([href]);
  expect(href).toContain("/invite/dev-invite");
  expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copied");
  await waitFor(
    () => {
      expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copy Invite Link");
    },
    { timeout: 2500 },
  );
});

test("failed Copy Invite Link tells the Member to copy the link manually", async () => {
  stubFetch({ signedIn: ada });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {
        throw new Error("denied");
      },
    },
  });
  await openGroupSettings();

  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link-status").textContent).toBe(
      "Could not copy Invite Link. Copy it manually from the link above.",
    );
  });
  expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copy Invite Link");
  expect(screen.getByTestId("copy-invite-link").textContent).not.toContain("Copied");
});

test("rotating the Invite Link clears Copied from the copy control", async () => {
  stubFetch({ signedIn: ada });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => undefined,
    },
  });
  await openGroupSettings();

  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copied");
  });
  fireEvent.click(screen.getByTestId("rotate-invite"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link").textContent).toContain("/invite/dev-invite-rotated");
  });
  expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copy Invite Link");
  expect(screen.getByTestId("copy-invite-link").textContent).not.toContain("Copied");
});

test("a changed Group name that saves shows Group renamed", async () => {
  stubFetch({ signedIn: ada });
  await openGroupSettings();

  fireEvent.change(screen.getByTestId("group-name"), { target: { value: "Renamed Group" } });
  fireEvent.click(screen.getByTestId("rename-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Renamed Group");
  });
  expect(screen.getByTestId("rename-status").textContent).toBe("Group renamed");
});

test("Rename with an unchanged Group name does nothing", async () => {
  stubFetch({ signedIn: ada });
  await openGroupSettings();

  fireEvent.click(screen.getByTestId("rename-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-name")).toBeDefined();
  });
  expect(screen.queryByTestId("rename-status")).toBeNull();
  expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
});

test("Delete Group asks for confirmation and does not delete until confirmed", async () => {
  stubFetch({ signedIn: ada });
  await openGroupSettings();

  expect(screen.getByTestId("delete-group").className).toContain("danger");
  fireEvent.click(screen.getByTestId("delete-group"));
  expect(screen.getByTestId("delete-group-confirm").textContent).toContain(
    "Delete this Group? This cannot be undone.",
  );
  expect(screen.getByTestId("cancel-delete-group")).toBeDefined();
  expect(document.activeElement).toBe(screen.getByTestId("cancel-delete-group"));
  expect(screen.getByTestId("group-settings")).toBeDefined();
  expect(screen.queryByTestId("group-settings-empty")).toBeNull();

  fireEvent.click(screen.getByTestId("cancel-delete-group"));
  expect(screen.queryByTestId("delete-group-confirm")).toBeNull();
  expect(screen.getByTestId("delete-group")).toBeDefined();
  expect(screen.getByTestId("group-settings")).toBeDefined();

  fireEvent.click(screen.getByTestId("delete-group"));
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByTestId("delete-group-confirm")).toBeNull();
  });
  expect(screen.getByTestId("group-settings")).toBeDefined();

  fireEvent.click(screen.getByTestId("delete-group"));
  fireEvent.click(screen.getByTestId("confirm-delete-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-settings-empty")).toBeDefined();
  });
});

test("a Member who can retrieve the Invite Link can copy it", async () => {
  stubFetch({
    signedIn: blake,
    groups: [
      {
        id: 1,
        name: "Dev Group",
        membersCanInvite: true,
        inviteToken: "dev-invite",
        members: [
          { id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" },
          { id: 2, email: "blake@localhost", displayName: "Blake", role: "member" },
        ],
      },
    ],
  });
  await openGroupSettings();

  expect(screen.getByTestId("invite-link").getAttribute("href")).toContain("/invite/dev-invite");
  expect(screen.getByTestId("copy-invite-link")).toBeDefined();
  expect(screen.queryByTestId("delete-group")).toBeNull();
});

test("deleting one Group does not leave confirmation open on the next Group", async () => {
  stubFetch({
    signedIn: ada,
    groups: [
      {
        id: 1,
        name: "Dev Group",
        membersCanInvite: false,
        inviteToken: "dev-invite",
        members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
      },
      {
        id: 2,
        name: "Weekend",
        membersCanInvite: false,
        inviteToken: "weekend",
        members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
      },
    ],
  });
  await openGroupSettings();

  fireEvent.click(screen.getByTestId("delete-group"));
  fireEvent.click(screen.getByTestId("confirm-delete-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Weekend");
  });
  expect(screen.queryByTestId("delete-group-confirm")).toBeNull();
  expect(screen.getByTestId("delete-group")).toBeDefined();
  expect(screen.getByTestId("group-settings")).toBeDefined();
});

test("a shared Game URL opens the same Game detail as the Games list", async () => {
  window.history.replaceState({}, "", "/groups/1/games/1");
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("view-games")).toBeDefined();
  expect(window.location.pathname).toBe("/groups/1/games/1");
});

test("Standing Interest chips distinguish Keen, Okay, and Pass", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-games")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("standing-interest-keen")).toBeDefined();
  });
  expect(screen.getByTestId("standing-interest-keen").className).toContain("interest-keen");
  expect(screen.getByTestId("standing-interest-okay").className).toContain("interest-okay");
  expect(screen.getByTestId("standing-interest-pass").className).toContain("interest-pass");
  expect(window.location.pathname).toBe("/groups/1/games/1");
});

function decorativeIconsHidden(root: HTMLElement) {
  for (const icon of root.querySelectorAll("svg")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
}

test("sidebar nav keeps labeled views beside decorative icons", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-session-finder")).toBeDefined();
  });
  expect(screen.getByTestId("nav-session-finder").textContent).toContain("Session Finder");
  expect(screen.getByTestId("nav-games").textContent).toContain("Games");
  expect(screen.getByTestId("nav-upcoming").textContent).toContain("Upcoming & Early Access");
  expect(screen.getByTestId("nav-discover").textContent).toContain("Discover");
  expect(screen.getByTestId("nav-needs-info").textContent).toContain("Needs Info");
  expect(screen.getByTestId("nav-settings").textContent).toContain("Settings");
  decorativeIconsHidden(screen.getByTestId("sidebar"));
  expect(screen.getByTestId("sidebar").querySelectorAll("svg").length).toBeGreaterThan(0);
  expect(screen.getByTestId("nav-toggle").getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByTestId("nav-toggle"));
  expect(screen.getByTestId("app-shell").className).toContain("nav-open");
  expect(screen.getByTestId("nav-toggle").getAttribute("aria-expanded")).toBe("true");
});

test("Group Settings and Profile Settings share the wide card and split Group layout", async () => {
  stubFetch({ signedIn: ada });
  await openGroupSettings();

  expect(screen.getByTestId("group-settings").className).toContain("wide");
  expect(screen.getByTestId("profile-settings").className).toContain("wide");
  expect(
    screen.getByTestId("group-settings").querySelector(".group-settings-split"),
  ).not.toBeNull();
  expect(screen.getByTestId("group-settings").querySelector(".settings-main")).not.toBeNull();
  expect(screen.getByTestId("group-settings").querySelector(".settings-side")).not.toBeNull();
  expect(screen.getByTestId("settings-main-identity")).toBeDefined();
  expect(screen.getByTestId("member-list")).toBeDefined();
  expect(screen.getByTestId("rename-group").textContent).toContain("Rename");
  expect(screen.getByTestId("rotate-invite").textContent).toContain("Rotate Invite Link");
  expect(screen.getByTestId("promote-member-2").textContent).toContain("Promote to Owner");
  expect(screen.getByTestId("delete-group").textContent).toContain("Delete Group");
  expect(screen.getByTestId("leave-group").textContent).toContain("Leave Group");
  expect(screen.getByTestId("members-can-invite").querySelector("svg")).toBeNull();
  expect(screen.getByTestId("sign-out").querySelector("svg")).toBeNull();
  decorativeIconsHidden(screen.getByTestId("group-settings"));
});

test("empty Group Settings uses the wide card", async () => {
  stubFetch({ signedIn: ada, groups: [] });
  render(<App />);
  await waitFor(() => {
    expect(screen.getByTestId("nav-settings")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("group-settings-empty")).toBeDefined();
  });
  expect(screen.getByTestId("group-settings-empty").className).toContain("wide");
  expect(screen.getByTestId("profile-settings").className).toContain("wide");
});

test("Games and Profile search fields keep placeholders and a decorative leading icon", async () => {
  stubFetch({
    signedIn: ada,
    initialSteam: {
      1: {
        externalId: "76561198000000001",
        displayName: "Ada",
        lastSyncedAt: new Date().toISOString(),
        lastSyncStatus: "ok",
        privacyWarning: false,
      },
    },
    initialSteamOwnership: { 1: [1] },
  });
  render(<App />);
  await waitFor(() => {
    expect(screen.getByTestId("nav-games")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("games-search")).toBeDefined();
  });
  const gamesSearch = screen.getByTestId("games-search");
  expect(gamesSearch.getAttribute("placeholder")).toBe("Search Games…");
  const gamesField = gamesSearch.parentElement;
  expect(gamesField?.querySelector("svg[aria-hidden='true']")).not.toBeNull();
  expect(screen.getByTestId("filter-status-all").querySelector("svg")).toBeNull();
  expect(screen.getByTestId("show-single-player").querySelector("svg")).toBeNull();

  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-search")).toBeDefined();
  });
  const ownershipSearch = screen.getByTestId("ownership-search");
  expect(ownershipSearch.getAttribute("placeholder")).toBe("Filter known Games…");
  expect(ownershipSearch.parentElement?.querySelector("svg[aria-hidden='true']")).not.toBeNull();
  expect(screen.getByTestId("sync-steam").textContent).toContain("Sync now");
});

test("Game detail saves and resets a Metadata Correction", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-games")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
  });

  fireEvent.change(screen.getByTestId("correction-online-max"), { target: { value: "6" } });
  fireEvent.click(screen.getByTestId("correction-free-to-play"));
  fireEvent.click(screen.getByTestId("correction-friends-pass"));
  fireEvent.click(screen.getByTestId("save-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-cap").textContent).toContain("Metadata Correction");
  });
  expect(screen.getByTestId("game-detail-cap").textContent).toContain("6");
  expect(screen.getByTestId("correction-audit").textContent).toContain("Ada");
  expect(screen.getByTestId("badge-free-to-play")).toBeDefined();
  expect(screen.getByTestId("badge-friends-pass")).toBeDefined();

  fireEvent.click(screen.getByTestId("reset-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-cap").textContent).toContain("PCGamingWiki");
  });
  expect(screen.queryByTestId("correction-audit")).toBeNull();
});

test("Needs Info backfills missing player caps and shows the sidebar count", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-needs-info")).toBeDefined();
  });
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });

  fireEvent.click(screen.getByTestId("nav-needs-info"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  expect(screen.queryByTestId("needs-info-row-1")).toBeNull();
  expect(screen.queryByTestId("needs-info-row-8")).toBeNull();

  fireEvent.change(screen.getByTestId("needs-info-online-max-4"), { target: { value: "4" } });
  fireEvent.click(screen.getByTestId("needs-info-save-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
  });
  expect(screen.getByTestId("needs-info-count").textContent).toBe("0");
});

test("Needs Info can mark a Game single-player and drop it from the queue", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-needs-info")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-needs-info"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("needs-info-single-player-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
  });
  expect(screen.getByTestId("needs-info-count").textContent).toBe("0");
});

test("Show single-player games lets a Member promote a Game with a mod correction", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-games")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("show-single-player")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("show-single-player"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-8")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-8"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("correction-multiplayer-via-mod"));
  fireEvent.change(screen.getByTestId("correction-online-coop-max"), { target: { value: "4" } });
  fireEvent.change(screen.getByTestId("correction-mod-note"), { target: { value: "Nitrox" } });
  fireEvent.click(screen.getByTestId("save-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("badge-mod")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-detail-back"));
  fireEvent.click(screen.getByTestId("show-single-player"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-8")).toBeDefined();
  });
  expect(screen.getByTestId("game-row-8").textContent).toContain("Mod");
});

test("Session Finder is the default landing view with roster pills and ranked candidates", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
    expect(screen.getByTestId("session-finder-list")).toBeDefined();
  });
  expect(screen.getByTestId("session-roster").textContent).toContain("Ada");
  expect(screen.getByTestId("session-roster").textContent).toContain("Blake");
  expect(screen.getByTestId("session-player-count").textContent).toContain("3");
  expect(screen.getByTestId("session-row-1").textContent).toContain("HELLDIVERS 2");
  expect(screen.getByTestId("session-rank-1").textContent).toContain("1");
  expect(screen.getByTestId("session-cap-1").textContent).toContain("PCGamingWiki");
  expect(screen.getByTestId("session-coverage-1").textContent).toContain("2/3");
  expect(screen.queryByTestId("session-row-8")).toBeNull();
  expect(screen.queryByTestId("session-row-4")).toBeNull();
});

test("Session Finder roster pills and composable filters update the candidate list", async () => {
  stubFetch({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("roster-member-3"));
  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("2");
  });
  expect(screen.getByTestId("session-coverage-1").textContent).toContain("2/2");

  fireEvent.change(screen.getByTestId("session-player-count-override"), { target: { value: "5" } });
  await waitFor(() => {
    expect(screen.queryByTestId("session-row-1")).toBeNull();
  });
  fireEvent.change(screen.getByTestId("session-player-count-override"), { target: { value: "" } });
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("session-mode-pvp"));
  await waitFor(() => {
    expect(screen.queryByTestId("session-row-1")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("session-mode-any"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("session-ownership-everyone"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-ownership-any"));
  fireEvent.click(screen.getByTestId("session-include-unknown"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-4")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("session-mode-singleplayer"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-8")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-mode-any"));
  await waitFor(() => {
    expect(screen.queryByTestId("session-row-8")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("session-tag-TPS"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.queryByTestId("session-row-9")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("session-tag-TPS"));
  fireEvent.click(screen.getByTestId("session-include-unknown"));
  fireEvent.click(screen.getByTestId("session-mode-coop"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.queryByTestId("session-row-4")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("session-mode-any"));
  fireEvent.click(screen.getByTestId("session-ownership-at_most_one_missing"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.getByTestId("session-row-9")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-ownership-any"));

  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("group-status-playing")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("group-status-playing"));
  fireEvent.change(screen.getByTestId("custom-tag-input"), { target: { value: "short-session" } });
  fireEvent.click(screen.getByTestId("custom-tag-add"));
  await waitFor(() => {
    expect(screen.getByTestId("custom-tag-short-session")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-9"));
  await waitFor(() => {
    expect(screen.getByTestId("group-status-dismissed")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("group-status-dismissed"));
  fireEvent.click(screen.getByTestId("nav-session-finder"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("session-status-playing"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.queryByTestId("session-row-9")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("session-status-playing"));
  fireEvent.click(screen.getByTestId("session-exclude-playing"));
  await waitFor(() => {
    expect(screen.queryByTestId("session-row-1")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("session-exclude-played"));
  fireEvent.click(screen.getByTestId("session-exclude-played"));
  fireEvent.click(screen.getByTestId("session-exclude-playing"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.queryByTestId("session-row-9")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("session-show-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-9")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-tag-short-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.queryByTestId("session-row-9")).toBeNull();
  });
});
