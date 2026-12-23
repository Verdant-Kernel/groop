import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App";
import { client } from "./api/client";
import { upsertMetadataCorrection } from "./api/gen/sdk.gen";
import { SESSION_POLL_MS } from "./workspaces/SessionFinderWorkspace";
import {
  ada,
  blake,
  drew,
  installTestApiAdapter,
  type InstalledTestApiAdapter,
  type TestApiSeedOptions,
  type TestGroup,
} from "./test/api-adapter";

let adapter: InstalledTestApiAdapter | undefined;

afterEach(() => {
  cleanup();
  adapter?.restore();
  adapter = undefined;
  window.history.replaceState({}, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => false,
  });
});

function install(options?: TestApiSeedOptions) {
  adapter = installTestApiAdapter(options);
  return adapter;
}

const weekendGroup: TestGroup = {
  id: 2,
  name: "Weekend",
  membersCanInvite: false,
  inviteToken: "weekend",
  members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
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
  weekendGroup,
];

function decorativeIconsHidden(root: HTMLElement) {
  for (const icon of root.querySelectorAll("svg")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
}

function settingsOnlyPaths(requests: InstalledTestApiAdapter["requests"]) {
  return requests.filter(
    (request) =>
      /\/api\/groups\/\d+\/invite$/.test(request.path) || request.path === "/api/me/ownership",
  );
}

function needsInfoRequests(requests: InstalledTestApiAdapter["requests"]) {
  return requests.filter(
    (request) =>
      /\/api\/groups\/\d+\/games$/.test(request.path) && request.search.includes("needsInfo=true"),
  );
}

function popTo(path: string) {
  act(() => {
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

function popHistory(direction: "back" | "forward") {
  act(() => {
    if (direction === "back") {
      window.history.back();
    } else {
      window.history.forward();
    }
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

test("signed-out User sees Google and Discord sign-in and the development persona switcher", async () => {
  install();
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
  expect(screen.getByTestId("sign-in-screen").textContent).toContain("Groop");
  expect(screen.getByTestId("sign-in-screen").querySelector("svg")).not.toBeNull();
});

test("signed-out User without Google or Discord configured hides unconfigured buttons", async () => {
  install({ google: false, discord: false });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  expect(screen.queryByTestId("sign-in-google")).toBeNull();
  expect(screen.queryByTestId("sign-in-discord")).toBeNull();
  expect(screen.getByTestId("dev-user-ada")).toBeDefined();
});

test("signed-out User in production does not see the development switcher", async () => {
  install({ devUsers: false });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  expect(screen.getByTestId("sign-in-google")).toBeDefined();
  expect(screen.queryByTestId("dev-user-ada")).toBeNull();
});

test("dev persona sign-in opens the shell and Profile Settings", async () => {
  install();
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
  install({ signedIn: ada });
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
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-out")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("sign-out"));

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
});

test("Session Finder boot and Group switch skip Invite Link and Ownership until Settings opens", async () => {
  const api = install({ signedIn: ada, groups: twoGroups });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("group-switcher"));
  fireEvent.click(screen.getByTestId("group-option-2"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Weekend");
  });
  expect(settingsOnlyPaths(api.requests)).toEqual([]);

  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link")).toBeDefined();
    expect(screen.getByTestId("ownership-game-list")).toBeDefined();
  });
  expect(api.requests.some((request) => request.path === "/api/groups/2/invite")).toBe(true);
  expect(api.requests.some((request) => request.path === "/api/me/ownership")).toBe(true);
});

test("boot requests Needs Info once on Session Finder, Games, and Settings", async () => {
  for (const [path, readyId] of [
    ["/", "view-session-finder"],
    ["/games", "view-games"],
    ["/settings", "profile-settings"],
  ] as const) {
    cleanup();
    adapter?.restore();
    window.history.replaceState({}, "", path);
    const api = install({ signedIn: ada });
    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId(readyId)).toBeDefined();
      expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
    });
    expect(needsInfoRequests(api.requests)).toHaveLength(1);
  }
});

test("Group Switcher shows the active Group, switches Groups, and creates a Group", async () => {
  install({ signedIn: ada, groups: twoGroups });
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

test("sidebar nav keeps labeled views beside decorative icons and toggles the mobile drawer", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("nav-session-finder")).toBeDefined();
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });
  expect(screen.getByTestId("nav-session-finder").textContent).toContain("Session Finder");
  expect(screen.getByTestId("nav-games").textContent).toContain("Games");
  expect(screen.getByTestId("nav-upcoming").textContent).toContain("Upcoming & Early Access");
  expect(screen.getByTestId("nav-discover").textContent).toContain("Discover");
  expect(screen.getByTestId("nav-needs-info").textContent).toContain("Needs Info");
  expect(screen.getByTestId("nav-settings").textContent).toContain("Settings");
  expect(screen.getByTestId("sidebar").textContent).toContain("Groop");
  decorativeIconsHidden(screen.getByTestId("sidebar"));
  expect(screen.getByTestId("sidebar").querySelectorAll("svg").length).toBeGreaterThan(0);
  expect(screen.getByTestId("nav-toggle").getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByTestId("nav-toggle"));
  expect(screen.getByTestId("app-shell").className).toContain("nav-open");
  expect(screen.getByTestId("nav-toggle").getAttribute("aria-expanded")).toBe("true");
});

