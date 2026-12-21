import { afterEach, expect, test } from "bun:test";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { useRef, type ReactNode } from "react";
import {
  gameDetailPath,
  pathForView,
  useNavigation,
  type NavigationEnv,
  type View,
} from "./navigation";

afterEach(() => {
  cleanup();
});

type MemoryEnv = NavigationEnv & {
  pushCount: number;
  replaceCount: number;
  goBack(): void;
  goForward(): void;
};

function createMemoryEnv(init?: {
  pathname?: string;
  search?: string;
  pendingInvite?: string | null;
}): MemoryEnv {
  let pathname = init?.pathname ?? "/";
  let search = init?.search ?? "";
  let pendingInvite = init?.pendingInvite ?? null;
  const stack = [{ pathname, search }];
  let index = 0;
  const listeners = new Set<() => void>();
  let pushCount = 0;
  let replaceCount = 0;

  return {
    get pushCount() {
      return pushCount;
    },
    get replaceCount() {
      return replaceCount;
    },
    getPathname: () => pathname,
    getSearch: () => search,
    pushState(path: string) {
      pushCount += 1;
      const query = path.indexOf("?");
      pathname = query === -1 ? path : path.slice(0, query);
      search = query === -1 ? "" : path.slice(query);
      stack.splice(index + 1);
      stack.push({ pathname, search });
      index += 1;
    },
    replaceState(path: string) {
      replaceCount += 1;
      const query = path.indexOf("?");
      pathname = query === -1 ? path : path.slice(0, query);
      search = query === -1 ? "" : path.slice(query);
      stack[index] = { pathname, search };
    },
    subscribePopState(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getPendingInvite: () => pendingInvite,
    setPendingInvite(token: string) {
      pendingInvite = token;
    },
    clearPendingInvite() {
      pendingInvite = null;
    },
    goBack() {
      if (index === 0) {
        return;
      }
      index -= 1;
      pathname = stack[index].pathname;
      search = stack[index].search;
      for (const listener of listeners) {
        listener();
      }
    },
    goForward() {
      if (index >= stack.length - 1) {
        return;
      }
      index += 1;
      pathname = stack[index].pathname;
      search = stack[index].search;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function renderNav(env: NavigationEnv, options?: { ready?: boolean; isAuthenticated?: boolean }) {
  return renderHook(
    (props: { ready: boolean; isAuthenticated: boolean }) => useNavigation({ ...props, env }),
    {
      initialProps: {
        ready: options?.ready ?? true,
        isAuthenticated: options?.isAuthenticated ?? true,
      },
    },
  );
}

test("primary view paths resolve and unknown paths fall back to session-finder", () => {
  expect(pathForView("session-finder")).toBe("/");
  expect(pathForView("games")).toBe("/games");
  expect(gameDetailPath(2, 9)).toBe("/groups/2/games/9");

  const cases: Array<[string, View]> = [
    ["/", "session-finder"],
    ["/session-finder", "session-finder"],
    ["/games", "games"],
    ["/upcoming/", "upcoming"],
    ["/discover", "discover"],
    ["/needs-info", "needs-info"],
    ["/settings", "settings"],
    ["/unknown", "session-finder"],
  ];

  for (const [pathname, view] of cases) {
    const env = createMemoryEnv({ pathname });
    const { result, unmount } = renderNav(env);
    expect(result.current.view).toBe(view);
    expect(result.current.routedGroupId).toBeNull();
    expect(result.current.routedGameId).toBeNull();
    unmount();
  }
});

test("deep-linked Game routes parse and open/close without duplicate history writes", () => {
  const env = createMemoryEnv({ pathname: "/groups/2/games/9" });
  const { result } = renderNav(env);
  expect(result.current.view).toBe("games");
  expect(result.current.routedGroupId).toBe(2);
  expect(result.current.routedGameId).toBe(9);

  act(() => {
    result.current.openGameRoute(2, 9);
  });
  expect(env.pushCount).toBe(0);
  expect(env.getPathname()).toBe("/groups/2/games/9");

  act(() => {
    result.current.openGameRoute(2, 11);
  });
  expect(result.current.view).toBe("games");
  expect(result.current.routedGroupId).toBe(2);
  expect(result.current.routedGameId).toBe(11);
  expect(env.pushCount).toBe(1);
  expect(env.getPathname()).toBe("/groups/2/games/11");

  act(() => {
    result.current.closeGameRoute();
  });
  expect(result.current.view).toBe("games");
  expect(result.current.routedGroupId).toBeNull();
  expect(result.current.routedGameId).toBeNull();
  expect(env.getPathname()).toBe("/games");
  expect(env.pushCount).toBe(2);

  act(() => {
    result.current.closeGameRoute();
  });
  expect(env.pushCount).toBe(2);
});

test("Game URL with Session Finder origin parses as Session Finder and close returns there", () => {
  const env = createMemoryEnv({ pathname: "/groups/2/games/9", search: "?from=session-finder" });
  const { result } = renderNav(env);
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGroupId).toBe(2);
  expect(result.current.routedGameId).toBe(9);

  act(() => {
    result.current.closeGameRoute();
  });
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGroupId).toBeNull();
  expect(result.current.routedGameId).toBeNull();
  expect(env.getPathname()).toBe("/");
  expect(env.getSearch()).toBe("");
});

test("opening Game detail from Session Finder keeps Session Finder and encodes origin", () => {
  const env = createMemoryEnv({ pathname: "/" });
  const { result } = renderNav(env);
  expect(result.current.view).toBe("session-finder");

  act(() => {
    result.current.openGameRoute(2, 9);
  });
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGroupId).toBe(2);
  expect(result.current.routedGameId).toBe(9);
  expect(env.getPathname()).toBe("/groups/2/games/9");
  expect(env.getSearch()).toBe("?from=session-finder");

  act(() => {
    result.current.closeGameRoute();
  });
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGameId).toBeNull();
  expect(env.getPathname()).toBe("/");
  expect(env.getSearch()).toBe("");
});

