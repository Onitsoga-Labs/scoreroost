import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { countEvent } from "../worker/app-object/score";
import { rulesOf } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { type App, createApp } from "../worker/apps";
import { messageSend, newsInput, pushDevice, setup } from "../worker/schemas";
import { studioOf } from "./agent";
import { room } from "./room";

/* An app that is in D1 too, and a stand-in for Apple, Google and the makers of browsers. All people, ids and tokens are made up. */

export const LOTS = room(1e9);
export const P256DH = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const AUTH = "BTBZMqHH6r4Tts7J_aSIgg";
export const browserAt = (name: string, host = "updates.push.services.mozilla.com") => ({ channel: "web" as const, address: `https://${host}/wpush/v2/${name}`, keys: { p256dh: P256DH, auth: AUTH } });

export type Asked = { url: string; headers: Headers; body: Buffer };
export type Inside = { store: Store; app: AppObject; id: string; save: (more: object) => Promise<any>; score: (player: string, points?: number, more?: object) => any; device: (player: string, more?: object) => Promise<any>; choose: (player: string, more: object) => Promise<any>; number: (player: string) => number; send: (more: object) => Promise<any>; news: (more: object, id?: number) => Promise<any>; waits: () => Record<string, unknown>[] };
export const iso = (ms: number) => new Date(ms).toISOString();

const moments = <T extends object>(sent: T) => Object.fromEntries(Object.entries(sent).map(([name, value]) => [name, ["at", "ends", "starts"].includes(name) && typeof value === "number" ? iso(value) : value]));
let count = 0;
/** An app with push on, and everything that a test needs of it. `messages` is what the setting has besides. */
export async function withPush<T>(run: (at: Inside) => T | Promise<T>, { push = {}, templates = [], more = {}, test = false }: { push?: object | null; templates?: object[]; more?: object; test?: boolean } = {}): Promise<T> {
  const actor = await studioOf(env.DB, `push owner ${++count}`);
  const made = (await createApp(env.DB, actor, "Game")) as App;
  if (test) await createApp(env.DB, actor, "Live");
  if (test) await env.DB.prepare("UPDATE app SET test_of = (SELECT id FROM app WHERE workspace = ?1 AND id <> ?2) WHERE id = ?2").bind(actor.workspace, made.id).run();
  return runInDurableObject(appObject(env, made), async (app, { storage }) => {
    const { store } = app;
    let key = 0;
    const save = (sent: object) => app.saveSetup(setup.parse(sent) as never, LOTS);
    const said = await save({ boards: [{ key: "b", title: "Sprint", mode: "best", period: "week" }], ...more, messages: { templates, push: push && { quiet: null, web: true, ...push } } });
    if (!("saved" in said)) throw new Error(JSON.stringify(said));
    void rulesOf(store);
    const at: Inside = {
      store, app, id: made.id, save,
      score: (player, points = 1, sent = {}) => countEvent(store, { player, key: `${key++}`, at: store.now(), scores: [{ board: "b", score: points }], ...sent } as never, LOTS, store.now()),
      device: (player, sent = {}) => app.setDevice({ id: player }, pushDevice.parse({ yes: true, zone: "UTC", ...browserAt(player), ...sent }), LOTS),
      choose: (player, sent) => app.setPush({ id: player }, sent, LOTS),
      number: (player) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", player)[0]!.number,
      // `at` and `ends` are sent as moments of the app's clock.
      send: (sent) => app.sendMessages(messageSend.parse(moments({ players: ["ann"], message: { title: "Hello", text: "Your turn." }, push: true, ...sent })), `k${key++}`, LOTS),
      news: (sent, news) => app.saveNews(newsInput.parse(moments({ message: { title: "News", text: "A new cup." }, ends: store.now() + 5 * 86_400_000, push: {}, ...sent })), { id: news } as never, LOTS),
      waits: () => store.all("SELECT * FROM push ORDER BY due, player, kind, key"),
    };
    // Whatever the save set runs when the test says so.
    await storage.deleteAlarm();
    return run(at);
  });
}

/** Answers every call to the outside, and keeps what was asked. */
export function outside(answer: (asked: Asked, n: number) => Response | Promise<Response> = () => new Response(null, { status: 201 })) {
  const asked: Asked[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const one = { url: String(input), headers: new Headers(init?.headers), body: Buffer.from(await new Response(init?.body as BodyInit).arrayBuffer()) };
    asked.push(one);
    return answer(one, asked.length);
  });
  return asked;
}