test("unauthenticated Invite Link sign-in joins and Open Group resets URL and Session Finder", async () => {
  window.history.replaceState({}, "", "/invite/dev-invite");
  install();
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("dev-user-drew"));

  await waitFor(() => {
    expect(screen.getByTestId("invite-group-name").textContent).toContain("Dev Group");
  });
  await waitFor(() => {
    expect(screen.getByTestId("invite-joined").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("invite-open-group"));
  await waitFor(() => {
    expect(window.location.pathname).toBe("/");
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
  });
  expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
});

test("rotated Invite Link Back to Groups resets URL and Session Finder", async () => {
  window.history.replaceState({}, "", "/invite/old-token");
  install({ signedIn: drew });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("invite-error")).toBeDefined();
  });
  expect(screen.getByTestId("invite-error").textContent).toContain("invalid or has been rotated");
  fireEvent.click(screen.getByTestId("invite-dismiss"));
  await waitFor(() => {
    expect(window.location.pathname).toBe("/");
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
  });
});

test("Open Group from a Settings deep link resets URL and view together", async () => {
  sessionStorage.setItem("groop.pendingInvite", "dev-invite");
  window.history.replaceState({}, "", "/settings");
  install({ signedIn: drew });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("invite-joined")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("invite-open-group"));
  await waitFor(() => {
    expect(window.location.pathname).toBe("/");
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
  });
  expect(screen.queryByTestId("profile-settings")).toBeNull();
});

test("Back to Groups from a Settings deep link resets URL and view together", async () => {
  sessionStorage.setItem("groop.pendingInvite", "old-token");
  window.history.replaceState({}, "", "/settings");
  install({ signedIn: drew });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("invite-error")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("invite-dismiss"));
  await waitFor(() => {
    expect(window.location.pathname).toBe("/");
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
  });
  expect(screen.queryByTestId("profile-settings")).toBeNull();
});

test("returning from successful provider link opens Settings, shows the flash, and scrubs the query", async () => {
  window.history.replaceState({}, "", "/?view=settings&linked=discord");
  install({
    signedIn: {
      ...ada,
      email: "ada@work.example",
      providers: ["discord", "google"],
    },
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("profile-settings")).toBeDefined();
  });
  expect(screen.getByTestId("linked-provider-google")).toBeDefined();
  expect(screen.getByTestId("linked-provider-discord")).toBeDefined();
  expect(screen.getByTestId("profile-link-status").textContent).toContain("Discord");
  expect(window.location.search).toBe("");
});

