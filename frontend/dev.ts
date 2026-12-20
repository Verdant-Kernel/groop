import homepage from "./index.html";

const apiOrigin = "http://127.0.0.1:8080";

Bun.serve({
  development: true,
  routes: {
    "/": homepage,
  },
  async fetch(req) {
    const url = new URL(req.url);
    if (
      url.pathname.startsWith("/api") ||
      url.pathname.startsWith("/docs") ||
      url.pathname.startsWith("/openapi") ||
      url.pathname.startsWith("/schemas")
    ) {
      const headers = new Headers(req.headers);
      headers.delete("host");
      return fetch(apiOrigin + url.pathname + url.search, {
        method: req.method,
        headers,
        body: req.body,
        redirect: "manual",
      });
    }
    return new Response(Bun.file(new URL("./index.html", import.meta.url)), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
});
