import homepage from "./index.html";
import { frontendDevPorts } from "./dev-config";
import { localhostRedirect } from "./local-host";

const { uiPort, apiPort } = frontendDevPorts();
const apiOrigin = `http://127.0.0.1:${apiPort}`;

console.log(`Groop UI http://localhost:${uiPort} (API ${apiOrigin})`);

Bun.serve({
  development: true,
  port: uiPort,
  routes: {
    "/": homepage,
    "/games": homepage,
    "/upcoming": homepage,
    "/discover": homepage,
    "/needs-info": homepage,
    "/settings": homepage,
    "/invite/:token": homepage,
    "/groups/:groupId/games/:gameId": homepage,
  },
  async fetch(req) {
    const canonical = localhostRedirect(req.url);
    if (canonical) {
      return Response.redirect(canonical, 302);
    }
    const url = new URL(req.url);
    const publicName = url.pathname.replace(/^\//, "");
    if (publicName && !publicName.includes("/") && !publicName.includes("..")) {
      const publicFile = Bun.file(new URL(`./public/${publicName}`, import.meta.url));
      if (await publicFile.exists()) {
        return new Response(publicFile);
      }
    }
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