test("popstate Back from Session Finder Game detail restores Session Finder", () => {
  const env = createMemoryEnv({ pathname: "/" });
  const { result } = renderNav(env);

  act(() => {
    result.current.openGameRoute(2, 9);
  });
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGameId).toBe(9);
  const pushesAfterOpen = env.pushCount;

  act(() => {
    env.goBack();
  });
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGroupId).toBeNull();
  expect(result.current.routedGameId).toBeNull();
  expect(env.getPathname()).toBe("/");
  expect(env.pushCount).toBe(pushesAfterOpen);

  act(() => {
    env.goForward();
  });
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGroupId).toBe(2);
  expect(result.current.routedGameId).toBe(9);
  expect(env.getPathname()).toBe("/groups/2/games/9");
  expect(env.getSearch()).toBe("?from=session-finder");
  expect(env.pushCount).toBe(pushesAfterOpen);
});

test("popstate Back/Forward syncs views and Game detail without extra pushState", () => {
  const env = createMemoryEnv({ pathname: "/" });
  const { result } = renderNav(env);

  act(() => {
    result.current.navigateToView("games");
  });
  act(() => {
    result.current.openGameRoute(2, 9);
  });
  expect(env.getPathname()).toBe("/groups/2/games/9");
  expect(result.current.routedGameId).toBe(9);
  const pushesAfterOpen = env.pushCount;

  act(() => {
    env.goBack();
  });
  expect(result.current.view).toBe("games");
  expect(result.current.routedGroupId).toBeNull();
  expect(result.current.routedGameId).toBeNull();
  expect(env.getPathname()).toBe("/games");
  expect(env.pushCount).toBe(pushesAfterOpen);

  act(() => {
    env.goBack();
  });
  expect(result.current.view).toBe("session-finder");
  expect(env.getPathname()).toBe("/");
  expect(env.pushCount).toBe(pushesAfterOpen);

  act(() => {
    env.goForward();
  });
  expect(result.current.view).toBe("games");
  expect(env.pushCount).toBe(pushesAfterOpen);

  act(() => {
    env.goForward();
  });
  expect(result.current.view).toBe("games");
  expect(result.current.routedGroupId).toBe(2);
  expect(result.current.routedGameId).toBe(9);
  expect(env.getPathname()).toBe("/groups/2/games/9");
  expect(env.pushCount).toBe(pushesAfterOpen);
});

