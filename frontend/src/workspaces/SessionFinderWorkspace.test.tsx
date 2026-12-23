import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { client } from "../api/client";
import type { GroupListItem } from "../api/gen/types.gen";
import {
  ada,
  blake,
  casey,
  drew,
  installTestApiAdapter,
  type InstalledTestApiAdapter,
  type TestApiSeedOptions,
  type TestGroup,
} from "../test/api-adapter";
import {
  SESSION_POLL_MS,
  SessionFinderWorkspace,
  type SessionFinderClock,
  type SessionFinderVisibility,
} from "./SessionFinderWorkspace";

let adapter: InstalledTestApiAdapter | undefined;

afterEach(() => {
  cleanup();
  adapter?.restore();
  adapter = undefined;
});

const groupOne: GroupListItem = {
  id: 1,
  name: "Dev Group",
  role: "owner",
  membersCanInvite: false,
};
const groupTwo: GroupListItem = {
  id: 2,
  name: "Weekend",
  role: "owner",
  membersCanInvite: false,
};

const fourMemberGroup: TestGroup = {
  id: 1,
  name: "Dev Group",
  membersCanInvite: false,
  inviteToken: "dev-invite",
  members: [
    { id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" },
    { id: 2, email: "blake@localhost", displayName: "Blake", role: "member" },
    { id: 3, email: "casey@localhost", displayName: "Casey", role: "member" },
    { id: 4, email: "drew@localhost", displayName: "Drew", role: "member" },
  ],
};

const twoGroups: TestGroup[] = [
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
  {
    id: 2,
    name: "Weekend",
    membersCanInvite: false,
    inviteToken: "weekend",
    members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
  },
];

type FakeClock = SessionFinderClock & { advance: (ms: number) => void };

function createFakeClock(start = Date.parse("2026-12-21T12:00:00.000Z")): FakeClock {
  let current = start;
  let nextId = 1;
  const timers = new Map<number, { due: number; callback: () => void }>();
  return {
    now: () => current,
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { due: current + ms, callback });
      return id;
    },
    clearTimeout(id) {
      timers.delete(Number(id));
    },
    advance(ms) {
      current += ms;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.due <= current)
        .sort((left, right) => left[1].due - right[1].due);
      for (const [id, timer] of due) {
        if (!timers.has(id)) {
          continue;
        }
        timers.delete(id);
        timer.callback();
      }
    },
  };
}

