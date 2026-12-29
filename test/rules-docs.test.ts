import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { matchRules } from "../site/match-rules";
import { APP } from "../worker/reference";
import { AWAY_ANSWER, AWAY_QUESTION, AWAY_SETUP, AWAY_START, AWAY_TEXT, MODULE_EXPORT, RULES_ANSWERS, RULES_FAIL, RULES_QUESTION, RULES_SETUP, guide } from "../worker/guide";
import { liveRoom } from "../worker/live";
import { misfit, questionOf } from "../worker/live-room/rules";
import { type Kind, begin, step } from "../worker/live-room/referee";
import { gameStandIn, leaveAnswers, roomKind, rulesAnswers, setup } from "../worker/schemas";
import { signature } from "../worker/webhooks";
import { LOTS, connect, inApp, last, newGame, pair, players, say, settle } from "./rooms";

/* The game of /docs/match-rules as it stands on the page: alone, in its own test program, behind its own check of the signature, and in a real room. */

afterEach(() => vi.restoreAllMocks());
const [RULES_JS, WORKER_JS, PLAY_JS, GAME_JS, AWAY_JS, AWAY_LINES, AWAY_GAME] = [...guide("match_rules", APP).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!) as [string, string, string, string, string, string, string];
const alone = (code: string) => code.replace(/^import .*\n/m, "").replace(/^export default /m, "const worker = ").replace(/^export /gm, "");
const { judge, worker } = new Function(`${alone(RULES_JS)}\n${alone(WORKER_JS)}\nreturn { judge, worker };`)() as { judge: (question: object) => any; worker: { fetch: (request: Request, env: object) => Promise<Response> } };
const formOf = (answer: object) => (["no", "void", "result"] as const).find((name) => name in answer) ?? "turn";
const words = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

it("stands on the page as it runs here", () => {
  const page = words(renderToStaticMarkup(matchRules.body));
  for (const code of [RULES_JS, WORKER_JS, PLAY_JS, GAME_JS, AWAY_JS, AWAY_LINES.trim(), AWAY_GAME]) expect(page).toContain(code.trimEnd());
  for (const line of RULES_FAIL.flat()) expect(page).toContain(line.replaceAll("`", ""));
  expect(setup.safeParse(RULES_SETUP).error).toBeUndefined();
  for (const [form, answer] of Object.entries(RULES_ANSWERS)) expect(rulesAnswers[form as keyof typeof rulesAnswers].safeParse(answer).error, form).toBeUndefined();
  // The example of the page is what the rules say.
  expect(judge(RULES_QUESTION)).toEqual(RULES_ANSWERS.turn);
});

it("runs its own test program: a thousand matches", () => {
  const said: string[] = [];
  new Function("console", `${alone(RULES_JS)}\n${alone(PLAY_JS)}`)({ log: (line: string) => said.push(line) });
  expect(said).toEqual([expect.stringMatching(/^1000 matches, \d+ steps$/)]);
});

it("finds a mistake in the rules with that program", () => {
  const broken = alone(RULES_JS).replace("(over && {", "(true && {");
  expect(broken).not.toBe(alone(RULES_JS));
  expect(() => new Function("console", `${broken}\n${alone(PLAY_JS)}`)({ log: () => {} })).toThrow("A player can see the other number.");
});

it("gives only answers that the referee takes, in a hundred matches with moves that don't fit and turns that run out", () => {
  const kind = roomKind.parse(RULES_SETUP.rooms[0]) as Kind;
  const forms = new Set<string>();
  for (let match = 0; match < 100; match++) {
    let now = 1_000_000;
    let id = 0;
    let state = begin("server", kind, [0, 1], 0, now);
    let kept: unknown = null;
    const go = (happening: Parameters<typeof step>[2]) => ({ state } = step(state, kind, happening, now, () => "0"));
    for (const seat of [0, 1]) go({ enter: seat });
    expect(state.phase).toBe("starting");
    go({ start: true });
    for (let n = 0; state.phase === "running"; n++) {
      expect(n).toBeLessThan(2000);
      if (state.rules!.asked === null) {
        const seat = state.rules!.seats[0]!;
        if (match % 5 === 0 && n % 7 === 3) (now = state.turn_ends!), go({ tick: true });
        else go({ seat, say: { id: ++id, round: 1, move: { guess: n % 9 === 5 ? "x" : 1 + Math.floor(Math.random() * 50) } } });
        continue;
      }
      const answer = JSON.parse(JSON.stringify(judge({ type: "room.move", ...questionOf(state), data: null, state: kept })));
      const form = formOf(answer);
      forms.add(form);
      const read = rulesAnswers[form].parse(answer);
      expect(misfit(state, read)).toBeNull();
      if ("state" in read) kept = read.state;
      go({ judged: { answer: read }, of: state.rules!.asked });
    }
    expect(state.verdict).toMatchObject({ why: expect.stringMatching(/^(result|walkover)$/) });
  }
  expect([...forms].sort()).toEqual(["no", "result", "turn"]);
});