test("returning from cross-User link conflict opens Settings with a clear error alert", async () => {
  window.history.replaceState({}, "", "/?view=settings&link_error=conflict&provider=discord");
  install({
    signedIn: {
      ...blake,
      email: "blake@work.example",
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

test("a shared Game URL opens Game detail", async () => {
  window.history.replaceState({}, "", "/groups/1/games/1");
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("view-games")).toBeDefined();
  expect(window.location.pathname).toBe("/groups/1/games/1");
});

test("Games Game detail still says Back to Games", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("game-detail-back").textContent).toContain("Back to Games");
  expect(screen.queryByRole("heading", { name: "Games" })).toBeNull();
  expect(screen.queryByTestId("games-search")).toBeNull();
  expect(screen.queryByTestId("games-filters")).toBeNull();
  expect(screen.queryByTestId("games-list")).toBeNull();
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("games-list")).toBeDefined();
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
  expect(window.location.pathname).toBe("/games");
});

test("Session Finder Game click opens Game detail and returns to the Session Finder list", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-status").textContent).toContain("Active Session");
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("session-open-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("game-detail")).toBeDefined();
  expect(screen.getByTestId("standing-interest-keen")).toBeDefined();
  expect(screen.queryByTestId("session-boost-1")).toBeNull();
  expect(screen.queryByTestId("session-veto-1")).toBeNull();
  expect(screen.queryByTestId("session-pick-1")).toBeNull();
  expect(screen.getByTestId("game-detail-back").textContent).toContain("Back to Session Finder");
  expect(screen.getByTestId("nav-session-finder").getAttribute("aria-current")).toBe("page");
  expect(screen.getByTestId("nav-games").getAttribute("aria-current")).toBeNull();
  expect(window.location.pathname).toBe("/groups/1/games/1");
  expect(window.location.search).toBe("?from=session-finder");
  expect(screen.queryByRole("heading", { name: "Games" })).toBeNull();
  expect(screen.queryByTestId("games-search")).toBeNull();
  expect(screen.queryByTestId("games-filters")).toBeNull();
  expect(screen.queryByTestId("games-list")).toBeNull();

  fireEvent.click(screen.getByTestId("standing-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Keen");
  });

  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("session-finder-list")).toBeDefined();
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.getByTestId("session-status").textContent).toContain("Active Session");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
  expect(screen.getByTestId("nav-session-finder").getAttribute("aria-current")).toBe("page");
  expect(window.location.pathname).toBe("/");
});

test("Back from Session Finder Game detail restores the Member's filters and roster", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("roster-member-3"));
  await waitFor(() => {
    expect(screen.getByTestId("session-player-count").textContent).toContain("2");
  });
  fireEvent.click(screen.getByTestId("session-tag-TPS"));
  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
    expect(screen.queryByTestId("session-row-9")).toBeNull();
  });
  expect(screen.getByTestId("session-tag-TPS").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");

  fireEvent.click(screen.getByTestId("session-open-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });

  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("session-finder-list")).toBeDefined();
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
  expect(screen.getByTestId("session-tag-TPS").getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByTestId("session-row-9")).toBeNull();
  expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByTestId("session-player-count").textContent).toContain("2");
});

test("Session Finder Boost, Veto, and Pick stay on Session Finder", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("session-boost-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1").getAttribute("aria-pressed")).toBe("true");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
  expect(screen.getByTestId("view-session-finder")).toBeDefined();

  fireEvent.click(screen.getByTestId("session-veto-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-veto-1").getAttribute("aria-pressed")).toBe("true");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();

  fireEvent.click(screen.getByTestId("session-pick-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-proposal").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
  expect(window.location.pathname).toBe("/");
});

test("a non-Member Game URL shows a membership error without fetching the active Group Game", async () => {
  window.history.replaceState({}, "", "/groups/99/games/1");
  const api = install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toContain("You are not a Member of that Group.");
  });
  expect(api.requests.some((request) => request.path === "/api/groups/1/games/1")).toBe(false);
  expect(api.requests.some((request) => request.path === "/api/groups/99/games/1")).toBe(false);
});

test("browser Back and Forward sync views and Game detail", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(window.location.pathname).toBe("/groups/1/games/1");

  popHistory("back");
  await waitFor(() => {
    expect(screen.getByTestId("games-list")).toBeDefined();
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
  expect(window.location.pathname).toBe("/games");

  popHistory("forward");
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(window.location.pathname).toBe("/groups/1/games/1");
});

test("browser history pops Game URLs across Groups", async () => {
  window.history.replaceState({}, "", "/groups/1/games/1");
  install({ signedIn: ada, groups: twoGroups });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });

  popTo("/groups/2/games/1");
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Weekend");
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(window.location.pathname).toBe("/groups/2/games/1");

  popHistory("back");
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(window.location.pathname).toBe("/groups/1/games/1");
});

