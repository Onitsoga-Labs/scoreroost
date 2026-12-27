import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { build } from "../scripts/site";
import { CUP_SETUP } from "../site/tournaments";
import { appObject } from "../worker/app-object";
import { type Actor, createTestApp } from "../worker/apps";
import { addPublicKey } from "../worker/public-keys";
import { setup } from "../worker/schemas";
import { SITE, liveApp, madeStudio, secretFor, worker } from "./agent";

/* The example of /docs/tournaments as it stands on the page: the setup, the server and the web page, with the real Worker behind them. */

const WEB = "https://game.example";
const page = build()["docs/tournaments.md"]!;
const code = (what: string) => page.split(`${what}:\n\n`)[1]!.replace(/^```\w+\n/, "").split("\n```")[0]!;

it("has only setups that a save takes", () => {
  const setups = [...page.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, text]) => JSON.parse(text!)).filter((one) => one.tournaments);
  expect(setups).toHaveLength(2);
  for (const one of setups) expect(setup.safeParse(one).error).toBeUndefined();
  expect(setups[0]).toEqual(CUP_SETUP);
});

it("says that who is taken out of a bracket keeps the prize", () => {
  expect(page).toContain("keeps the place they reached and its prize");
});

it("says in the description of the export that a sign-up counts as a day of play", () => {
  expect(build()["docs/your-data.md"]).toContain("signed up for or played in a tournament");
});

it("runs a whole bracket with the code of the page, and the page shows it", { timeout: 30_000 }, async () => {
  const owner: Actor = { user: "owner of cup-docs", workspace: "cup-docs", role: "owner" };
  await madeStudio("cup-docs");
  const { app: live } = await liveApp(owner, { name: "Card house", origins: [WEB] });
  const app = await createTestApp(env, owner, live);
  if (!app || typeof app === "string" || !("id" in app)) throw new Error("There is no test app.");
  const secret = await secretFor(owner, app);
  const { key } = (await addPublicKey(env.DB, owner, app, { name: "website", origins: [WEB] })) as { key: string };
  let sent = 0;
  const server = async (method: string, path: string, body?: object) => {
    const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "Idempotency-Key": `call-${++sent}` }, body: body && JSON.stringify(body) });
    return (await res.json()) as any;
  };
  const clockTo = async (time: string, more = 0) => {
    const now = await runInDurableObject(appObject(env, app), (object) => (object as unknown as { store: { now(): number } }).store.now());
    expect(await server("POST", "/clock", { forward_minutes: Math.max(1, Math.ceil((Date.parse(time) - now) / 60_000) + more) })).not.toHaveProperty("error");
  };
  // The date of the page passes one day, so the first start is two days from now here.
  const starts = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 2 * 86_400_000).toISOString();
  expect(await server("POST", "/setup", { ...CUP_SETUP, tournaments: [{ ...CUP_SETUP.tournaments[0], starts }] })).toMatchObject({ saved: true });

  await clockTo(new Date(Date.parse(starts) - 86_400_000).toISOString()); // The sign-up opens a day before the start.

  // The code of the server, with the function that a developer writes.
  const started: any[] = [];
  const given = { fetch: worker, process: { env: { SCOREROOST_KEY: secret } }, startGame: async (game: object) => void started.push(game) };
  const run = (text: string, gives: string) => new Function(...Object.keys(given), `${text}\nreturn { ${gives} };`)(...Object.values(given)) as any;
  const { openCup } = run(code("Your server, in JavaScript"), "openCup");
  const { enterFor, startMatches, sendGame } = run(code("Your server, in JavaScript, for sign-up and results"), "enterFor, startMatches, sendGame");
  const id = await vi.waitFor(async () => {
    const found = await openCup("friday-cup");
    expect(found).toBeDefined();
    return found as string;
  }, 5000);
  const at = await server("GET", `/tournaments/${id}`);
  const names = ["ann", "bob", "cat", "dan"];
  for (const name of names) {
    expect(await server("POST", "/events", { player: name, occurred_at: new Date().toISOString(), actions: [{ name: "play" }] })).not.toHaveProperty("error"); // A player is there from the first event on.
    expect(await enterFor(id, name)).toMatchObject({ in: true });
  }
  await clockTo(at.starts_at);

  // The page, with a pretended document that only knows text.
  type Node = { tag: string; textContent: string; children: Node[]; append: (it: Node) => void; replaceChildren: () => void };
  const node = (tag: string): Node => {
    const made: Node = { tag, textContent: "", children: [], append: (it) => void made.children.push(it), replaceChildren: () => void (made.children = []) };
    return made;
  };
  const text = ({ textContent, children }: Node): string => [textContent, ...children.map(text)].join("|");
  const html = code("Your page");
  const show = async () => {
    const box = node("section");
    let drawn = 0;
    const web = {
      document: { getElementById: (name: string) => (html.includes(`id="${name}"`) ? box : null), createElement: node },
      fetch: (url: string) => worker(url.replace("PUBLIC_KEY", key), { headers: { Origin: WEB } }),
      setTimeout: () => ++drawn,
      console: { error: (problem: unknown) => expect(problem).toBeUndefined() },
    };
    new Function(...Object.keys(web), html.split('<script type="module">')[1]!.split("</script>")[0]!)(...Object.values(web));
    await vi.waitFor(() => expect(drawn).toBe(1), 5000);
    return text(box);
  };

  const round = async () => {
    const cup = await server("GET", `/tournaments/${id}`);
    started.splice(0);
    await startMatches({ type: "tournament.round", data: { id, matches: cup.matches.filter((one: any) => one.round === cup.round) } });
    for (const { match, game, players } of [...started]) expect(await sendGame({ id, match, game, winner: players.toSorted()[0] })).toMatch(/^[ab]$/);
    return server("GET", `/tournaments/${id}`);
  };
  const first = await round();
  expect(started).toHaveLength(2);
  const labels = first.players_list.map(({ label }: any) => label);
  const seen = await show();
  expect(seen).toContain("Friday cup|Started");
  expect(seen).toContain("4 of 64 players.");
  for (const label of labels) expect(seen).toContain(label);
  expect(seen).toMatch(/Round 1.* (1:0|0:1) .* won/);

  await clockTo(first.next_at);
  const last = await round();
  await clockTo(last.next_at);
  expect(await server("GET", `/tournaments/${id}`)).toMatchObject({ state: "done" });
  await vi.waitFor(async () => {
    const gold = await Promise.all(names.map(async (name) => (await server("GET", `/players/${name}/progress`)).currencies.find(({ currency }: any) => currency === "gold")?.balance ?? 0));
    expect(gold.toSorted((a, b) => b - a)).toEqual([500, 200, 0, 0]);
    expect(gold[0]).toBe(500);
  }, 5000);
});
