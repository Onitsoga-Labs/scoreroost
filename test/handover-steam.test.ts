import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import type { Actor } from "../worker/apps";
import { saveSteamKey, steamKeyOf } from "../worker/sign-in-ids";
import { Person, SITE } from "./agent";

/* A studio that is handed over keeps its Steam key, and shows it to nobody. The key is made up, and Steam is answered here. */

const KEY = "0123456789abcdef0123456789ABCDEF";
afterEach(() => vi.restoreAllMocks());

it("keeps the Steam key of a studio at a handover, and shows it to nobody", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).startsWith("https://partner.steam-api.com/") ? Response.json({ response: { result: 1, leaderboards: [] } }) : new Response(null, { status: 503 }),
  );
  const logged: string[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
  const mails: string[] = [];
  Object.assign(env, { EMAIL: { send: async (mail: object) => void mails.push(JSON.stringify(mail)) } });

  const person = async (name: string) => {
    const who = new Person(`${name}-hands-steam@scoreroost.test`, false);
    await who.signIn();
    return Object.assign(who, { id: (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))! });
  };
  const seen: string[] = [];
  const call = async (who: Person, method: string, path: string, body?: object) => {
    const res = await who.open(`/api${path}`, { method, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: body && JSON.stringify(body) });
    const text = await res.text();
    seen.push(text);
    return { status: res.status, text };
  };
  const [ann, bob] = [await person("ann"), await person("bob")];
  const ws = JSON.parse((await call(ann, "POST", "/studios", { name: "Night Owl" })).text).id as string;
  await env.DB.prepare("INSERT INTO member VALUES (?, ?, 'admin', 0)").bind(ws, bob.id).run();
  const actor: Actor = { user: ann.id, workspace: ws, role: "owner" };
  expect(await saveSteamKey(env, actor, 480, KEY)).toBeNull();
  const row = () => env.DB.prepare("SELECT * FROM steam_app WHERE workspace = ?").bind(ws).first<{ sealed: string }>();
  const before = (await row())!;
  expect(before.sealed).not.toContain(KEY);

  expect((await call(ann, "POST", `/studios/${ws}/handover`, { receiver: bob.id, name: "Night Owl" })).status).toBe(200);
  expect((await call(bob, "POST", `/studios/${ws}/handover/accept`, {})).status).toBe(200);
  expect(await env.DB.prepare("SELECT user FROM member WHERE workspace = ? AND role = 'owner'").bind(ws).first("user")).toBe(bob.id);

  // The same row, and it still opens for the same studio.
  expect(await row()).toEqual(before);
  expect(await steamKeyOf(env.DB, ws, 480)).toBe(KEY);
  // The new owner and the one before see that there is a key, and not the key. The file of the studio has the number only.
  for (const who of [bob, ann]) {
    for (const path of ["/apps", `/studios/${ws}/sign-in`, `/studios/${ws}/steam`, `/people/${ws}/changes`, `/studios/${ws}/export`]) expect([path, (await call(who, "GET", path)).status]).toEqual([path, 200]);
  }
  expect(seen.some((text) => text.includes('"steam":[480]'))).toBe(true);
  for (const text of [...seen, ...mails, ...logged]) for (const secret of [KEY, before.sealed]) expect(text).not.toContain(secret);
});