test("popping onto an Invite Link while signed in previews and joins the Group", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
  });
  popTo("/invite/dev-invite");
  await waitFor(() => {
    expect(screen.getByTestId("invite-group-name").textContent).toContain("Dev Group");
    expect(screen.getByTestId("invite-joined").textContent).toContain("Dev Group");
  });
  expect(window.location.pathname).toBe("/invite/dev-invite");
});

test("reselecting the same development persona does not join the Invite Link again", async () => {
  window.history.replaceState({}, "", "/invite/dev-invite");
  const api = install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("invite-joined").textContent).toContain("Dev Group");
  });
  const joins = () =>
    api.requests.filter(
      (request) => request.method === "POST" && request.path === "/api/invites/dev-invite/join",
    ).length;
  const before = joins();
  expect(before).toBeGreaterThan(0);

  const loginCount = () =>
    api.requests.filter((request) => request.method === "POST" && request.path === "/api/dev/login")
      .length;
  const groupsCount = () =>
    api.requests.filter((request) => request.method === "GET" && request.path === "/api/groups")
      .length;
  const loginsBefore = loginCount();
  const groupsBefore = groupsCount();

  fireEvent.click(screen.getByTestId("sidebar-dev-user-ada"));
  await waitFor(() => {
    expect(loginCount()).toBeGreaterThan(loginsBefore);
    expect(groupsCount()).toBeGreaterThan(groupsBefore);
    expect(screen.getByTestId("invite-joined").textContent).toContain("Dev Group");
  });
  expect(joins()).toBe(before);
});

test("Settings Steam connect updates the sidebar Steam status", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("footer-steam-status").textContent).toContain("Steam not connected");
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("connect-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("footer-steam-status").textContent).toContain("Steam synced");
  });
  expect(screen.getByTestId("footer-steam-synced-at")).toBeDefined();
});

test("manual Ownership in Settings refreshes the sidebar Needs Info count", async () => {
  const api = install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("manual-ownership-toggle-3")).toBeDefined();
  });
  const before = needsInfoRequests(api.requests).length;
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-3"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-3").textContent).toContain("Manual");
  });
  await waitFor(() => {
    expect(needsInfoRequests(api.requests).length).toBeGreaterThan(before);
  });
  expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
});

test("Settings Group rename and delete update the Group Switcher", async () => {
  install({ signedIn: ada, groups: twoGroups });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Dev Group");
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("group-name")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("group-name"), { target: { value: "Renamed Group" } });
  fireEvent.click(screen.getByTestId("rename-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Renamed Group");
  });

  fireEvent.click(screen.getByTestId("delete-group"));
  fireEvent.click(screen.getByTestId("confirm-delete-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Weekend");
  });
});

test("Needs Info backfill updates the sidebar count from 1 to 0", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });
  fireEvent.click(screen.getByTestId("nav-needs-info"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("needs-info-online-max-4"), { target: { value: "4" } });
  fireEvent.click(screen.getByTestId("needs-info-save-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
  });
  expect(screen.getByTestId("needs-info-count").textContent).toBe("0");
});

test("Session Finder is the default landing view with roster pills and ranked candidates", async () => {
  install({ signedIn: ada });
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
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Unset");
  expect(screen.queryByTestId("session-consensus-1")).toBeNull();
  expect(screen.queryByTestId("standing-interest-keen")).toBeNull();
  expect(screen.queryByTestId("session-row-8")).toBeNull();
  expect(screen.queryByTestId("session-row-4")).toBeNull();
});