function createFakeVisibility() {
  let hidden = false;
  const listeners = new Set<() => void>();
  return {
    hidden: () => hidden,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setHidden(next: boolean) {
      hidden = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function install(options?: TestApiSeedOptions) {
  adapter = installTestApiAdapter({ signedIn: ada, ...options });
  return adapter;
}

function Host({
  userId = ada.id,
  activeGroup,
  hidden = false,
  clock,
  visibility,
  onOpenGame,
}: {
  userId?: number;
  activeGroup: GroupListItem | null;
  hidden?: boolean;
  clock?: SessionFinderClock;
  visibility?: SessionFinderVisibility;
  onOpenGame?: (gameId: number) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  return (
    <>
      {error ? (
        <p role="alert" data-testid="workspace-error">
          {error}
        </p>
      ) : null}
      {unauthorized ? <p data-testid="workspace-unauthorized">signed out</p> : null}
      <SessionFinderWorkspace
        key={`${userId}:${activeGroup?.id ?? "no-group"}`}
        userId={userId}
        activeGroup={activeGroup}
        hidden={hidden}
        clock={clock}
        visibility={visibility}
        onOpenGame={onOpenGame}
        onError={setError}
        onUnauthorized={() => setUnauthorized(true)}
      />
    </>
  );
}

async function waitForFinder() {
  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
    expect(screen.getByTestId("session-finder-list")).toBeDefined();
  });
}

function sessionFinderReads(requests: InstalledTestApiAdapter["requests"]) {
  return requests.filter(
    (request) =>
      request.method === "GET" &&
      (/^\/api\/groups\/\d+$/.test(request.path) ||
        /\/api\/groups\/\d+\/session$/.test(request.path) ||
        /\/api\/groups\/\d+\/session-finder$/.test(request.path)),
  );
}

function stubGetError(
  api: InstalledTestApiAdapter,
  pathPattern: RegExp,
  status: number,
  title: string,
  detail: string,
) {
  const inner = client.getConfig().fetch;
  if (!inner) {
    throw new Error("expected test fetch");
  }
  client.setConfig({
    fetch: (async (input, init) => {
      const request =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input : String(input), init);
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && pathPattern.test(url.pathname)) {
        api.requests.push({ method: "GET", path: url.pathname, search: url.search });
        return new Response(JSON.stringify({ title, status, detail }), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
      return inner(input, init);
    }) as typeof fetch,
  });
}

function unauthorizedGet(api: InstalledTestApiAdapter, pathPattern: RegExp) {
  stubGetError(api, pathPattern, 401, "Unauthorized", "Unauthorized");
}

function failGet(api: InstalledTestApiAdapter, pathPattern: RegExp, detail: string) {
  stubGetError(api, pathPattern, 500, "Internal Server Error", detail);
}

test("Session Finder loads Group Members and defaults the idle roster to every Member", async () => {
  install();
  render(<Host activeGroup={groupOne} />);

  await waitForFinder();
  expect(screen.getByTestId("session-roster").textContent).toContain("Ada");
  expect(screen.getByTestId("session-roster").textContent).toContain("Blake");
  expect(screen.getByTestId("session-roster").textContent).toContain("Casey");
  expect(screen.getByTestId("roster-member-1").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("roster-member-2").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("session-player-count").textContent).toContain("3");
  expect(screen.getByTestId("session-row-1").textContent).toContain("HELLDIVERS 2");
  expect(screen.getByTestId("session-rank-1").textContent).toContain("1");
  expect(screen.getByTestId("session-cap-1").textContent).toContain("PCGamingWiki");
  expect(screen.getByTestId("session-coverage-1").textContent).toContain("2/3");
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Unset");
  expect(screen.queryByTestId("session-consensus-1")).toBeNull();
  expect(screen.queryByTestId("session-row-8")).toBeNull();
  expect(screen.queryByTestId("session-row-4")).toBeNull();
  expect(screen.getByTestId("session-status").textContent).toContain("No active Session");
});

test("Session Finder tells a Member with no Group to create or join one", async () => {
  install();
  render(<Host activeGroup={null} />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder").textContent).toContain(
      "Create or join a Group to pick tonight's Game.",
    );
  });
  expect(screen.queryByTestId("session-finder-list")).toBeNull();
});

test("the last remaining idle roster pill stays selected", async () => {
  install();
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();

  fireEvent.click(screen.getByTestId("roster-member-1"));
  fireEvent.click(screen.getByTestId("roster-member-2"));
  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("1");
  });
  fireEvent.click(screen.getByTestId("roster-member-3"));
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("session-player-count").textContent).toContain("1");
});

test("Session Finder row shows Group Status, my Standing Interest, other roster chips, and hides zero summary counts", async () => {
  install({
    initialGroupStatus: { 1: { 1: "backlog" } },
  });
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();

  expect(screen.getByTestId("session-row-1").textContent).toContain("Backlog");
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Unset");
  expect(screen.queryByTestId("session-member-chip-1-2")).toBeNull();
  expect(screen.queryByTestId("session-member-chip-1-3")).toBeNull();
  expect(screen.queryByTestId("session-consensus-1")).toBeNull();

  cleanup();
  adapter?.restore();
  install({
    initialGroupStatus: { 1: { 1: "backlog" } },
    initialStandingInterest: { 1: { 1: "pass" } },
  });
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Pass");
  expect(screen.getByTestId("session-member-chip-1-2").textContent).toContain("Blake");
  expect(screen.getByTestId("session-member-chip-1-2").textContent).toContain("Pass");
  expect(screen.getByTestId("session-member-chip-1-3").textContent).toContain("Casey");
  expect(screen.getByTestId("session-member-chip-1-3").textContent).toContain("Pass");
  expect(screen.queryByTestId("session-member-chip-1-1")).toBeNull();
  expect(screen.getByTestId("session-consensus-1").textContent).toContain("3 Pass");
  expect(screen.getByTestId("session-consensus-1").textContent).not.toContain("Boost");
  expect(screen.getByTestId("session-consensus-1").textContent).not.toContain("Veto");
  expect(screen.getByTestId("session-consensus-1").textContent).not.toContain("0 ");
  expect(screen.getByTestId("session-row-1").className).toContain("vetoed");

  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-boost-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("session-consensus-1").textContent).toContain("1 Boost");
  });
});

