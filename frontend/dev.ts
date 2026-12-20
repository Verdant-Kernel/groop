import homepage from "./index.html";
import { localhostRedirect } from "./local-host";

const apiOrigin = process.env.GROOP_API_ORIGIN ?? "http://127.0.0.1:8080";
const uiPort = Number(process.env.GROOP_UI_PORT ?? 3000);

Bun.serve({
  port: uiPort,
  development: true,
  routes: {
    "/": homepage,
  },
  async fetch(req) {
    const canonical = localhostRedirect(req.url);
    if (canonical) {
      return Response.redirect(canonical, 302);
    }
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
