import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { ASKED, type Change, HOOK, LOOKS, MAKES, MANAGES, NEWS, NOBODY, READ, ROUND, SHORT, TRAIL, boardOf, streakOf } from "../site/market/talk";
import { inWords } from "../worker/app-object/board";
import { streakInWords } from "../worker/app-object/setup";
import { changesOf } from "../worker/changes";
import { REASONS } from "../worker/reasons";
import { settingsOf } from "../worker/reference";
import { streak } from "../worker/schemas";
import { Agent, Person, SITE, worker } from "./agent";

const { wordsOf } = Object.values(import.meta.glob("../src/changes.tsx", { eager: true }))[0] as Record<string, any>;

/* The page /agents shows a conversation. Here a real agent makes the same calls, and the copy answers what the page prints. */

it("goes as the page tells it, with every change of mind", async () => {
  await env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('sign_ups_per_day', '10')").run();
  const agent = new Agent("Puzzle agent");
  await agent.ask(new Person("nest@market.test"));
  const app = (await agent.use("create_app", { name: "Puzzle" })).body.app as string;

  for (const asked of [[], ["weekly"], ["best"], ["weekly", "best"]] as Change[][]) {
    const { body } = await agent.use("save_boards", { app, check: true, boards: [boardOf(asked)] });
    expect(body).toMatchObject({ saved: false, boards: [{ reads: inWords(settingsOf(boardOf(asked))) }] });
  }
  for (const asked of [[], ["freezes"]] as Change[][]) {
    const { body } = await agent.use("save_setup", { app, check: true, streaks: [streakOf(asked)] });
    expect(body).toMatchObject({ saved: false, streaks: [{ reads: streakInWords(streak.parse(streakOf(asked))) }] });
  }
  expect((await agent.use("get_setup", { app })).body).toMatchObject({ boards: [], streaks: [] });

  expect((await agent.use("save_boards", { app, boards: [boardOf([])] })).body.saved).toBe(true);
  expect((await agent.use("save_setup", { app, streaks: [streakOf([])] })).body.saved).toBe(true);
  const test = (await agent.use("create_test_app", { app })).body.app as string;
  expect((await agent.use("get_setup", { app: test })).body).toMatchObject({ boards: [{ key: "fastest" }], streaks: [{ key: "puzzle-days" }] });
  const key = `sr_sk_${randomBytes(32).toString("base64url")}`;
  expect((await agent.use("add_key", { app: test, name: "server", prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") })).body.added).toBe(true);

  const now = new Date().toISOString();
  const round = { player: "maybe-a-name", occurred_at: now, scores: [{ board: "fastest", score: ROUND }], actions: [{ name: "puzzle_done" }] };
  const sent = await worker(`${SITE}/v1/events`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": "round-1" }, body: JSON.stringify(round) });
  expect(await sent.json()).toMatchObject({ scores: [{ result: "counted" }] });
  const read = await agent.use("read_board", { app: test, board: "fastest" });
  expect(read.body).toEqual({ ...READ, period: now.slice(0, 10), list: [{ ...READ.list[0], handle: expect.stringMatching(/^[\w-]{12}$/) }] });
  expect(read.text).not.toContain("maybe-a-name");

  // A whole key, put together here so that no file of ours holds one.
  const whole = await agent.use("save_webhook", { ...HOOK(`${SHORT.slice(0, -1)}-that-opens-nothing-at-all`), app });
  expect(whole).toMatchObject({ isError: true, body: { error: "key_in_chat", message: REASONS.key_in_chat } });
  expect((await agent.use("get_status", { app })).body).not.toHaveProperty("webhooks");

  const { user, workspace } = (await env.DB.prepare("SELECT m.user, m.workspace FROM member m JOIN user u ON u.id = m.user WHERE u.email = 'nest@market.test'").first<{ user: string; workspace: string }>())!;
  const { lines } = await changesOf(env.DB, { user, workspace, role: "owner" }, {});
  expect(lines.slice(0, TRAIL.length).map((line) => ({ app: line.app!.name, words: wordsOf(line), agent: line.agent, you: line.you }))).toEqual(TRAIL.map((line) => ({ ...line, agent: "Puzzle agent", you: true })));
});

it("names every tool, and none of them does what the page says that none does", async () => {
  const agent = new Agent("Another agent");
  await agent.ask(new Person("tools@market.test"));
  const { tools } = await (await agent.connect()).listTools();
  const looks = tools.filter(({ annotations }) => annotations?.readOnlyHint).map(({ name }) => name);
  expect(looks.sort()).toEqual(LOOKS.toSorted());
  expect(tools.map(({ name }) => name).filter((name) => !looks.includes(name)).sort()).toEqual([...MAKES, ...MANAGES].sort());
  // `delete_news` has a verb of the page, and none of the things that it names.
  for (const one of NOBODY) {
    const [verb, ...things] = one.toLowerCase().split(" ").filter((word) => word.length > 2);
    expect(tools.filter(({ name }) => name.includes(verb!) && things.some((thing) => name.includes(thing))), one).toEqual([]);
  }
});

it("asks before news goes live, in the words of the page", async () => {
  const [agent, person] = [new Agent("Manager"), new Person("news@market.test")];
  await agent.ask(person, { manage: true });
  const app = (await agent.use("create_app", { name: "Puzzle" })).body.app as string;
  expect((await agent.use("save_setup", { app, messages: {}, person_agreed: ["inbox"] })).body.saved).toBe(true);
  const ends = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const news = { app, message: NEWS, ends, publish: true };
  expect((await agent.use("save_news", news)).body).toMatchObject({ error: "ask_first", ask: ASKED(`${ends.slice(0, 16).replace("T", " ")} UTC`) });
  expect((await agent.use("list_news", { app })).body.news).toEqual([]);
  expect((await agent.use("save_news", { ...news, person_agreed: true })).body.published).toBe(true);

  // What stands under "Only with “Manage everything”" is refused without it.
  const other = new Agent("Not a manager");
  await other.ask(person);
  const inputs: Record<string, object> = { save_studio: { name: "Mine" }, save_app: { app, name: "Mine" }, set_counter: { app, counter: "all", set: 1 }, delete_news: { app, news: 1 } };
  for (const tool of MANAGES) expect((await other.use(tool, inputs[tool]!)).body.error, tool).toBe("not_managing");
});