test("unauthenticated invite persists after render and restores after sign-in", async () => {
  let renderPhaseWrites = 0;
  let inRender = false;
  const env = createMemoryEnv({ pathname: "/invite/dev-invite" });
  const originalSet = env.setPendingInvite.bind(env);
  env.setPendingInvite = (token: string) => {
    if (inRender) {
      renderPhaseWrites += 1;
    }
    originalSet(token);
  };

  function Harness({
    ready,
    isAuthenticated,
  }: {
    ready: boolean;
    isAuthenticated: boolean;
  }): ReactNode {
    inRender = true;
    const nav = useNavigation({ ready, isAuthenticated, env });
    inRender = false;
    const firstPass = useRef(true);
    if (firstPass.current) {
      firstPass.current = false;
      expect(nav.inviteToken).toBe("dev-invite");
      expect(env.getPendingInvite()).toBeNull();
      expect(renderPhaseWrites).toBe(0);
    }
    return <span data-testid="invite">{nav.inviteToken ?? ""}</span>;
  }

  const rendered = render(<Harness ready={false} isAuthenticated={false} />);
  expect(renderPhaseWrites).toBe(0);
  await waitFor(() => {
    expect(env.getPendingInvite()).toBe("dev-invite");
  });
  rendered.unmount();

  env.replaceState("/");
  const signedIn = renderHook(() => useNavigation({ ready: true, isAuthenticated: true, env }));
  await waitFor(() => {
    expect(env.getPathname()).toBe("/invite/dev-invite");
  });
  expect(env.getPendingInvite()).toBeNull();
  expect(signedIn.result.current.inviteToken).toBe("dev-invite");
});

test("finishInvite atomically clears storage, URL, token, and view from Settings", () => {
  const env = createMemoryEnv({ pathname: "/settings", pendingInvite: "dev-invite" });
  const { result } = renderNav(env);
  expect(result.current.view).toBe("settings");
  expect(result.current.inviteToken).toBe("dev-invite");

  env.setPendingInvite("dev-invite");
  const pushesBefore = env.pushCount;
  const replacesBefore = env.replaceCount;
  act(() => {
    result.current.finishInvite();
  });
  expect(env.getPendingInvite()).toBeNull();
  expect(env.getPathname()).toBe("/");
  expect(env.replaceCount).toBe(replacesBefore + 1);
  expect(env.pushCount).toBe(pushesBefore);
  expect(result.current.inviteToken).toBeNull();
  expect(result.current.view).toBe("session-finder");
  expect(result.current.routedGroupId).toBeNull();
  expect(result.current.routedGameId).toBeNull();
});

test("standalone ?view=settings opens Settings and scrubs the query once ready", async () => {
  const env = createMemoryEnv({ pathname: "/", search: "?view=settings" });
  const { result, rerender } = renderNav(env, { ready: false, isAuthenticated: true });
  expect(result.current.view).toBe("settings");
  expect(env.getSearch()).toBe("?view=settings");
  expect(env.replaceCount).toBe(0);

  rerender({ ready: true, isAuthenticated: true });
  await waitFor(() => {
    expect(env.getSearch()).toBe("");
  });
  expect(result.current.view).toBe("settings");
  expect(env.getPathname()).toBe("/");
  expect(env.replaceCount).toBe(1);
});

