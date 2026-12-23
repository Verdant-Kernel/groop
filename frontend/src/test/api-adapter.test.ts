import { afterEach, expect, test } from "bun:test";
import { errorDetail, setOrClearGroupGameStatus, setOrClearStandingInterest } from "../api/client";
import { client } from "../api/client";
import {
  addGroupGameTag,
  devLogin,
  getGroupGame,
  getHealth,
  getMe,
  listGroupGames,
  listSessionFinder,
  refreshGameMetadata,
  syncSteam,
  upsertMetadataCorrection,
} from "../api/gen/sdk.gen";
import { ada, blake, installTestApiAdapter, type InstalledTestApiAdapter } from "./api-adapter";

let adapter: InstalledTestApiAdapter | undefined;

afterEach(() => {
  adapter?.restore();
  adapter = undefined;
});

const twoGroups = [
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
];

test("schema-typed adapter serves health, unauthenticated me, and devLogin", async () => {
  adapter = installTestApiAdapter();

  const health = await getHealth();
  expect(health.data?.status).toBe("ok");
  expect(health.data?.db).toBe("ok");

  const me = await getMe();
  expect(me.data).toBeUndefined();
  expect(me.error).toBeDefined();

  const login = await devLogin({ body: { subject: "ada" } });
  expect(login.data?.displayName).toBe("Ada");
  expect(login.data?.id).toBe(1);

  const signedIn = await getMe();
  expect(signedIn.data?.email).toBe("ada@localhost");
});

test("Group Status, Standing Interest, and Custom Tags stay isolated per Group", async () => {
  adapter = installTestApiAdapter({ signedIn: ada, groups: twoGroups });

  const status = await setOrClearGroupGameStatus(1, 1, "playing");
  expect(status.data?.groupStatus).toBe("playing");
  expect(status.data?.attribution).toBeDefined();
  expect(status.data?.sources).toBeDefined();

  const interest = await setOrClearStandingInterest(1, 1, "keen");
  expect(interest.data?.standingInterest).toBe("keen");

  const tagged = await addGroupGameTag({
    path: { id: 1, gameId: 1 },
    body: { tag: "optional-pvp" },
  });
  expect(tagged.data?.customTags).toEqual(["optional-pvp"]);

  const groupOne = await listGroupGames({ path: { id: 1 } });
  const helldiversOne = groupOne.data?.find((game) => game.id === 1);
  expect(helldiversOne?.groupStatus).toBe("playing");
  expect(helldiversOne?.standingInterest).toBe("keen");
  expect(helldiversOne?.customTags).toEqual(["optional-pvp"]);

  const groupTwo = await listGroupGames({ path: { id: 2 } });
  const helldiversTwo = groupTwo.data?.find((game) => game.id === 1);
  expect(helldiversTwo?.groupStatus).toBeUndefined();
  expect(helldiversTwo?.standingInterest).toBeUndefined();
  expect(helldiversTwo?.customTags ?? []).toEqual([]);

  const cleared = await setOrClearGroupGameStatus(1, 1, null);
  expect(cleared.data?.groupStatus).toBeUndefined();
  const clearedInterest = await setOrClearStandingInterest(1, 1, null);
  expect(clearedInterest.data?.standingInterest).toBeUndefined();
});

