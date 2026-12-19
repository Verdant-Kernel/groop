import { useCallback, useEffect, useState } from "react";
import "./api/client";
import { devLogin, getHealth, getMe } from "./api/gen/sdk.gen";
import type { UserBody } from "./api/gen/types.gen";

type HealthState = { status: string; db: string } | null;

export function App() {
  const [health, setHealth] = useState<HealthState>(null);
  const [user, setUser] = useState<UserBody | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    const healthResult = await getHealth();
    if (healthResult.data) {
      setHealth({ status: healthResult.data.status, db: healthResult.data.db });
    } else {
      setError("Health check failed");
    }

    const meResult = await getMe();
    if (meResult.data) {
      setUser(meResult.data);
    } else {
      setUser(null);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function onDevLogin() {
    setError(null);
    const result = await devLogin();
    if (!result.data) {
      setError("Dev login failed");
      return;
    }
    setUser(result.data);
  }

  return (
    <main>
      <h1>Groop</h1>
      <p>Health: {health ? `${health.status} (db ${health.db})` : "checking…"}</p>
      {error ? <p role="alert">{error}</p> : null}
      {!ready ? <p>Loading session…</p> : null}
      {ready && user ? (
        <p>
          Signed in as {user.displayName} ({user.email})
        </p>
      ) : null}
      {ready && !user ? (
        <button type="button" onClick={() => void onDevLogin()}>
          Dev Login
        </button>
      ) : null}
    </main>
  );
}