test("malformed invite URL keeps the raw token instead of throwing", () => {
  const env = createMemoryEnv({ pathname: "/invite/%" });
  const { result } = renderNav(env);
  expect(result.current.inviteToken).toBe("%");
});

test("syncFromLocation picks up a pending invite and sets session-finder", () => {
  const env = createMemoryEnv({ pathname: "/settings" });
  const { result } = renderNav(env);
  expect(result.current.view).toBe("settings");
  expect(result.current.inviteToken).toBeNull();

  env.setPendingInvite("dev-invite");
  let synced: ReturnType<typeof result.current.syncFromLocation> | undefined;
  act(() => {
    synced = result.current.syncFromLocation();
  });
  expect(synced).toEqual({
    view: "session-finder",
    routedGroupId: null,
    routedGameId: null,
    inviteToken: "dev-invite",
  });
  expect(result.current.view).toBe("session-finder");
  expect(result.current.inviteToken).toBe("dev-invite");
  expect(result.current.routedGroupId).toBeNull();
  expect(result.current.routedGameId).toBeNull();
});

test("OAuth link flash opens Settings, exposes messages, scrubs once, and clears", async () => {
  const cases: Array<{
    search: string;
    status: string | null;
    error: string | null;
  }> = [
    { search: "?linked=discord", status: "Linked Discord.", error: null },
    {
      search: "?link_error=conflict&provider=discord",
      status: null,
      error: "That Discord identity is already linked to another User.",
    },
    {
      search: "?link_error=already_linked&provider=google",
      status: null,
      error: "A different Google identity is already linked to this User.",
    },
    {
      search: "?link_error=cancelled&provider=discord",
      status: null,
      error: "Cancelled linking Discord.",
    },
    {
      search: "?link_error=unknown&provider=discord",
      status: null,
      error: "Could not link Discord.",
    },
  ];

  for (const flash of cases) {
    const env = createMemoryEnv({ pathname: "/", search: flash.search });
    const { result, rerender, unmount } = renderNav(env, { ready: false, isAuthenticated: true });
    expect(result.current.view).toBe("settings");
    expect(result.current.linkStatus).toBe(flash.status);
    expect(result.current.linkError).toBe(flash.error);
    expect(env.getSearch()).toBe(flash.search);
    expect(env.replaceCount).toBe(0);

    rerender({ ready: true, isAuthenticated: true });
    await waitFor(() => {
      expect(env.getSearch()).toBe("");
    });
    expect(env.getPathname()).toBe("/");
    expect(env.replaceCount).toBe(1);
    expect(result.current.linkStatus).toBe(flash.status);
    expect(result.current.linkError).toBe(flash.error);

    rerender({ ready: true, isAuthenticated: true });
    expect(env.replaceCount).toBe(1);

    act(() => {
      result.current.clearLinkFlash();
    });
    expect(result.current.linkStatus).toBeNull();
    expect(result.current.linkError).toBeNull();
    unmount();
  }
});

test("navigation callbacks keep stable identities across rerenders", () => {
  const env = createMemoryEnv();
  const { result, rerender } = renderNav(env);
  const first = {
    navigateToView: result.current.navigateToView,
    openGameRoute: result.current.openGameRoute,
    closeGameRoute: result.current.closeGameRoute,
    finishInvite: result.current.finishInvite,
    syncFromLocation: result.current.syncFromLocation,
    clearLinkFlash: result.current.clearLinkFlash,
  };
  rerender({ ready: true, isAuthenticated: true });
  expect(result.current.navigateToView).toBe(first.navigateToView);
  expect(result.current.openGameRoute).toBe(first.openGameRoute);
  expect(result.current.closeGameRoute).toBe(first.closeGameRoute);
  expect(result.current.finishInvite).toBe(first.finishInvite);
  expect(result.current.syncFromLocation).toBe(first.syncFromLocation);
  expect(result.current.clearLinkFlash).toBe(first.clearLinkFlash);
});