test("Session Finder row shows Group Status, my Standing Interest, other roster chips, and hides zero summary counts", async () => {
  install({
    signedIn: ada,
    initialGroupStatus: { 1: { 1: "backlog" } },
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
  expect(screen.getByTestId("session-row-1").textContent).toContain("Backlog");
  expect(screen.getByTestId("session-row-1").querySelector(".game-title")).not.toBeNull();
  expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Unset");
  expect(screen.queryByTestId("session-member-chip-1-2")).toBeNull();
  expect(screen.queryByTestId("session-member-chip-1-3")).toBeNull();
  expect(screen.queryByTestId("session-consensus-1")).toBeNull();
  expect(screen.queryByTestId("standing-interest-keen")).toBeNull();

  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  expect(screen.getByTestId("game-row-1").querySelector(".game-title")).not.toBeNull();
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("standing-interest-keen")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("standing-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Keen");
  });

  fireEvent.click(screen.getByTestId("sidebar-dev-user-blake"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Blake");
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("standing-interest-okay")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("standing-interest-okay"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Okay");
  });

  fireEvent.click(screen.getByTestId("sidebar-dev-user-casey"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Casey");
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("standing-interest-pass")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("standing-interest-pass"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Pass");
  });

  fireEvent.click(screen.getByTestId("sidebar-dev-user-ada"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Ada");
  });
  fireEvent.click(screen.getByTestId("nav-session-finder"));
  await waitFor(() => {
    expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Keen");
    expect(screen.getByTestId("session-member-chip-1-2").textContent).toContain("Blake");
    expect(screen.getByTestId("session-member-chip-1-2").textContent).toContain("Okay");
    expect(screen.getByTestId("session-member-chip-1-3").textContent).toContain("Casey");
    expect(screen.getByTestId("session-member-chip-1-3").textContent).toContain("Pass");
  });
  expect(screen.queryByTestId("session-member-chip-1-1")).toBeNull();
  expect(screen.getByTestId("session-consensus-1").textContent).toContain("1 Keen");
  expect(screen.getByTestId("session-consensus-1").textContent).toContain("1 Okay");
  expect(screen.getByTestId("session-consensus-1").textContent).toContain("1 Pass");
  expect(screen.getByTestId("session-consensus-1").textContent).not.toContain("Boost");
  expect(screen.getByTestId("session-consensus-1").textContent).not.toContain("Veto");
  expect(screen.getByTestId("session-consensus-1").textContent).not.toContain("0 ");
  expect(screen.getByTestId("session-row-1").className).toContain("vetoed");
  expect(screen.queryByTestId("standing-interest-keen")).toBeNull();

  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("sidebar-dev-user-blake"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Blake");
    expect(screen.getByTestId("session-my-interest-1").textContent).toBe("Okay");
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("session-boost-1"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("sidebar-dev-user-ada"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Ada");
    expect(screen.getByTestId("session-member-chip-1-2").textContent).toContain("Okay");
    expect(screen.getByTestId("session-member-chip-1-2").textContent).toContain("Boost");
    expect(screen.getByTestId("session-consensus-1").textContent).toContain("1 Boost");
  });
});

test("Session Finder row shows other roster Marks for a four-Member roster", async () => {
  install({
    signedIn: ada,
    groups: [
      {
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
      },
    ],
    initialStandingInterest: { 1: { 1: "okay" } },
  });
  render(<App />);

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
  install({ signedIn: ada });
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

test("Session Finder Boost, Veto, and two-step pick confirmation", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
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

test("off-roster Member must Join Session before Boost Veto or Pick", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("roster-member-3"));
  fireEvent.click(screen.getByTestId("start-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
    expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");
  });

  fireEvent.click(screen.getByTestId("sidebar-dev-user-casey"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Casey");
    expect(screen.getByTestId("join-session")).toBeDefined();
  });
  expect(screen.queryByTestId("session-boost-1")).toBeNull();
  expect(screen.queryByTestId("session-veto-1")).toBeNull();
  expect(screen.queryByTestId("session-pick-1")).toBeNull();

  fireEvent.click(screen.getByTestId("join-session"));
  await waitFor(() => {
    expect(screen.getByTestId("session-boost-1")).toBeDefined();
    expect(screen.getByTestId("close-session")).toBeDefined();
  });
});

test("Session Finder polls remote roster, Signals, proposal, and closure", async () => {
  const api = install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("session-row-1")).toBeDefined();
  });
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
  await waitFor(
    () => {
      expect(screen.getByTestId("session-proposal").textContent).toContain("Blake");
      expect(screen.getByTestId("session-consensus-1").textContent).toContain("Boost");
      expect(screen.getByTestId("roster-member-3").getAttribute("aria-pressed")).toBe("false");
    },
    { timeout: 6000 },
  );

  api.sessions[1] = { active: false, roster: [], signals: [] };
  await waitFor(
    () => {
      expect(screen.getByTestId("start-session")).toBeDefined();
      expect(screen.queryByTestId("session-proposal")).toBeNull();
    },
    { timeout: 6000 },
  );
}, 15000);

function sessionPollRequests(requests: InstalledTestApiAdapter["requests"]) {
  return requests.filter(
    (request) =>
      request.method === "GET" &&
      (/\/api\/groups\/\d+\/session$/.test(request.path) ||
        /\/api\/groups\/\d+\/session-finder$/.test(request.path)),
  );
}

function unauthorizedPoll(api: InstalledTestApiAdapter, pathPattern: RegExp) {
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
        return new Response(
          JSON.stringify({ title: "Unauthorized", status: 401, detail: "Unauthorized" }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return inner(input, init);
    }) as typeof fetch,
  });
}

