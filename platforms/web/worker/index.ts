/**
 * md web deployment: a Cloudflare Worker serving the built PWA.
 *
 * Static assets come from the `ASSETS` binding (wrangler `[assets]`);
 * the worker owns `/api/*` so the same deployment can grow a sync or
 * health surface later without moving the app.
 */

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return Response.json(
        { ok: true, app: "md-web", time: Date.now() },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ code: "vault", message: "API endpoint not found" }, { status: 404 });
    }
    return withSecurityHeaders(await env.ASSETS.fetch(request));
  },
};
