// In front of the bridge: each prompt to a session made by `pi-rune session new` switches its agent
// and model first. The bridge does not serve the agent switch (`POST /api/session/<id>/agent`), so
// the prompt never sends, and records each model switch, which the transcript shows as "Se cambió
// a ...". The demo has one agent and one model: acknowledge both and forward everything else.
const bridge = process.env.DEMO_BRIDGE_URL ?? "http://127.0.0.1:47704";
const port = Number(process.env.DEMO_PROXY_PORT ?? 47701);

Bun.serve({
  hostname: "127.0.0.1",
  port,
  idleTimeout: 0,
  fetch(req) {
    const url = new URL(req.url);
    if (req.method === "POST" && /^\/api\/session\/[^/]+\/(agent|model)$/.test(url.pathname)) return Response.json({ data: true });
    return fetch(bridge + url.pathname + url.search, { method: req.method, headers: req.headers, body: req.body, redirect: "manual" });
  },
});
console.log(`bridge proxy on http://127.0.0.1:${port} -> ${bridge}`);
