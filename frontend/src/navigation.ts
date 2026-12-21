import { useCallback, useEffect, useRef, useState } from "react";
import { providerLabel } from "./ui";

export type View = "session-finder" | "games" | "upcoming" | "discover" | "needs-info" | "settings";

export function pathForView(view: View): string {
  return view === "session-finder" ? "/" : `/${view}`;
}

export function gameDetailPath(groupId: number, gameId: number, from?: "session-finder"): string {
  const path = `/groups/${groupId}/games/${gameId}`;
  return from === "session-finder" ? `${path}?from=session-finder` : path;
}

export interface NavigationEnv {
  getPathname(): string;
  getSearch(): string;
  pushState(path: string): void;
  replaceState(path: string): void;
  subscribePopState(listener: () => void): () => void;
  getPendingInvite(): string | null;
  setPendingInvite(token: string): void;
  clearPendingInvite(): void;
}

const PENDING_INVITE_KEY = "groop.pendingInvite";

const VIEW_BY_PATH: Record<string, View> = {
  "/": "session-finder",
  "/session-finder": "session-finder",
  "/games": "games",
  "/upcoming": "upcoming",
  "/discover": "discover",
  "/needs-info": "needs-info",
  "/settings": "settings",
};

const defaultNavigationEnv: NavigationEnv = {
  getPathname: () => window.location.pathname,
  getSearch: () => window.location.search,
  pushState: (path) => {
    window.history.pushState({}, "", path);
  },
  replaceState: (path) => {
    window.history.replaceState({}, "", path);
  },
  subscribePopState: (listener) => {
    window.addEventListener("popstate", listener);
    return () => {
      window.removeEventListener("popstate", listener);
    };
  },
  getPendingInvite: () => window.sessionStorage.getItem(PENDING_INVITE_KEY),
  setPendingInvite: (token) => {
    window.sessionStorage.setItem(PENDING_INVITE_KEY, token);
  },
  clearPendingInvite: () => {
    window.sessionStorage.removeItem(PENDING_INVITE_KEY);
  },
};

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function decodeInviteToken(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function parseLocation(env: NavigationEnv): {
  view: View;
  routedGroupId: number | null;
  routedGameId: number | null;
  inviteToken: string | null;
  linkStatus: string | null;
  linkError: string | null;
} {
  const path = normalizePath(env.getPathname());
  const params = new URLSearchParams(env.getSearch());
  const inviteMatch = path.match(/^\/invite\/([^/]+)$/);
  const inviteToken = inviteMatch ? decodeInviteToken(inviteMatch[1]) : env.getPendingInvite();
  const gameMatch = path.match(/^\/groups\/(\d+)\/games\/(\d+)$/);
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
  const linkStatus = linked ? `Linked ${providerLabel(linked)}.` : null;

  if (gameMatch) {
    return {
      view: params.get("from") === "session-finder" ? "session-finder" : "games",
      routedGroupId: Number(gameMatch[1]),
      routedGameId: Number(gameMatch[2]),
      inviteToken,
      linkStatus,
      linkError,
    };
  }

  const forceSettings = params.get("view") === "settings" || Boolean(linked) || Boolean(linkErr);
  return {
    view: forceSettings ? "settings" : (VIEW_BY_PATH[path] ?? "session-finder"),
    routedGroupId: null,
    routedGameId: null,
    inviteToken,
    linkStatus,
    linkError,
  };
}

function splitPath(path: string): { pathname: string; search: string } {
  const index = path.indexOf("?");
  if (index === -1) {
    return { pathname: path, search: "" };
  }
  return { pathname: path.slice(0, index), search: path.slice(index) };
}

function writePath(env: NavigationEnv, path: string, mode: "push" | "replace" = "push") {
  const next = splitPath(path);
  if (env.getPathname() === next.pathname && env.getSearch() === next.search) {
    return;
  }
  if (mode === "replace") {
    env.replaceState(path);
    return;
  }
  env.pushState(path);
}

export function useNavigation(options: {
  ready: boolean;
  isAuthenticated: boolean;
  env?: NavigationEnv;
}) {
  const env = options.env ?? defaultNavigationEnv;
  const [initial] = useState(() => parseLocation(env));
  const [view, setView] = useState<View>(initial.view);
  const [routedGroupId, setRoutedGroupId] = useState<number | null>(initial.routedGroupId);
  const [routedGameId, setRoutedGameId] = useState<number | null>(initial.routedGameId);
  const [inviteToken, setInviteToken] = useState<string | null>(initial.inviteToken);
  const [linkStatus, setLinkStatus] = useState<string | null>(initial.linkStatus);
  const [linkError, setLinkError] = useState<string | null>(initial.linkError);
  const scrubbedQuery = useRef(false);
  const viewRef = useRef(view);
  viewRef.current = view;

  const applyLocation = useCallback(
    (parsed: ReturnType<typeof parseLocation>, pendingInviteWinsView: boolean) => {
      const pending = pendingInviteWinsView && parsed.inviteToken;
      setView(pending ? "session-finder" : parsed.view);
      setRoutedGroupId(pending ? null : parsed.routedGroupId);
      setRoutedGameId(pending ? null : parsed.routedGameId);
      setInviteToken(parsed.inviteToken);
    },
    [],
  );

  useEffect(() => {
    return env.subscribePopState(() => {
      applyLocation(parseLocation(env), false);
    });
  }, [applyLocation, env]);

  useEffect(() => {
    if (!options.isAuthenticated && inviteToken) {
      env.setPendingInvite(inviteToken);
    }
  }, [env, inviteToken, options.isAuthenticated]);

  useEffect(() => {
    if (!options.isAuthenticated || !inviteToken) {
      return;
    }
    if (env.getPendingInvite() === inviteToken) {
      env.clearPendingInvite();
      if (env.getPathname() === "/") {
        env.replaceState(`/invite/${encodeURIComponent(inviteToken)}`);
      }
    }
  }, [env, inviteToken, options.isAuthenticated]);

  useEffect(() => {
    if (!options.ready || scrubbedQuery.current) {
      return;
    }
    const params = new URLSearchParams(env.getSearch());
    if (params.has("view") || params.has("linked") || params.has("link_error")) {
      scrubbedQuery.current = true;
      env.replaceState(env.getPathname());
    }
  }, [env, options.ready]);

  const navigateToView = useCallback(
    (nextView: View, mode: "push" | "replace" = "push") => {
      setRoutedGroupId(null);
      setRoutedGameId(null);
      setView(nextView);
      writePath(env, pathForView(nextView), mode);
    },
    [env],
  );

  const openGameRoute = useCallback(
    (groupId: number, gameId: number, updateHistory?: boolean) => {
      const fromSessionFinder = viewRef.current === "session-finder";
      setView(fromSessionFinder ? "session-finder" : "games");
      setRoutedGroupId(groupId);
      setRoutedGameId(gameId);
      if (updateHistory !== false) {
        writePath(
          env,
          gameDetailPath(groupId, gameId, fromSessionFinder ? "session-finder" : undefined),
        );
      }
    },
    [env],
  );

  const closeGameRoute = useCallback(() => {
    const parsed = parseLocation(env);
    const fromSessionFinder = parsed.view === "session-finder" && parsed.routedGameId !== null;
    setRoutedGroupId(null);
    setRoutedGameId(null);
    setView(fromSessionFinder ? "session-finder" : "games");
    writePath(env, fromSessionFinder ? pathForView("session-finder") : "/games");
  }, [env]);

  const finishInvite = useCallback(() => {
    env.clearPendingInvite();
    env.replaceState("/");
    setInviteToken(null);
    setRoutedGroupId(null);
    setRoutedGameId(null);
    setView("session-finder");
  }, [env]);

  const syncFromLocation = useCallback(() => {
    const parsed = parseLocation(env);
    applyLocation(parsed, true);
    if (parsed.inviteToken) {
      return {
        view: "session-finder" as const,
        routedGroupId: null,
        routedGameId: null,
        inviteToken: parsed.inviteToken,
      };
    }
    return {
      view: parsed.view,
      routedGroupId: parsed.routedGroupId,
      routedGameId: parsed.routedGameId,
      inviteToken: parsed.inviteToken,
    };
  }, [applyLocation, env]);

  const clearLinkFlash = useCallback(() => {
    setLinkStatus(null);
    setLinkError(null);
  }, []);

  return {
    view,
    routedGroupId,
    routedGameId,
    inviteToken,
    linkStatus,
    linkError,
    navigateToView,
    openGameRoute,
    closeGameRoute,
    finishInvite,
    syncFromLocation,
    clearLinkFlash,
  };
}
