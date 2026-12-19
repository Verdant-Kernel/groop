import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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

function stubFetch() {
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    const url = requestUrl(input);
    if (url.includes("/api/health")) {
      return jsonResponse({ status: "ok", db: "ok" });
    }
    if (url.includes("/api/me")) {
      return jsonResponse({ title: "Unauthorized", status: 401 }, 401);
    }
    return jsonResponse({ error: "unexpected" }, 500);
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

test("renders health and a Dev Login button when unauthenticated", async () => {
  stubFetch();
  render(<App />);

  await waitFor(() => {
    expect(screen.getByText("Health: ok (db ok)")).toBeDefined();
  });
  expect(screen.getByRole("button", { name: "Dev Login" })).toBeDefined();
});
