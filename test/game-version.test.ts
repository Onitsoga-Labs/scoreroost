import { env, exports } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import * as objects from "../worker/app-object";
import { updateFor } from "../worker/game-version";
import { type GameVersions, gameVersion, gameVersions, setup } from "../worker/schemas";
import { liveApp, studioOf, madeStudio } from "./agent";
import { room } from "./room";

/* What a game hears about its own version. The order of versions is in test/seams.test.ts. */

afterEach(() => void vi.restoreAllMocks());

const RULES: GameVersions = gameVersions.parse({ platforms: { ios: { oldest: "1.4", newest: "1.10.0" }, android: { newest: "2.0.0" } }, must: { en: "Update.", de: "Bitte aktualisieren." }, offer: { en: "There is more." } });

it("takes one to three numbers and an end", () => {
  for (const good of ["1", "1.4", "v1.4.0", "2.0.0-beta.2", "1.4+12", "1.4.0-rc.1+7"]) expect(gameVersion.safeParse(good).success, good).toBe(true);
  for (const bad of ["", "1.2.3.4", "1-192.168.100.7", "1.0+a.192.168.100.7", "one", "1..2", "1.4 ", "1.4\n", `1.${"0".repeat(40)}`, "１.4"]) expect(gameVersion.safeParse(bad).success, bad).toBe(false);
});

it("takes rules that can work", () => {
  for (const bad of [{ platforms: {} }, { platforms: { ios: {} } }, { platforms: { fridge: { oldest: "1" } } }, { platforms: { ios: { oldest: "2", newest: "1.9" } } }]) expect(gameVersions.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  expect(gameVersions.parse({ platforms: { ios: { oldest: "1.9", newest: "1.10" } } }).refuse).toBe(false);
  // The two texts in 50 languages fit when they are short, and not with 300 characters each.
  const inAll = (letters: number) => Object.fromEntries(Array.from({ length: 50 }, (_, i) => [String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26)), "x".repeat(letters)]));
  const takes = (letters: number) => gameVersions.safeParse({ platforms: { ios: { oldest: "1" } }, must: inAll(letters), offer: inAll(letters) }).success;
  expect([takes(200), takes(300)]).toEqual([true, false]);
});

it("says fine, offer or must, in the player's language", () => {
  const ask = (platform: string, version: string, language?: string, languages: string[] = []) => updateFor(RULES, { platform, version, language }, languages, "https://store.example/game");
  const store = "https://store.example/game";
  expect(ask("ios", "1.3.9", "de")).toEqual({ state: "must", newest: "1.10.0", text: "Bitte aktualisieren.", store });
  expect(ask("ios", "1.4.0", "de-AT")).toMatchObject({ state: "offer", store });
  expect(ask("ios", "1.3.9", "de-AT").text).toBe("Bitte aktualisieren.");
  expect(ask("ios", "1.3.9", "fr", ["de", "en"]).text).toBe("Bitte aktualisieren.");
  expect(ask("ios", "1.10")).toEqual({ state: "fine", newest: "1.10.0", text: null, store: null });
  expect(ask("ios", "1.11.0").state).toBe("fine");
  expect(ask("android", "1.0")).toMatchObject({ state: "offer" }); // Without `oldest`, nobody has to update.
  expect(ask("web", "0.1")).toEqual({ state: "fine", newest: null, text: null, store: null });
  expect(updateFor(null, { platform: "ios", version: "0.1" }, [], store)).toEqual({ state: "fine", newest: null, text: null, store: null });
  expect(updateFor({ platforms: { ios: { oldest: "2" } }, refuse: false }, { platform: "ios", version: "1" }, [], null)).toEqual({ state: "must", newest: null, text: null, store: null });
});

const LOTS = room(1e9);
async function game(name: string, refuse: boolean) {
  await madeStudio(name, name);
  const made = await liveApp(await studioOf(env.DB, name), { origins: ["https://game.example"] });
  const object = objects.appObject(env, made.app);
  expect(await object.saveSetup(setup.parse({ game_versions: { ...RULES, refuse }, boards: [{ key: "g", title: "G", mode: "best", public: true, unchecked: true, most: 1000, run_code: true, least_seconds: 1 }] }) as never, LOTS)).not.toHaveProperty("refused");
  const ask = async (method: string, path: string, version?: string, more: Record<string, string> = {}, body?: object) => {
    const res = await exports.default.fetch(`https://scoreroost.test/v1/public/${made.key}${path}`, { method, headers: { Origin: "https://game.example", ...(version !== undefined && { "Game-Version": version }), ...(body && { "Content-Type": "application/json" }), ...more }, ...(body && { body: JSON.stringify(body) }) });
    return { status: res.status, headers: res.headers, body: (await res.json().catch(() => null)) as any };
  };
  return { ...made, object, ask };
}

it("refuses what writes from a version that is too old, and nothing else", async () => {
  const { ask } = await game("old versions", true);
  const guest = await ask("POST", "/players", "ios/1.4.0", {}, {});
  expect(guest.status).toBe(200);
  const bearer = { Authorization: `Bearer ${guest.body.secret}` };
  const old = await ask("POST", "/players", "ios/1.3.9");
  expect([old.status, old.body.error, old.headers.get("Access-Control-Allow-Origin")]).toEqual([426, "update_required", "https://game.example"]);
  expect((await ask("POST", "/events", "ios/1.3", { ...bearer, "Idempotency-Key": "k" }, { scores: [{ board: "g", score: 1 }] })).status).toBe(426);
  // No header, one that nobody can read, and a platform without a rule.
  for (const passes of [undefined, "", "ios", "ios/", "ios/1.2.3.4", "1.0.0", "android/0.1", "web/0.1"]) expect((await ask("POST", "/players", passes, {}, {})).status, passes).toBe(200);
  // What reads, and what a player may always do.
  expect((await ask("GET", "/config", "ios/1.0")).status).toBe(200);
  expect((await ask("PUT", "/player/segments", "ios/1.0", bearer, { on: false })).status).toBe(200);
  expect((await ask("DELETE", "/player", "ios/1.0", bearer)).status).toBeLessThan(300);
});

it("refuses nothing without the switch, or when the app does not answer", async () => {
  const off = await game("versions off", false);
  expect((await off.ask("POST", "/players", "ios/0.1", {}, {})).status).toBe(200);
  const { updateStop } = await import("../worker/public");
  const broken = { APP: { jurisdiction: () => { throw new Error("made up"); } } } as never;
  expect(await updateStop(broken, { ...off.app, id: "never-asked" } as never, "ios/0.1")).toBe(false);
});

it("asks the app once in 30 seconds", async () => {
  const { updateStop } = await import("../worker/public");
  const made = await game("versions kept", true);
  expect(await updateStop(env, made.app, "ios/0.1")).toBe(true);
  await made.object.saveSetup(setup.parse({ game_versions: null }) as never, LOTS);
  expect(await updateStop(env, made.app, "ios/0.1")).toBe(true);
  vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ["Date"] });
  try {
    expect(await updateStop(env, made.app, "ios/0.1")).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