test("Session Finder row shows other roster Standing Interest for a four-Member roster", async () => {
  install({
    groups: [fourMemberGroup],
    initialStandingInterest: { 1: { 1: "okay" } },
  });
  render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("4");
    expect(screen.getByTestId("session-member-chip-1-2").textContent).toContain("Blake");
    expect(screen.getByTestId("session-member-chip-1-3").textContent).toContain("Casey");
    expect(screen.getByTestId("session-member-chip-1-4").textContent).toContain("Drew");
  });
  expect(screen.queryByTestId("session-member-chip-1-1")).toBeNull();
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Okay");
  expect(screen.getByTestId("session-consensus-1").textContent).toBe("4 Okay");
});

test("Session Finder roster pills and composable filters update the candidate list", async () => {
  const { setOrClearGroupGameStatus } = await import("../api/client");
  const { addGroupGameTag } = await import("../api/gen/sdk.gen");
  install();
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();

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
  expect(screen.getByTestId("session-tag-TPS")).toBeDefined();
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

  await act(async () => {
    await setOrClearGroupGameStatus(1, 1, "playing");
    await addGroupGameTag({ path: { id: 1, gameId: 1 }, body: { tag: "short-session" } });
    await setOrClearGroupGameStatus(1, 9, "dismissed");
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

test("an empty ranked list says no Games match tonight's roster and filters", async () => {
  install();
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();

  fireEvent.change(screen.getByTestId("session-player-count-override"), {
    target: { value: "99" },
  });
  await waitFor(() => {
    expect(screen.getByTestId("session-finder-empty").textContent).toContain(
      "No Games match tonight's roster and filters.",
    );
  });
});

test("Session Finder Boost, Veto, and two-step pick confirmation", async () => {
  install();
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();
  expect(screen.queryByTestId("session-boost-1")).toBeNull();

  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-status").textContent).toContain("Active Session");
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
  });

  expect(screen.getByTestId("session-boost-1").textContent).toContain("Boost");
  expect(screen.getByTestId("session-veto-1").textContent).toContain("Veto");
  expect(screen.getByTestId("session-pick-1").className).toContain("primary");
  expect(screen.getByTestId("session-veto-1").nextElementSibling).toBe(
    screen.getByTestId("session-pick-1"),
  );

  fireEvent.click(screen.getByTestId("session-boost-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("session-consensus-1").textContent).toContain("Boost");
  });
  fireEvent.click(screen.getByTestId("session-boost-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1").getAttribute("aria-pressed")).toBe("false");
  });

  fireEvent.click(screen.getByTestId("session-veto-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-veto-1").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("session-row-1").className).toContain("vetoed");
  });

  fireEvent.click(screen.getByTestId("session-pick-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-proposal").textContent).toContain("HELLDIVERS 2");
  });
  fireEvent.click(screen.getByTestId("session-clear"));
  await waitFor(() => {
    expect(screen.queryByTestId("session-proposal")).toBeNull();
    expect(screen.getByTestId("session-status").textContent).toContain("Active Session");
  });

  fireEvent.click(screen.getByTestId("session-pick-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-confirm")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-confirm"));
  await waitFor(() => {
    expect(screen.getByTestId("start-session")).toBeDefined();
    expect(screen.getByTestId("session-last-played-1").textContent).toContain("Last played");
  });
});

test("Start publishes the idle draft and Close keeps that roster without a Play Log", async () => {
  const api = install();
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();

  fireEvent.click(screen.getByTestId("roster-member-3"));
  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("2");
  });
  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-status").textContent).toContain(
      "Active Session · 2 players",
    );
    expect(screen.getByTestId("close-session")).toBeDefined();
  });
  expect(api.sessions[1]?.roster).toEqual([1, 2]);

  fireEvent.click(screen.getByTestId("roster-member-3"));
  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("3");
    expect(api.sessions[1]?.roster).toEqual([1, 2, 3]);
  });
  fireEvent.click(screen.getByTestId("roster-member-2"));
  await waitFor(() => {
    expect(screen.getByTestId("roster-member-2").getAttribute("aria-pressed")).toBe("false");
  });

  fireEvent.click(screen.getByTestId("close-session"));
  await waitFor(() => {
    expect(screen.getByTestId("start-session")).toBeDefined();
    expect(screen.getByTestId("session-status").textContent).toContain("No active Session");
  });
  expect(screen.getByTestId("roster-member-1").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("roster-member-2").getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("session-player-count").textContent).toContain("2");
  expect(api.playLogs[1] ?? []).toHaveLength(0);
});

