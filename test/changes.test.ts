import { env } from "cloudflare:workers";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { appOfKey, createApp, trail } from "../worker/apps";
import { byKey, noteChange, setupLine } from "../worker/changes";
import type { Changes } from "../worker/contract";
import { Agent, Person, SITE, api, worker } from "./agent";

const { SAYS, manyOf, wordsOf } = Object.values(import.meta.glob("../src/changes.tsx", { eager: true }))[0] as Record<string, any>;
const ann = new Agent("Ann's agent");
const annIn = new Person("ann@scoreroost.test");
const bob = new Person("bob@scoreroost.test");
const newKey = () => {
  const key = `sr_sk_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
  return { key, prefix: key.slice(0, 12) };
};
const hash = async (text: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("hex");
const send = api();

let studio: string;
let app: string;
const { key, prefix } = newKey();
const changes = async (query = "", who = annIn) => (await send(who, "GET", `/api/people/${studio}/changes${query}`)).body as Changes;

beforeAll(async () => {
  await ann.ask(annIn);
  await bob.signIn();
  studio = (await send(annIn, "GET", "/api/apps")).body.workspaces[0].id;
  app = (await send(annIn, "POST", "/api/apps", { name: "Owl", workspace: studio })).body.id;
  expect((await send(annIn, "POST", `/api/apps/${app}/keys`, { name: "server", prefix, hash: await hash(key) })).status).toBe(200);
});

const daily = { key: "daily", title: "Daily", mode: "first", period: "day" };
const v1 = (method: string, path: string, body?: object) =>
  worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));

describe("who changed what", () => {
  it("says for each way into a setup who came that way, and nothing for a check or a save that changes nothing", async () => {
    const boards = `/api/apps/${app}/boards`;
    await send(annIn, "POST", boards, { boards: [daily], check: true });
    await send(annIn, "POST", boards, { boards: [daily] });
    await send(annIn, "POST", boards, { boards: [daily] });
    expect((await v1("POST", "/setup", { boards: [{ ...daily, title: "Daily puzzle" }], streaks: [{ key: "days", title: "Days", on: "solved" }], check: false })).body.saved).toBe(true);
    const client = await ann.connect();
    const said = await client.callTool({ name: "save_boards", arguments: { app, boards: [{ ...daily, key: "best", mode: "best", period: "all" }], check: false } });
    expect(said.isError).toBeFalsy();
    const { lines, apps } = await changes();
    expect(apps).toEqual([{ id: app, name: "Owl" }]);
    expect(lines.slice(0, 3)).toMatchObject([
      { by: "agent", who: annIn.email, you: true, agent: "Ann's agent", what: "setup.save", on: "+board:best", app: { id: app, name: "Owl" } },
      { by: "key", who: "server", you: false, agent: null, what: "setup.save", on: "~board:daily +streak:days" },
      { by: "person", who: annIn.email, you: true, agent: null, what: "setup.save", on: "+board:daily" },
    ]);
    expect(lines.filter(({ what }) => what === "setup.save")).toHaveLength(3);
    expect(wordsOf(lines[1]!)).toBe("Made the streak `days`. Changed the board `daily`.");
    // Neither the address nor the whole key is in what we store.
    const { results } = await env.DB.prepare("SELECT * FROM trail WHERE workspace = ?").bind(studio).all();
    expect(JSON.stringify(results)).not.toMatch(/@|Daily|"server"/);
    expect(JSON.stringify(results)).not.toContain(key);
  });

  it("writes one line a minute for the same change by a key", async () => {
    const { ...found } = (await appOfKey(env.DB, key, () => {}))!;
    await byKey(env.DB, found, "webhook.remove").run();
    await byKey(env.DB, found, "webhook.remove").run();
    await byKey(env.DB, found, "webhook.save").run();
    expect((await changes()).lines.filter(({ what }) => what.startsWith("webhook."))).toHaveLength(2);
    expect(await noteChange(env.DB, "key", found, { refused: "no_webhook" }, "clock.reset")).toEqual({ refused: "no_webhook" });
    expect((await changes()).lines.some(({ what }) => what === "clock.reset")).toBe(false);
  });

  it("names nobody who is not in the studio, and shows nothing of how our mails went", async () => {
    const [{ id }] = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(bob.email).all<{ id: string }>()).results as [{ id: string }];
    const actor = { user: id, workspace: studio };
    await trail(env.DB, actor, "member.leave", null, true).run();
    await trail(env.DB, { user: "scoreroost", workspace: studio }, "studio.wait", null, true).run();
    await trail(env.DB, { user: "scoreroost", workspace: studio }, "studio.limits", null, true).run();
    const { lines } = await changes();
    expect(lines.slice(0, 2)).toMatchObject([{ by: "scoreroost", what: "studio.limits", who: null }, { by: "person", what: "member.leave", who: null, you: false }]);
    expect(JSON.stringify(lines)).not.toContain(bob.email);
  });

  it("is for the owner and the admins, filters by app, and pages without a gap", async () => {
    const at = `/api/people/${studio}/changes`;
    expect((await send(bob, "GET", at)).body.error).toBe("no_workspace");
    for (const [role, status] of [["viewer", 403], ["member", 403], ["admin", 200]] as const) {
      await env.DB.prepare("INSERT INTO member SELECT ?, id, ?, 0 FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(studio, role, bob.email).run();
      expect((await send(bob, "GET", at)).status, role).toBe(status);
    }
    for (const bad of ["?before=x", "?other=1", `?app=${"x".repeat(41)}`]) expect((await send(annIn, "GET", at + bad)).body.error, bad).toBe("bad_request");

    const now = Date.now();
    await env.DB.batch(Array.from({ length: 120 }, (_, i) => env.DB.prepare("INSERT INTO trail (workspace, app, who, what, time) VALUES (?, 'gone-app', 'x', ?, ?)").bind(studio, `board.file b${i}`, now + Math.floor(i / 7))));
    const seen: (string | null)[] = [];
    let before = "";
    for (let page = 0; page < 3; page++) {
      const { lines, next } = await changes(`?app=gone-app${before && `&before=${before}`}`);
      seen.push(...lines.map(({ on }) => on));
      expect(lines.every(({ app }) => app?.id === "gone-app" && app.name === null)).toBe(true);
      before = next ?? "";
    }
    expect(before).toBe("");
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => `b${119 - i}`));
    // Another studio's app: none of its lines, as for one that is not there.
    const bobs = (await send(bob, "GET", "/api/apps")).body.workspaces.find((one: { role: string }) => one.role === "owner").id;
    const other = (await createApp(env.DB, { user: `owner of ${bobs}`, workspace: bobs, role: "owner" }, "Other"))!;
    expect((await changes(`?app=${other.id}`)).lines).toEqual([]);
  });

  it("finds its lines by the index of the studio", async () => {
    const { results } = await env.DB.prepare("EXPLAIN QUERY PLAN SELECT id FROM trail INDEXED BY trail_workspace WHERE workspace = ? AND time <= ? ORDER BY time DESC, id DESC LIMIT 51").bind(studio, 1).all<{ detail: string }>();
    expect(results.map(({ detail }) => detail).join()).toMatch(/USING (COVERING )?INDEX trail_workspace \(workspace=\? AND time<\?\)$/);
  });
});

describe("the words", () => {
  it("exist for each line that the code writes", () => {
    const files = import.meta.glob<string>(["../worker/**/*.ts"], { query: "?raw", import: "default", eager: true });
    const lines = Object.entries(files)
      .filter(([path]) => !/ops\.ts$|reference|guide|contract/.test(path))
      .flatMap(([, text]) => [...text.matchAll(/["'`]((?:app|key|public_key|copy_key|outside_key|signing_key|webhook|clock|player|workspace|studio|invite|member|handover|agent|listing|profile|board|setup|feedback|news|saves|segment|gift_code|crash|creation|room|push|tournament)\.[a-z_]+)(?=["'` ])/g)].map(([, what]) => what!.replace("copy_key.", "copy.").replace("outside_key.", "outside.")));
    const other = ["app.restore", "app.minute", "workspace.offer", "workspace.owner", "workspace.delete", "studio.wait", "studio.warn", "studio.unheard", "studio.budgets_wait", "level.up", "streak.at_risk", "player.days_away", "player.days_known", "player.guest", "feedback.id", "feedback.player", "feedback.sent", "player.deleted", "invite.sent", "segment.away", "board.starts", "board.ends", "gift_code.redeemed", "crash.opened", "creation.waiting", "creation.reported", "creation.decided", "room.outcome_json", "room.turn_json", "room.against_json", "room.finished", "room.move", "room.stand_in", "room.check", "room.result", "push.at", "tournament.round", "tournament.ended"]; // Not in the list of a studio, or no line at all.
    const known = new Set(lines.filter((what) => !other.includes(what)));
    expect(known.size).toBeGreaterThan(40);
    expect([...known].filter((what) => !Object.hasOwn(SAYS, what))).toEqual([]);
  });

  it("group what a save did, and stop at thirty things", () => {
    const said = setupLine({ saved: true, boards: Array.from({ length: 32 }, (_, i) => ({ key: `b${i}`, result: "created" })), names: { result: "changed" } })!;
    expect(said.split(" ")).toHaveLength(32);
    expect(wordsOf({ what: "setup.save", on: said.slice(11) })).toMatch(/`b29`\. And 3 more\.$/);
    expect(setupLine({ saved: true, boards: [{ key: "b", result: "same" }] })).toBeNull();
    expect(setupLine({ saved: false, boards: [{ key: "b", result: "created" }] })).toBeNull();
    expect(wordsOf({ what: "setup.save", on: "~names -goal:first" })).toBe("Changed player names. Turned off the achievement or quest `first`.");
    expect(wordsOf({ what: "setup.save", on: "+value:a ~value:b -value:c -board:d" })).toBe("Made the value `a`. Changed the value `b`. Turned off the board `d`. Removed the value `c`.");
    // An agent said that its person agreed. A name without words stands as it is.
    expect(wordsOf({ what: "setup.save", on: "~unique_visitors !unique_visitors,later" })).toMatch(/An agent did this and said that its person agreed: Unique visitors, later\.$/);
    expect(["full", "send", "read", null].map((on) => wordsOf({ what: "key.add", on }))).toEqual(["Added a secret key.", "Added a secret key for sending only.", "Added a secret key for reading only.", "Added a secret key."]);
    expect(["add", "show", "end"].map((did) => wordsOf({ what: `signing_key.${did}`, on: "2" }))).toEqual(["Made the signing key 2.", "Looked at the signing key 2.", "Ended the signing key 2."]);
    expect(["result (asked for)", "(asked for)"].map((on) => wordsOf({ what: "tournament.fix", on }))).toEqual(["Asked to correct who won a match of a tournament. Reason: The wrong result was sent.", "Asked to correct who won a match of a tournament."]);
    expect(wordsOf({ what: "not.known", on: null })).toBe("not.known");
    expect(renderToStaticMarkup(createElement("p", null, wordsOf({ what: "constructor", on: null })))).toBe("<p>constructor</p>");
  });
});

it("counts the things of a long save, and never folds away what a person agreed to", () => {
  expect(manyOf({ what: "setup.save", on: "+board:a ~board:b -streak:c …24" })).toBe(27);
  expect(manyOf({ what: "setup.save", on: "+board:a !names" })).toBe(0);
  expect(manyOf({ what: "app.create", on: null })).toBe(0);
});