test("Metadata Corrections are global across Groups and partial PUT keeps prior fields", async () => {
  adapter = installTestApiAdapter({
    signedIn: ada,
    groups: twoGroups,
    initialGameOverrides: { 4: { freeToPlay: true, singleCopyFriendsPass: true } },
  });

  const saved = await upsertMetadataCorrection({
    path: { id: 1, gameId: 4 },
    body: { onlineCoopMax: 6, freeToPlay: true, singleCopyFriendsPass: true },
  });
  expect(saved.data?.correction?.onlineCoopMax).toBe(6);
  expect(saved.data?.freeToPlay).toBe(true);
  expect(saved.data?.singleCopyFriendsPass).toBe(true);
  expect(saved.data?.attribution.cap).toBe("Metadata Correction");

  const otherGroup = await getGroupGame({ path: { id: 2, gameId: 4 } });
  expect(otherGroup.data?.correction?.onlineCoopMax).toBe(6);
  expect(otherGroup.data?.freeToPlay).toBe(true);

  const partial = await upsertMetadataCorrection({
    path: { id: 2, gameId: 4 },
    body: { freeToPlay: false, singleCopyFriendsPass: false },
  });
  expect(partial.data?.correction?.onlineCoopMax).toBe(6);
  expect(partial.data?.correction?.freeToPlay).toBe(false);
  expect(partial.data?.correction?.singleCopyFriendsPass).toBe(false);
  expect(partial.data?.freeToPlay).toBe(false);
  expect(partial.data?.singleCopyFriendsPass).toBe(false);
  expect(partial.data?.cap.value).toBe(6);
});

test("explicit false Metadata Correction flags override previously true Game fields", async () => {
  adapter = installTestApiAdapter({
    signedIn: ada,
    initialGameOverrides: { 1: { freeToPlay: true, singleCopyFriendsPass: true } },
  });

  const before = await getGroupGame({ path: { id: 1, gameId: 1 } });
  expect(before.data?.freeToPlay).toBe(true);
  expect(before.data?.singleCopyFriendsPass).toBe(true);

  const saved = await upsertMetadataCorrection({
    path: { id: 1, gameId: 1 },
    body: { freeToPlay: false, singleCopyFriendsPass: false, multiplayerViaMod: false },
  });
  expect(saved.data?.freeToPlay).toBe(false);
  expect(saved.data?.singleCopyFriendsPass).toBe(false);
  expect(saved.data?.multiplayerViaMod).toBe(false);
});

test("errorDetail returns a non-empty ErrorModel.detail and the fallback otherwise", () => {
  expect(errorDetail({ detail: "owner required" }, "Could not update")).toBe("owner required");
  expect(errorDetail({ detail: "" }, "Could not update")).toBe("Could not update");
  expect(errorDetail({ title: "Forbidden" }, "Could not update")).toBe("Could not update");
  expect(errorDetail(undefined, "Could not update")).toBe("Could not update");
});

test("adapter records requests and restore reinstates the previous client fetch", async () => {
  const previousFetch = client.getConfig().fetch;
  adapter = installTestApiAdapter();

  await getHealth();
  await getMe();

  expect(adapter.requests).toEqual([
    { method: "GET", path: "/api/health", search: "" },
    { method: "GET", path: "/api/me", search: "" },
  ]);
  expect(client.getConfig().fetch).not.toBe(previousFetch);

  adapter.restore();
  expect(client.getConfig().fetch).toBe(previousFetch);
  adapter = undefined;
});

test("now option drives Steam sync cooldown timestamps", async () => {
  const frozen = Date.parse("2026-12-21T12:00:00.000Z");
  let clock = frozen;
  adapter = installTestApiAdapter({
    signedIn: ada,
    now: () => clock,
    initialSteam: {
      1: {
        externalId: "76561198000000001",
        displayName: "Ada",
        lastSyncedAt: new Date(frozen - 60_000).toISOString(),
        lastSyncStatus: "ok",
        privacyWarning: false,
        nextSyncAt: new Date(frozen + 9 * 60_000).toISOString(),
      },
    },
    initialSteamOwnership: { 1: [1] },
    onSyncGames: [1, 2, 3],
  });

  const blocked = await syncSteam();
  expect(blocked.data).toBeUndefined();
  expect(errorDetail(blocked.error, "Could not sync")).toBe(
    "Steam sync is on a 10-minute cooldown",
  );

  clock = frozen + 10 * 60_000;
  const synced = await syncSteam();
  expect(synced.data?.lastSyncedAt).toBe(new Date(clock).toISOString());
  expect(synced.data?.nextSyncAt).toBe(new Date(clock + 10 * 60_000).toISOString());
  expect(synced.data?.syncedGameCount).toBe(3);
});