async function expectSignedOutWithNoFurtherPolls(api: InstalledTestApiAdapter) {
  await waitFor(
    () => {
      expect(screen.getByTestId("sign-in-screen")).toBeDefined();
    },
    { timeout: 6000 },
  );
  expect(screen.queryByTestId("view-session-finder")).toBeNull();

  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  });
  const afterSignOut = sessionPollRequests(api.requests).length;
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, SESSION_POLL_MS + 500);
    });
  });
  expect(sessionPollRequests(api.requests)).toHaveLength(afterSignOut);
}

test("Session poll 401 stops Session Finder polling and returns to sign-in", async () => {
  const api = install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
    expect(screen.getByTestId("session-finder-list")).toBeDefined();
  });

  unauthorizedPoll(api, /\/api\/groups\/\d+\/session$/);
  await expectSignedOutWithNoFurtherPolls(api);
}, 15000);

test("Session Finder poll 401 stops polling and returns to sign-in", async () => {
  const api = install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
    expect(screen.getByTestId("session-finder-list")).toBeDefined();
  });

  unauthorizedPoll(api, /\/api\/groups\/\d+\/session-finder$/);
  await expectSignedOutWithNoFurtherPolls(api);
}, 15000);

test("Session Finder stops polling while the browser tab is hidden", async () => {
  const api = install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("view-session-finder")).toBeDefined();
    expect(screen.getByTestId("session-finder-list")).toBeDefined();
  });

  const beforeHidden = sessionPollRequests(api.requests).length;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, SESSION_POLL_MS + 500);
    });
  });
  expect(sessionPollRequests(api.requests)).toHaveLength(beforeHidden);

  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await waitFor(() => {
    expect(sessionPollRequests(api.requests).length).toBeGreaterThan(beforeHidden);
  });
}, 15000);

test("sidebar persona switch on Settings reloads Ownership and Invite Link for the new User", async () => {
  const api = install({
    signedIn: ada,
    initialManualOwnership: { 1: [1], 2: [2] },
  });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("app-shell")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-settings"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link")).toBeDefined();
    expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Manual");
  });
  expect(screen.getByTestId("ownership-sources-2").textContent).not.toContain("Manual");
  const inviteBefore = api.requests.filter(
    (request) => request.path === "/api/groups/1/invite",
  ).length;
  const ownershipBefore = api.requests.filter(
    (request) => request.path === "/api/me/ownership",
  ).length;

  fireEvent.click(screen.getByTestId("sidebar-dev-user-blake"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Blake");
    expect(screen.getByTestId("profile-email").textContent).toContain("blake@localhost");
    expect(screen.getByTestId("ownership-sources-2").textContent).toContain("Manual");
  });
  expect(screen.queryByTestId("invite-link")).toBeNull();
  expect(screen.getByTestId("group-settings").textContent).toContain(
    "Invite Link is limited to Owners.",
  );
  expect(screen.getByTestId("ownership-sources-1").textContent).not.toContain("Manual");
  expect(
    api.requests.filter((request) => request.path === "/api/groups/1/invite").length,
  ).toBeGreaterThan(inviteBefore);
  expect(
    api.requests.filter((request) => request.path === "/api/me/ownership").length,
  ).toBeGreaterThan(ownershipBefore);
});

