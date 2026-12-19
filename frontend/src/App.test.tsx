import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App";
import { getHealth, getMe } from "./api/gen/sdk.gen";
import "./api/client";

afterEach(() => {
  cleanup();
  mock.restore();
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

const personas = [
  { subject: "ada", email: "ada@localhost", displayName: "Ada" },
  { subject: "blake", email: "blake@localhost", displayName: "Blake" },
  { subject: "casey", email: "casey@localhost", displayName: "Casey" },
  { subject: "drew", email: "drew@localhost", displayName: "Drew" },
];

function stubFetch(options?: {
  signedIn?: typeof ada | null;
  devUsers?: boolean;
  google?: boolean;
}) {
  let user = options?.signedIn ?? null;
  const devUsers = options?.devUsers ?? true;
  const google = options?.google ?? true;

  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();

    if (url.includes("/api/health")) {
      return jsonResponse({ status: "ok", db: "ok" });
    }
    if (url.includes("/api/me")) {
      if (!user) {
        return jsonResponse({ title: "Unauthorized", status: 401 }, 401);
      }
      return jsonResponse(user);
    }
    if (url.includes("/api/auth/providers")) {
      return jsonResponse({ providers: google ? ["google"] : [] });
    }
    if (url.includes("/api/dev/users")) {
      if (!devUsers) {
        return jsonResponse({ title: "Not Found", status: 404 }, 404);
      }
      return jsonResponse(personas);
    }
    if (url.includes("/api/dev/login") && method === "POST") {
      const raw = typeof init?.body === "string" ? init.body : "";
      const body = JSON.parse(raw || "{}") as { subject?: string };
      user = body.subject === "blake" ? blake : ada;
      return jsonResponse(user);
    }
    if (url.includes("/api/auth/logout") && method === "POST") {
      user = null;
      return new Response(null, { status: 204 });
    }
    return jsonResponse({ error: "unexpected", url }, 500);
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

test("signed-out User sees Google sign-in and the development persona switcher", async () => {
  stubFetch();
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  expect(screen.getByTestId("sign-in-google").getAttribute("href")).toBe("/api/auth/google/start");
  expect(screen.getByTestId("dev-user-ada")).toBeDefined();
  expect(screen.getByTestId("dev-user-blake")).toBeDefined();
  expect(screen.getByTestId("dev-user-casey")).toBeDefined();
  expect(screen.getByTestId("dev-user-drew")).toBeDefined();
});

test("signed-out User without Google configured does not see the Google button", async () => {
  stubFetch({ google: false });
  render(<App />);

  await waitFor(() => {
    expect(screen.getByTestId("sign-in-screen")).toBeDefined();
  });
  expect(screen.queryByTestId("sign-in-google")).toBeNull();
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