test("Confirm keeps the last Session roster as the next idle draft", async () => {
  install();
  render(<Host activeGroup={groupOne} />);
  await waitForFinder();

  fireEvent.click(screen.getByTestId("roster-member-3"));
  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-pick-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-confirm")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-confirm"));
  await waitFor(() => {
    expect(screen.getByTestId("start-session")).toBeDefined();
    expect(screen.getByTestId("session-last-played-1").textContent).toContain("Last played");
  });
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByTestId("session-player-count").textContent).toContain("2");
});

test("off-roster Member must Join Session before Boost Veto or Pick", async () => {
  const api = install({
    signedIn: casey,
    initialSessions: {
      1: { active: true, id: 1, status: "active", roster: [1, 2], signals: [] },
    },
  });
  render(<Host activeGroup={groupOne} userId={casey.id} />);

  await waitFor(() => {
    expect(screen.getByTestId("join-session")).toBeDefined();
    expect(screen.getByTestId("session-status").textContent).toContain("Active Session");
  });
  expect(screen.getByTestId("roster-member-1").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("roster-member-2").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByTestId("session-boost-1")).toBeNull();
  expect(screen.queryByTestId("session-veto-1")).toBeNull();
  expect(screen.queryByTestId("session-pick-1")).toBeNull();

  fireEvent.click(screen.getByTestId("join-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
    expect(screen.getByTestId("close-session")).toBeDefined();
  });
  expect(api.sessions[1]?.roster).toEqual([1, 2, 3]);
});

test("Session Finder polls remote roster, Signals, proposal, closure, and Members", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();

  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-status").textContent).toContain("Active Session");
  });

  api.sessions[1] = {
    ...api.sessions[1],
    roster: [1, 2],
    proposedGameId: 1,
    proposedGameName: "HELLDIVERS 2",
    proposedByUserId: 2,
    proposedByDisplayName: "Blake",
    signals: [{ userId: 2, gameId: 1, signal: "boost" }],
  };
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await waitFor(() => {
    expect(screen.getByTestId("session-proposal").textContent).toContain("Blake");
    expect(screen.getByTestId("session-consensus-1").textContent).toContain("Boost");
    expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");
  });

  api.sessions[1] = { active: false, roster: [], signals: [] };
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await waitFor(() => {
    expect(screen.getByTestId("start-session")).toBeDefined();
    expect(screen.queryByTestId("session-proposal")).toBeNull();
  });
});

test("poll drops a departed Member from the idle draft after Session close even if Members load first", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install({
    initialSessions: {
      1: { active: true, id: 1, status: "active", roster: [1, 2, 3], signals: [] },
    },
  });
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();
  expect(screen.getByTestId("session-player-count").textContent).toContain("3");

  api.groups[0]!.members = api.groups[0]!.members.filter((member) => member.id !== casey.id);
  api.sessions[1] = { active: false, roster: [], signals: [] };
  const releaseSession = api.hold(
    (request) => request.method === "GET" && request.path === "/api/groups/1/session",
  );
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await waitFor(() => {
    expect(screen.queryByTestId("roster-member-3")).toBeNull();
  });
  releaseSession();
  await waitFor(() => {
    expect(screen.getByTestId("start-session")).toBeDefined();
    expect(screen.getByTestId("session-status").textContent).toContain("No active Session");
  });
  expect(screen.getByTestId("session-player-count").textContent).toContain("2");
  expect(screen.getByTestId("roster-member-1").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("roster-member-2").getAttribute("aria-pressed")).toBe("true");
});

test("idle poll drops a departed Member from the draft and leaves a new Member unselected", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();

  api.groups[0]!.members = api.groups[0]!.members.filter((member) => member.id !== casey.id);
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await waitFor(() => {
    expect(screen.queryByTestId("roster-member-3")).toBeNull();
    expect(screen.getByTestId("session-player-count").textContent).toContain("2");
  });

  api.groups[0]!.members = [
    ...api.groups[0]!.members,
    { id: drew.id, email: drew.email, displayName: drew.displayName, role: "member" },
  ];
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await waitFor(() => {
    expect(screen.getByTestId("roster-member-4").textContent).toContain("Drew");
  });
  expect(screen.getByTestId("roster-member-4").getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByTestId("session-player-count").textContent).toContain("2");
});