test("Games list mock filters tags, Mode, Unset interest, and needsInfo", async () => {
  adapter = installTestApiAdapter({
    signedIn: ada,
    initialCustomTags: { 1: { 1: ["short-session"] } },
    initialStandingInterest: { 1: { 1: "keen" } },
    initialCorrections: { 8: { multiplayerViaMod: true, onlineCoopMax: 4 } },
  });

  const andTags = await listGroupGames({
    path: { id: 1 },
    query: { tags: "TPS,short-session" },
  });
  expect(andTags.data?.map((game) => game.id)).toEqual([1]);

  const spaced = await listGroupGames({
    path: { id: 1 },
    query: { tag: "Grand Strategy" },
  });
  expect(spaced.data?.map((game) => game.id)).toEqual([4]);

  const coop = await listGroupGames({ path: { id: 1 }, query: { mode: "coop" } });
  expect(coop.data?.map((game) => game.id).sort((a, b) => a - b)).toEqual([1, 8, 9]);

  const pvp = await listGroupGames({ path: { id: 1 }, query: { mode: "pvp" } });
  expect(pvp.data?.map((game) => game.id)).toEqual([4]);

  const unset = await listGroupGames({ path: { id: 1 }, query: { interest: "unset" } });
  expect(unset.data?.some((game) => game.id === 1)).toBe(false);
  expect(unset.data?.some((game) => game.id === 4)).toBe(true);

  const needs = await listGroupGames({
    path: { id: 1 },
    query: { needsInfo: true, mode: "coop", tags: "TPS", interest: "unset", q: "helldivers" },
  });
  expect(needs.data?.map((game) => game.id)).toEqual([4]);
});

test("Session Finder mock ranks Okay and returns other roster Standing Interest", async () => {
  adapter = installTestApiAdapter({ signedIn: ada });

  const before = await listSessionFinder({
    path: { id: 1 },
    query: { memberIds: "1,2", ownership: "any" },
  });
  expect(before.data?.[0]?.id).toBe(1);

  const marked = await setOrClearStandingInterest(1, 9, "okay");
  expect(marked.data?.standingInterest).toBe("okay");

  const ranked = await listSessionFinder({
    path: { id: 1 },
    query: { memberIds: "1,2", ownership: "any" },
  });
  expect(ranked.data?.[0]?.id).toBe(9);
  expect(ranked.data?.[0]?.okayCount).toBe(1);
  expect(ranked.data?.find((game) => game.id === 1)?.okayCount).toBe(0);

  adapter.restore();
  adapter = installTestApiAdapter({
    signedIn: ada,
    initialStandingInterest: { 1: { 1: "okay" } },
  });
  const payload = await listSessionFinder({
    path: { id: 1 },
    query: { memberIds: "1,2", ownership: "any" },
  });
  const helldivers = payload.data?.find((game) => game.id === 1);
  expect(helldivers?.okayCount).toBe(2);
  expect(helldivers?.rosterInterests).toEqual([{ userId: blake.id, interest: "okay" }]);
});

test("refresh metadata returns the signed-in User's lowest sharing Group curation", async () => {
  adapter = installTestApiAdapter({
    signedIn: ada,
    groups: [
      {
        id: 2,
        name: "Weekend",
        membersCanInvite: false,
        inviteToken: "weekend",
        members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
      },
    ],
  });

  const status = await setOrClearGroupGameStatus(2, 9, "watching");
  expect(status.data?.groupStatus).toBe("watching");

  const refreshed = await refreshGameMetadata({ path: { gameId: 9 } });
  expect(refreshed.data?.groupStatus).toBe("watching");
  expect(refreshed.data?.name).toBe("Starminer");
});
