import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { Hono } from "hono";
import { validator } from "hono/validator";
import { afterEach, expect, it, vi } from "vitest";
import { app, onError } from "../worker/app";
import { AppObject, appObject } from "../worker/app-object";
import { REASONS } from "../worker/reasons";

const ORIGIN = "https://scoreroost.test";
const send = (path: string, init?: RequestInit) => exports.default.fetch(ORIGIN + path, init);

/** Silences the console and returns all that was written to it. */
function watchConsole() {
  const spies = (["debug", "error", "info", "log", "warn"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  return () => spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join("\n");
}
afterEach(() => vi.restoreAllMocks());

it("answers its health check", async () => {
  const res = await send("/health");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  // A good answer stands for 10 seconds, so that a flood reads nothing. No database is here.
  expect((await app.request("/health", {}, {} as Env)).status).toBe(200);
});

it("sends security headers and no-store with every answer, errors too", async () => {
  for (const path of ["/health", "/api/nothing", "/v1/nothing"]) {
    const { headers } = await send(path);
    expect(headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Strict-Transport-Security")).toContain("max-age=");
    expect(headers.get("Cache-Control")).toBe("no-store");
  }
});

it("refuses a browser write from another origin", async () => {
  const write = (method: string, path: string, origin?: string) => send(path, { method, headers: origin ? { Origin: origin } : {} });
  const strangers = [
    undefined,
    "null",
    "https://evil.test",
    `${ORIGIN}.evil.test`,
    ORIGIN.replace("https://", "https://evil-"),
    ORIGIN.replace("https:", "http:"),
    ORIGIN.slice(0, -1),
  ];
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    for (const path of ["/api/nothing", "/api/nothing/deeper"]) {
      for (const origin of strangers) expect((await write(method, path, origin)).status, `${method} ${path} from ${origin}`).toBe(403);
      // Past the gate there is no such route yet.
      const own = await write(method, path, ORIGIN);
      expect(own.status).toBe(401);
      expect(await own.json()).toMatchObject({ error: "signed_out" });
    }
  }
  expect((await write("POST", "/v1/nothing")).status).toBe(401); // Outside this gate. It asks for a key.
});

it("answers a failure without its cause, and logs the cause", async () => {
  const logged = watchConsole();
  const later = Date.now() + 11_000;
  vi.spyOn(Date, "now").mockReturnValue(later); // The last good answer is over.
  const res = await app.request("/health", {}, {} as Env);
  expect(res.status).toBe(500);
  expect(await res.json()).toMatchObject({ error: "internal" });
  expect(res.headers.get("Cache-Control")).toBe("no-store");

  const line = JSON.parse(logged());
  expect(line).toMatchObject({ event: "request_failed", method: "GET", route: "/health", name: "TypeError", message: expect.stringContaining("prepare") });
  expect(line.stack[0]).toContain("app.ts");
});

it("says not ok when the app object does not answer, and nothing about which part failed", async () => {
  watchConsole();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11_000); // The last good answer is over.
  const ping = vi.spyOn(AppObject.prototype, "ping").mockImplementation(() => {
    throw new Error("no object");
  });
  const res = await send("/health");
  expect(ping).toHaveBeenCalled();
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "internal", message: REASONS.internal });
});

it("asks an object of its own for the health check, which sets no timer", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11_000);
  const ping = vi.spyOn(AppObject.prototype, "ping");
  expect((await send("/health")).status).toBe(200);
  expect(ping).toHaveBeenCalledOnce();
  expect(await runInDurableObject(appObject(env, { id: "health", jurisdiction: "eu" }), (_, { storage }) => storage.getAlarm())).toBeNull();
});

it("answers 503 with a short wait when an app or the database has too many calls at once, and logs it", async () => {
  const logged = watchConsole();
  const fails = (error: Error) => new Hono().onError(onError).get("/", () => Promise.reject(error)).request("/");
  const waits = new Set<number>();
  for (let i = 0; i < 60; i++) {
    for (const error of [Object.assign(new Error("No words that we know."), { overloaded: true }), new Error("D1_ERROR: D1 DB is overloaded. Requests queued for too long.")]) {
      const res = await fails(error);
      expect([res.status, await res.json()]).toEqual([503, { error: "busy", message: REASONS.busy }]);
      waits.add(Number(res.headers.get("Retry-After")));
    }
  }
  expect(Math.min(...waits)).toBeGreaterThanOrEqual(2);
  expect(Math.max(...waits)).toBeLessThanOrEqual(10);
  expect(waits.size).toBeGreaterThan(1); // Or all of them would come back in one second.
  expect(logged()).toContain("request_failed");
  for (const error of [new Error("no such table"), Object.assign(new Error("x"), { overloaded: false })]) expect((await fails(error)).status).toBe(500);
});

it("keeps a player's id and IP address out of the log", async () => {
  const logged = watchConsole();
  const probe = new Hono().onError(onError).post("/v1/players/:id", async (c) => c.json({ body: await c.req.json() }));
  const res = await probe.request("/v1/players/p-123?player=p-123", { method: "POST", body: 'p-123 {"x":1}', headers: { "CF-Connecting-IP": "203.0.113.9" } });
  expect(res.status).toBe(500);
  expect(JSON.parse(logged())).toMatchObject({ route: "/v1/players/:id", name: "SyntaxError" });
  expect(logged()).not.toContain("p-123");
  expect(logged()).not.toContain("203.0.113.9");
});

it("answers a request it cannot read with 400, and logs no failure", async () => {
  const logged = watchConsole();
  const probe = new Hono().onError(onError).post("/v1/events", validator("json", (body) => body), (c) => c.json({ ok: true }));
  const res = await probe.request("/v1/events", { method: "POST", body: "p-123", headers: { "Content-Type": "application/json" } });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: "bad_request" });
  expect(logged()).toBe("");
});

it("ends the stream of a file when only its head was asked for", async () => {
  const cancel = vi.fn();
  const files = new Hono().get("/", () => new Response(new ReadableStream({ cancel })));
  expect(await (await files.request("/", { method: "HEAD" })).text()).toBe("");
  expect(cancel).toHaveBeenCalledOnce(); // Hono before 5.0.5 left it open.
});