test("a first Member load failure shows an error and does not invent a roster", async () => {
  const api = install();
  failGet(api, /^\/api\/groups\/\d+$/, "group unavailable");
  render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("workspace-error").textContent).toContain("group unavailable");
  });
  expect(screen.queryByTestId("roster-member-1")).toBeNull();
  expect(screen.queryByTestId("session-roster")).toBeNull();
  expect(screen.queryByTestId("session-finder-list")).toBeNull();
  expect(screen.queryByTestId("session-finder-empty")).toBeNull();
});

test("a first Member load failure cannot start a Session", async () => {
  const api = install();
  failGet(api, /^\/api\/groups\/\d+$/, "group unavailable");
  render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("workspace-error").textContent).toContain("group unavailable");
  });
  const start = screen.queryByTestId("start-session");
  if (start) {
    fireEvent.click(start);
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 30);
      });
    });
  }
  expect(
    api.requests.filter(
      (request) => request.method === "POST" && request.path === "/api/groups/1/session",
    ),
  ).toHaveLength(0);
  expect(screen.getByTestId("workspace-error").textContent).toContain("group unavailable");
  expect(screen.queryByTestId("session-status")?.textContent ?? "").not.toContain("Active Session");
});

test("an already-open Session hides the ranked list and Signals when Members never loaded", async () => {
  const api = install({
    initialSessions: {
      1: { active: true, id: 1, status: "active", roster: [1, 2, 3], signals: [] },
    },
  });
  failGet(api, /^\/api\/groups\/\d+$/, "group unavailable");
  render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("workspace-error").textContent).toContain("group unavailable");
  });
  expect(screen.queryByTestId("session-roster")).toBeNull();
  expect(screen.queryByTestId("session-status")).toBeNull();
  expect(screen.queryByTestId("session-finder-list")).toBeNull();
  expect(screen.queryByTestId("session-boost-1")).toBeNull();
  expect(screen.queryByTestId("session-veto-1")).toBeNull();
  expect(screen.queryByTestId("session-pick-1")).toBeNull();
  expect(
    api.requests.filter(
      (request) => request.method === "GET" && request.path === "/api/groups/1/session-finder",
    ),
  ).toHaveLength(0);
});

test("a later Member load failure keeps the last Members already shown", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();

  failGet(api, /^\/api\/groups\/\d+$/, "group blip");
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await waitFor(() => {
    expect(screen.getByTestId("workspace-error").textContent).toContain("group blip");
  });
  expect(screen.getByTestId("roster-member-1").textContent).toContain("Ada");
  expect(screen.getByTestId("roster-member-2").textContent).toContain("Blake");
  expect(screen.getByTestId("session-finder-list")).toBeDefined();
});

async function expectUnauthorizedStopsPoll(clock: FakeClock, api: InstalledTestApiAdapter) {
  await waitFor(() => {
    expect(screen.getByTestId("workspace-unauthorized")).toBeDefined();
  });
  const afterSignOut = sessionFinderReads(api.requests).length;
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  expect(sessionFinderReads(api.requests)).toHaveLength(afterSignOut);
}

test("Session GET 401 signs out and stops poll", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();

  unauthorizedGet(api, /\/api\/groups\/\d+\/session$/);
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await expectUnauthorizedStopsPoll(clock, api);
});

test("ranked-list GET 401 signs out and stops poll", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();

  unauthorizedGet(api, /\/api\/groups\/\d+\/session-finder$/);
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await expectUnauthorizedStopsPoll(clock, api);
});

test("Member GET 401 signs out and stops poll", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();

  unauthorizedGet(api, /^\/api\/groups\/\d+$/);
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  await expectUnauthorizedStopsPoll(clock, api);
});

test("hidden tab pauses Session Finder poll and showing the tab refreshes", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  render(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();

  const beforeHidden = sessionFinderReads(api.requests).length;
  act(() => {
    visibility.setHidden(true);
  });
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  expect(sessionFinderReads(api.requests)).toHaveLength(beforeHidden);

  act(() => {
    visibility.setHidden(false);
  });
  await waitFor(() => {
    expect(sessionFinderReads(api.requests).length).toBeGreaterThan(beforeHidden);
  });
});

