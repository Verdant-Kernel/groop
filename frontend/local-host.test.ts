import { expect, test } from "bun:test";
import { localhostRedirect } from "./local-host";

test("redirects 127.0.0.1 to localhost and keeps path and query", () => {
  expect(
    localhostRedirect("http://127.0.0.1:3000/api/auth/google/callback?code=abc&state=xyz"),
  ).toBe("http://localhost:3000/api/auth/google/callback?code=abc&state=xyz");
});

test("leaves localhost and other hosts unchanged", () => {
  expect(localhostRedirect("http://localhost:3000/")).toBeNull();
  expect(localhostRedirect("http://groop.local:3000/settings")).toBeNull();
});