test("Games search and unsaved Needs Info drafts survive visiting Discover", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("app-shell")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("games-search")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "stellar" } });
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("nav-needs-info"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-online-max-4")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("needs-info-online-max-4"), { target: { value: "6" } });

  fireEvent.click(screen.getByTestId("nav-discover"));
  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  expect(screen.queryByTestId("view-games")).toBeNull();
  expect(screen.queryByTestId("view-needs-info")).toBeNull();

  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("games-search")).toBeDefined();
  });
  expect((screen.getByTestId("games-search") as HTMLInputElement).value).toBe("stellar");

  fireEvent.click(screen.getByTestId("nav-needs-info"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-online-max-4")).toBeDefined();
  });
  expect((screen.getByTestId("needs-info-online-max-4") as HTMLInputElement).value).toBe("6");
});

test("Needs Info list refreshes after the payload changes while Discover is open", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });
  fireEvent.click(screen.getByTestId("nav-needs-info"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-discover"));
  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  const corrected = await upsertMetadataCorrection({
    path: { id: 1, gameId: 4 },
    body: { onlineMax: 4 },
  });
  expect(corrected.data?.id).toBe(4);

  fireEvent.click(screen.getByTestId("nav-needs-info"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
    expect(screen.getByTestId("needs-info-empty")).toBeDefined();
    expect(screen.getByTestId("needs-info-count").textContent).toBe("0");
  });
});

test("sidebar persona switch on Game detail shows the new User Standing Interest", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("app-shell")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  fireEvent.click(screen.getByTestId("standing-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Keen");
  });

  fireEvent.click(screen.getByTestId("sidebar-dev-user-blake"));
  await waitFor(() => {
    expect(screen.getByTestId("user-footer").textContent).toContain("Blake");
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Unset");
  });
  expect(screen.getByTestId("standing-interest-keen").getAttribute("aria-pressed")).toBe("false");
});

test("Discover searches IGDB with filters, annotates Group pool rows, and Tracks a Game", async () => {
  install({ signedIn: ada });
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

test("switching Group while Discover results are showing clears the previous hits", async () => {
  install({ signedIn: ada, groups: twoGroups });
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
    expect(screen.getByTestId("discover-in-group-119133")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("group-switcher"));
  fireEvent.click(screen.getByTestId("group-option-2"));
  await waitFor(() => {
    expect(screen.getByTestId("group-switcher").textContent).toContain("Weekend");
  });
  expect(screen.getByTestId("view-discover")).toBeDefined();
  expect(screen.queryByTestId("discover-row-119133")).toBeNull();
  expect(screen.queryByTestId("discover-in-group-119133")).toBeNull();
  expect(screen.getByTestId("discover-empty")).toBeDefined();
});

test("sign-out clears Discover results", async () => {
  install({ signedIn: ada });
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
    expect(screen.getByTestId("discover-row-119133")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("sign-out"));
  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("dev-user-ada"));
  await waitFor(() => {
    expect(screen.getByTestId("app-shell")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("nav-discover"));
  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  expect(screen.queryByTestId("discover-row-119133")).toBeNull();
  expect(screen.getByTestId("discover-empty")).toBeDefined();
});

test("leaving Discover and returning in the same Group keeps the last search", async () => {
  install({ signedIn: ada });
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

  fireEvent.click(screen.getByTestId("nav-games"));
  await waitFor(() => {
    expect(screen.getByTestId("view-games")).toBeDefined();
  });
  expect(screen.queryByTestId("view-discover")).toBeNull();

  fireEvent.click(screen.getByTestId("nav-discover"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-119133").textContent).toContain("HELLDIVERS 2");
  });
  expect((screen.getByTestId("discover-q") as HTMLInputElement).value).toBe("helldivers");
  expect(screen.getByTestId("discover-in-group-119133")).toBeDefined();
});

test("Track from Discover refreshes sidebar Needs Info when the imported Game lacks player-count data", async () => {
  install({ signedIn: ada });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });
  fireEvent.click(screen.getByTestId("nav-discover"));
  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "valheim" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-136625").textContent).toContain("Valheim");
  });
  fireEvent.click(screen.getByTestId("discover-track-watching-136625"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-in-group-136625").textContent).toContain("Watching");
    expect(screen.getByTestId("needs-info-count").textContent).toBe("2");
  });
});