it("takes only signed questions, and says yes to a check", async () => {
  const secret = "sr_wh_made-up";
  const send = (body: string, header: string, method = "POST") => worker.fetch(new Request("https://rules.example/", { method, headers: { "ScoreRoost-Signature": header }, ...(method === "POST" && { body }) }), { SCOREROOST_RULES_SECRET: secret });
  const text = JSON.stringify(RULES_QUESTION);
  const now = Date.now();
  const good = await send(text, signature([secret], text, now));
  expect([good.status, await good.json()]).toEqual([200, JSON.parse(JSON.stringify(RULES_ANSWERS.turn))]);
  for (const header of ["", signature(["sr_wh_other"], text, now), signature([secret], `${text} `, now), signature([secret], text, now - 301_000)]) expect((await send(text, header)).status).toBe(401);
  for (const type of ["room.check", "test"]) {
    const body = JSON.stringify({ type });
    expect((await send(body, signature([secret], body, now))).status).toBe(204);
  }
  expect((await send("", "", "GET")).status).toBe(405);
  expect(judge({ ...RULES_QUESTION, state: { ...RULES_QUESTION.state, version: 0 } })).toEqual(RULES_ANSWERS.void);
});

it("plays a match in a real room, with the code of the page on both sides", async () => {
  const url = "https://rules.example/hook";
  const game = await newGame({ rooms: [{ ...RULES_SETUP.rooms[0], seats: { least: 2, most: 2 } }] });
  await players(game, ["ann", "bob"]);
  const hook = await inApp(game, (_, object) => object.saveWebhook({ url, events: ["room.move"], off: false }, LOTS));
  const { secret } = hook as { secret: string };
  const states: any[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    expect(String(input)).toBe(url);
    const res = await worker.fetch(new Request(url, init as RequestInit), { SCOREROOST_RULES_SECRET: secret });
    if (res.status === 200) states.push(((await res.clone().json()) as any).state);
    return res;
  });
  const { room, one: ann, other: bob } = await pair(game, ["ann", "bob"], "guess");
  const drawn: any[][] = [];
  const hear = new Function("match", "drawDuel", `${GAME_JS}\nreturn hearDuel;`)({ seat: 0, late: 0 }, (...said: any[]) => drawn.push(said)) as (message: object) => void;
  ann.heard.forEach(hear);
  const [mine, theirs] = states[0].secrets;
  expect(drawn.at(-1)).toEqual([{ mine, guesses: [] }, true, expect.stringMatching(/^Your turn, \d+ seconds$/)]);
  expect(last(bob, "view").view).toEqual({ mine: theirs, guesses: [] });

  const wrong = theirs === 1 ? 2 : 1;
  await say(ann, { id: 1, move: { guess: 99 } });
  hear(last(ann));
  expect(drawn.at(-1)![2]).toBe("Pick a number from 1 to 50.");
  await say(ann, { id: 2, move: { guess: wrong } });
  await say(bob, { id: 1, move: { guess: mine === 1 ? 2 : 1 } });
  await say(ann, { id: 3, move: { guess: theirs } });
  expect(last(bob, "view").view).toMatchObject({ mine: theirs, theirs: mine });
  expect(last(ann)).toMatchObject({ type: "ended", why: "result", result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
  hear(last(ann));
  expect(drawn.at(-1)![2]).toBe("It's over.");
  expect(await runInDurableObject(liveRoom(env, game.app, room), (_, state) => state.storage.sql.exec("SELECT state_json FROM rules").one())).toEqual({ state_json: null });
});

it("plays a match in a real room with the game of the page as a module in the copy, and no webhook", async () => {
  expect(words(renderToStaticMarkup(matchRules.body))).toContain(MODULE_EXPORT);
  const game = await newGame({ rooms: [{ ...RULES_SETUP.rooms[0], seats: { least: 2, most: 2 } }] });
  await players(game, ["ann", "bob"]);
  await inApp(game, (_, object) => object.saveModule(`${RULES_JS}${MODULE_EXPORT}\n`, { judge: true, room: false, rules: null }, LOTS));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => { throw new Error(`No call to ${input}.`); });
  const { one: ann, other: bob } = await pair(game, ["ann", "bob"], "guess");
  await settle(80);
  const theirs = last(bob, "view").view.mine as number;
  await say(ann, { id: 1, move: { guess: 99 } });
  await settle(80);
  expect(last(ann)).toMatchObject({ type: "no", reason: "rules", said: "not_a_number" });
  await say(ann, { id: 2, move: { guess: theirs } });
  await settle(80);
  expect(last(ann)).toMatchObject({ type: "ended", why: "result", result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
});

/* What a player left behind. The handler of the page, with its last two lines replaced as the page says. */
const away = new Function("judge", `${alone(AWAY_JS)}\nreturn { mayLeave, judgeAway };`)(judge) as { mayLeave: (question: object) => any; judgeAway: (question: object) => any };
const lastTwo = /    if \(question\.type !== "room\.move"\).*\n    return Response\.json\(judge\(question\)\);.*\n/;
const awayWorker = new Function("mayLeave", "judgeAway", `${alone(WORKER_JS).replace(lastTwo, () => AWAY_LINES)}\nreturn worker;`)(away.mayLeave, away.judgeAway) as typeof worker;

it("answers both questions about what a player left behind, as the page shows them", () => {
  expect(WORKER_JS).toMatch(lastTwo);
  for (const one of [AWAY_SETUP, AWAY_TEXT]) expect(setup.safeParse(one).error).toBeUndefined();
  expect(away.mayLeave(AWAY_QUESTION)).toEqual(AWAY_ANSWER);
  expect(leaveAnswers.ok.parse(AWAY_ANSWER)).toEqual(AWAY_ANSWER);
  for (const secret of [0, 51, "8", undefined]) expect(away.mayLeave({ data: { secret } })).toEqual({ no: "not_a_number" });
  const began = away.judgeAway(AWAY_START);
  expect(began).toMatchObject({ turn: { seats: [0] }, state: { secrets: [expect.any(Number), 8] } });
  expect(JSON.stringify(began.views[0])).not.toContain("secret");
  // Without a computer it is the game from before.
  expect(away.judgeAway(RULES_QUESTION)).toEqual(RULES_ANSWERS.turn);
});

it("plays against a number that somebody left behind, in a real room", async () => {
  const url = "https://rules.example/hook";
  const game = await newGame({ rooms: [{ ...AWAY_SETUP.rooms[0], seats: { least: 2, most: 2 } }] });
  await players(game, ["ann", "bob"]);
  const { secret } = (await inApp(game, (_, object) => object.saveWebhook({ url, events: ["room.move"], off: false }, LOTS))) as { secret: string };
  const asked: any[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    expect(String(input)).toBe(url);
    asked.push(JSON.parse(String(init!.body)));
    return awayWorker.fetch(new Request(url, init as RequestInit), { SCOREROOST_RULES_SECRET: secret });
  });
  // The calls of the page, with the app behind them in place of its routes.
  const sent: any[] = [];
  const calls = new Function("call", "state", `${AWAY_GAME}\nreturn { leaveNumber, playAgainst };`)((...said: any[]) => (sent.push(said), {}), {}) as { leaveNumber: (secret: number) => void; playAgainst: (id: string) => void };
  calls.leaveNumber(8);
  expect(sent[0].slice(0, 2)).toEqual(["PUT", "/stand-ins/guess_away"]);
  const { yes: _, ...left } = gameStandIn.parse(sent[0][2]);
  const checked = away.mayLeave(left);
  expect(await inApp(game, (_, object) => object.leaveBehind({ holder: "bob" }, "guess_away", { data: checked.data, card: checked.card }, LOTS))).toMatchObject({ played: 0 });
  const list = (await inApp(game, (_, object) => object.offer("ann", "guess_away"))) as any;
  expect(list.stand_ins).toEqual([expect.objectContaining({ house: false, card: { odd: false } })]);
  calls.playAgainst(list.stand_ins[0].id);
  expect(sent[1].slice(0, 2)).toEqual(["POST", "/rooms/against"]);
  const { room } = (await inApp(game, (_, object) => object.against("ann", sent[1][2], null, LOTS))) as { room: string };
  await settle(80);
  const ann = await connect(game, "ann", room);
  expect(asked[0]).toMatchObject({ type: "room.move", event: { is: "start" }, stand_in: AWAY_START.stand_in });
  expect({ status: ann.status, body: ann.body, hello: ann.heard[0] }).toMatchObject({ status: 101, hello: { view: { guesses: [] }, to_move: [0], seats: [{}, { computer: true, stand_in: true, card: { odd: false } }] } });
  await say(ann, { id: 1, move: { guess: 8 } });
  await settle(80);
  expect(asked.at(-1)).not.toHaveProperty("stand_in");
  expect(last(ann)).toMatchObject({ type: "ended", why: "result", result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
});