test("hidden Session Finder pauses Member, Session, and ranked-list load", async () => {
  const clock = createFakeClock();
  const visibility = createFakeVisibility();
  const api = install();
  const { rerender } = render(
    <Host activeGroup={groupOne} hidden clock={clock} visibility={visibility} />,
  );

  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });
  });
  expect(sessionFinderReads(api.requests)).toHaveLength(0);
  expect(screen.queryByTestId("view-session-finder")).toBeNull();

  rerender(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitForFinder();
  expect(sessionFinderReads(api.requests).length).toBeGreaterThan(0);

  const afterShow = sessionFinderReads(api.requests).length;
  rerender(<Host activeGroup={groupOne} hidden clock={clock} visibility={visibility} />);
  await act(async () => {
    clock.advance(SESSION_POLL_MS);
  });
  expect(sessionFinderReads(api.requests)).toHaveLength(afterShow);

  api.sessions[1] = {
    active: true,
    id: 1,
    status: "active",
    roster: [1, 2],
    signals: [],
  };
  rerender(<Host activeGroup={groupOne} clock={clock} visibility={visibility} />);
  await waitFor(() => {
    expect(screen.getByTestId("session-status").textContent).toContain("Active Session");
    expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");
  });
});

test("showing Session Finder again reloads Standing Interest set while it was hidden", async () => {
  const { setOrClearStandingInterest } = await import("../api/client");
  install();
  const { rerender } = render(<Host activeGroup={groupOne} />);
  await waitForFinder();
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Unset");

  rerender(<Host activeGroup={groupOne} hidden />);
  await setOrClearStandingInterest(1, 1, "keen");
  rerender(<Host activeGroup={groupOne} />);
  await waitFor(() => {
    expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Keen");
  });
});

test("switching Group remounts Session Finder with that Group's Members and default filters", async () => {
  install({ groups: twoGroups });
  const { rerender } = render(<Host activeGroup={groupOne} />);
  await waitForFinder();

  fireEvent.click(screen.getByTestId("roster-member-3"));
  fireEvent.click(screen.getByTestId("session-tag-TPS"));
  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("2");
    expect(screen.getByTestId("session-tag-TPS").getAttribute("aria-pressed")).toBe("true");
  });

  rerender(<Host activeGroup={groupTwo} />);
  await waitFor(() => {
    expect(screen.getByTestId("session-roster").textContent).toContain("Ada");
    expect(screen.queryByTestId("roster-member-2")).toBeNull();
    expect(screen.getByTestId("session-player-count").textContent).toContain("1");
  });
  expect(screen.queryByTestId("session-tag-TPS")?.getAttribute("aria-pressed") ?? "false").toBe(
    "false",
  );
});

test("switching User remounts Session Finder for that User", async () => {
  install({
    initialStandingInterest: { 1: { 1: "okay" } },
  });
  const { rerender } = render(<Host activeGroup={groupOne} userId={ada.id} />);
  await waitForFinder();
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Okay");

  fireEvent.click(screen.getByTestId("roster-member-3"));
  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("2");
  });

  adapter?.restore();
  adapter = installTestApiAdapter({
    signedIn: blake,
    initialStandingInterest: { 1: { 1: "okay" } },
  });
  rerender(<Host activeGroup={groupOne} userId={blake.id} />);
  await waitForFinder();
  expect(screen.getByTestId("session-player-count").textContent).toContain("3");
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("true");
});

test("opening a Game reports the Game id without leaving Session Finder Signals", async () => {
  const opened: number[] = [];
  install();
  render(<Host activeGroup={groupOne} onOpenGame={(gameId) => opened.push(gameId)} />);
  await waitForFinder();

  fireEvent.click(screen.getByTestId("session-open-1"));
  expect(opened).toEqual([1]);
});

test("personal filters stay on the Member's Session Finder", async () => {
  install();
  const { rerender } = render(<Host activeGroup={groupOne} userId={ada.id} />);
  await waitForFinder();
  fireEvent.click(screen.getByTestId("session-mode-pvp"));
  await waitFor(() => {
    expect(screen.queryByTestId("session-row-1")).toBeNull();
  });

  adapter?.restore();
  adapter = installTestApiAdapter({ signedIn: blake });
  rerender(<Host activeGroup={groupOne} userId={blake.id} />);
  await waitForFinder();
  expect(screen.getByTestId("session-mode-any").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("session-row-1")).toBeDefined();
});
