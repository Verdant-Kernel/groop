import { useCallback, useEffect, useState } from "react";
import "./api/client";
import "./App.css";
import { devLogin, getMe, listDevUsers, listLoginProviders, logout } from "./api/gen/sdk.gen";
import type { DevUserBody, UserBody } from "./api/gen/types.gen";

type View = "session-finder" | "games" | "upcoming" | "discover" | "needs-info" | "settings";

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

export function App() {
  const [user, setUser] = useState<UserBody | null>(null);
  const [devUsers, setDevUsers] = useState<DevUserBody[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("session-finder");
  const [navOpen, setNavOpen] = useState(false);

  const refresh = useCallback(async () => {
    setError(null);
    const meResult = await getMe();
    setUser(meResult.data ?? null);

    const usersResult = await listDevUsers();
    setDevUsers(usersResult.data ?? []);
    const providersResult = await listLoginProviders();
    setProviders(providersResult.data?.providers ?? []);
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function signInDev(subject: string) {
    setError(null);
    const result = await devLogin({ body: { subject } });
    if (!result.data) {
      setError("Development sign-in failed");
      return;
    }
    setUser(result.data);
    setView("session-finder");
    setNavOpen(false);
  }

  async function signOut() {
    setError(null);
    const result = await logout();
    if (result.error) {
      setError("Sign out failed");
      return;
    }
    setUser(null);
    setNavOpen(false);
  }

  if (!ready) {
    return (
      <main className="boot" data-testid="app-loading">
        Loading…
      </main>
    );
  }

  if (!user) {
    return (
      <main className="sign-in" data-testid="sign-in-screen">
        <div className="sign-in-card">
          <p className="brand">Groop</p>
          <h1>Sign in</h1>
          <p className="lede">Find games your group can play together.</p>
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : null}
          {providers.includes("google") ? (
            <a className="btn primary" href="/api/auth/google/start" data-testid="sign-in-google">
              Continue with Google
            </a>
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
        <p className="group-placeholder" data-testid="group-switcher">
          No Group yet
        </p>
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
              {item.label}
            </button>
          ))}
        </nav>
        <footer className="user-footer" data-testid="user-footer">
          <div>
            <strong>{user.displayName}</strong>
            <span>{user.email}</span>
          </div>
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
        {view === "settings" ? (
          <section className="card" data-testid="profile-settings">
            <h1>Profile Settings</h1>
            <p>
              Email: <span data-testid="profile-email">{user.email}</span>
            </p>
            <p>
              Linked login providers:{" "}
              <span data-testid="profile-providers">{(user.providers ?? []).join(", ")}</span>
            </p>
          </section>
        ) : (
          <section className="card" data-testid={`view-${view}`}>
            <h1>{current.label}</h1>
            <p>This view is a placeholder until later tickets land.</p>
          </section>
        )}
      </main>
    </div>
  );
}
