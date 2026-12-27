import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { restrictPlayer } from "../worker/app-object/hidden";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, lastEvents, placesOf } from "../worker/app-object/person";
import { reportedNames } from "../worker/app-object/player";
import { countEvent } from "../worker/app-object/score";
import { DAY, type Store } from "../worker/app-object/store";
import { readTeam } from "../worker/app-object/team";
import { type Actor, type App, createApp, createTestApp, opensUp } from "../worker/apps";
import { OURS, aboutName, kindsOf, weighBoth, wordingState } from "../worker/clef-words";
import { tryWords } from "../worker/clef";
import { COUNTRIES, countryName, countryOf } from "../worker/countries";
import { addPublicKey } from "../worker/public-keys";
import { restoreRules } from "../worker/restore-rules";
import { event, lookChange, setup, wordingTry } from "../worker/schemas";
import { madeStudio, worker } from "./agent";
import { room } from "./room";

/* The AI check of names from the player's country, with a pretended model. Nothing here reaches a real one. All names and ids are made up. */

const LOTS = room(1e9);
const FLASH = "@cf/cloudflare/clef-flash";
type Kinds = { sexual?: number; hate?: number; insult?: number; staff?: number; advert?: number };
type Asked = { state: Record<string, string>; questions: Record<string, { instructions: string }> };
/** What both models say: for the world, and for the player's country. Null: no answer to that question. */
let says: Record<string, [world: Kinds, there?: Kinds | null] | Error>;
const answer = (kinds: Kinds) => ({ probabilities: { ok: 0.5, sexual: 0, hate: 0, insult: 0, staff: 0, advert: 0, ...kinds } });
const run = vi.fn(async (_model: string, { state, questions }: Asked, _options: unknown) => {
  const said = says[state.player_name!] ?? [{}, {}];
  if (said instanceof Error) throw said;
  const [world, there] = said;
  return { answers: { kind: answer(world), ...(questions.kind_there && there !== null && { kind_there: answer(there ?? {}) }) }, usage: { prompt_tokens: 500 } };
});
const theirs = (env as { AI?: unknown }).AI;
const model = (value: unknown) => void Object.defineProperty(env, "AI", { configurable: true, enumerable: true, writable: true, value });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2038-02-01T12:00:00Z") });
  says = {};
  run.mockClear();
  model({ run });
});
afterEach(async () => {
  model(theirs);
  vi.useRealTimers();
  vi.restoreAllMocks();
  await env.DB.prepare("DELETE FROM usage_day").run();
});
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Name and country of each call, small model first. */
const asked = () => run.mock.calls.map(([model, { state }]) => [model === FLASH ? "small" : "large", state.player_name, state.player_country]);

let apps = 0;
type Made = { app: App; actor: Actor; object: ReturnType<typeof appObject> };
const inside = <T>({ object }: Made, work: (store: Store, app: AppObject) => T) => runInDurableObject(object, (app) => work(app.store, app));
const save = ({ object }: Made, sent: object) => object.saveSetup(setup.parse(sent) as never, LOTS) as Promise<any>;
async function newApp(checks: object = { names: true, country: true }, names: object = { from: "everyone", change_days: 0 }): Promise<Made> {
  const studio = `country${++apps}`;
  await madeStudio(studio);
  const actor: Actor = { user: `owner of ${studio}`, workspace: studio, role: "owner" };
  const app = (await createApp(env.DB, actor, "Checked"))!;
  const made = { app, actor, object: appObject(env, app) };
  expect(await save(made, { names, checks, teams: { size: 5 }, boards: [{ key: "b", title: "B", mode: "best", public: true }, { key: "arcade", title: "Arcade", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true }] })).toMatchObject({ saved: true });
  return made;
}
async function rounds(made: Made, times = 1) {
  for (let i = 0; i < times; i++) {
    wait(2000);
    await runDurableObjectAlarm(made.object);
  }
}
const newGuest = async ({ object }: Made) => ((await object.startGuest(LOTS)) as { player: string }).player;
const choose = async ({ object }: Made, id: string, name: string, country: string | null = null) => (wait(1), (await object.setGuestName(id, { name, check: false }, LOTS, country)) as any);
const server = async ({ object }: Made, id: string, name: string, country?: string | null, byPlayer = false) => (wait(1), (await object.look(id, undefined, Date.now(), LOTS, name, byPlayer, country)) as any);
const shown = (made: Made, id: string) => inside(made, (store) => store.all<{ name: string | null }>("SELECT name FROM player WHERE external_id = ?", id)[0]?.name ?? null);
const stored = (made: Made) => inside(made, (store) => store.all<{ name: string; state: string; country: string | null }>("SELECT name, state, country FROM name_check ORDER BY name"));

describe("the countries", () => {
  it("are a closed list with an English name for each", () => {
    expect(new Set(COUNTRIES).size).toBe(COUNTRIES.length);
    expect(COUNTRIES.length).toBe(250); // The 249 of ISO 3166, and Kosovo.
    for (const code of COUNTRIES) expect(countryName(code), code).not.toBe(code);
    expect(["PT", "pt", "XX", "T1", "ZZ", "Portugal", "P", "", " PT", null, undefined, 7, {}].map(countryOf)).toEqual(["PT", "PT", ...Array(11).fill(null)]);
  });

  it("never cost a call: an unknown one counts as none", () => {
    const at = "2038-02-01T12:00:00Z";
    for (const country of ["PT", "XX", "T1", "nowhere", "", null, undefined]) {
      expect(event.safeParse({ player: "p", occurred_at: at, name: "Ann", country, scores: [{ board: "b", score: 1 }] }).success, String(country)).toBe(true);
      expect(lookChange.safeParse({ name: "Ann", country, occurred_at: at }).success, String(country)).toBe(true);
    }
    expect(lookChange.safeParse({ country: "PT", occurred_at: at }).success).toBe(false); // Alone it says nothing.
    expect(wordingTry.safeParse({ part: "names", text: "Ann", country: "PT" }).success).toBe(true);
    for (const wrong of [{ part: "names", text: "Ann", country: "XX" }, { part: "texts", text: "Ann", country: "PT" }]) expect(wordingTry.safeParse(wrong).success).toBe(false);
  });
});

describe("the question", () => {
  it("is asked twice with a country, which stands in a field and in no question", () => {
    const plain = aboutName("Ann");
    const both = aboutName("Ann", OURS.names, "Portugal");
    expect(both.state).toEqual({ player_name: "Ann", read_as: "ann", player_country: "Portugal" });
    expect(both.questions.kind).toEqual(plain.questions.kind);
    expect((both.questions as any).kind_there).toEqual({ ...plain.questions.kind, instructions: OURS.names.question_there });
    expect(JSON.stringify(both.questions)).not.toContain("Portugal");
    expect(plain).not.toHaveProperty("questions.kind_there");
    expect(JSON.stringify(plain)).not.toContain(OURS.names.question_there);
  });

  it("can have other words, and an app with a country hears what they cost with it", () => {
    const mine = { question_there: "What do people there think of it?" };
    expect((aboutName("Ann", { ...OURS.names, ...mine }, "Portugal").questions as any).kind_there.instructions).toBe(mine.question_there);
    const long = { question_there: "x".repeat(300) };
    expect(wordingState("names", long).times).toBe(1);
    expect(wordingState("names", long, true).times).toBeGreaterThan(1);
  });
});

describe("the table", () => {
  const weigh = (world: Kinds, there: Kinds | null, large = true) => weighBoth(kindsOf({ answers: { kind: answer(world) } })!, there && kindsOf({ answers: { kind: answer(there) } }), large);

  it("weighs both answers of the large model", () => {
    const [fine, doubt, bad] = [{ insult: 0.1 }, { insult: 0.6 }, { insult: 0.9 }];
    const results = [
      [fine, fine, "ok"], [bad, bad, "refuse"], [bad, fine, "unsure"], [fine, bad, "refuse"],
      [doubt, fine, "unsure"], [fine, doubt, "unsure"], [doubt, doubt, "unsure"], [bad, doubt, "unsure"], [doubt, bad, "unsure"],
    ] as const;
    for (const [world, there, result] of results) expect(weigh(world, there)?.result, JSON.stringify([world, there])).toBe(result);
    expect(weigh(bad, fine)).toEqual({ result: "unsure", kind: "insult", at_home: true });
    for (const [world, there] of results.filter(([world, there]) => !(world === bad && there === fine))) expect(weigh(world, there)).not.toHaveProperty("at_home");
  });

  it("goes by the world only for staff and adverts", () => {
    expect(weigh({ staff: 0.9 }, {})).toEqual({ result: "refuse", kind: "staff" });
    expect(weigh({ advert: 0.9 }, {})).toEqual({ result: "refuse", kind: "advert" });
    expect(weigh({}, { staff: 0.99, advert: 0.99 })).toMatchObject({ result: "ok" });
    // An ordinary word at home, and still an advert.
    expect(weigh({ insult: 0.9, advert: 0.9 }, {})).toEqual({ result: "refuse", kind: "advert" });
    expect(weigh({ insult: 0.9, staff: 0.6 }, {})).toMatchObject({ result: "unsure" });
  });

  it("needs both under the doubt to let the small model pass a name", () => {
    expect(weigh({ hate: 0.29 }, { hate: 0.29 }, false)).toMatchObject({ result: "ok" });
    expect(weigh({ hate: 0.3 }, {}, false)).toBeNull();
    expect(weigh({}, { hate: 0.3 }, false)).toBeNull();
  });

  it("is the one from before without a country", () => {
    expect(weigh({ insult: 0.9 }, null)).toEqual({ result: "refuse", kind: "insult" });
    expect(weigh({ insult: 0.6 }, null)).toEqual({ result: "unsure", kind: "insult" });
  });
});

describe("a name with a country", () => {
  it("is refused, shows, or shows and is on the list, and the list names no country", async () => {
    const made = await newApp();
    const [bad, fine] = [{ insult: 0.9 }, { insult: 0.1 }];
    says = { Wrenna: [fine, fine], Larkin: [bad, bad], Kestrel: [bad, fine], Finchley: [fine, bad], Ramona: [{ insult: 0.6 }, fine] };
    const ids: Record<string, string> = {};
    for (const name of Object.keys(says)) await choose(made, (ids[name] = await newGuest(made)), name, "PT");
    expect((await stored(made)).map(({ country }) => country)).toEqual(Array(5).fill("PT"));
    await rounds(made);
    expect(await Promise.all(Object.values(ids).map((id) => shown(made, id)))).toEqual(["Wrenna", null, "Kestrel", null, "Ramona"]);
    const { of, list } = await inside(made, reportedNames);
    expect([of, Object.fromEntries(list.map(({ name, at_home }) => [name, at_home]))]).toEqual([2, { Kestrel: true, Ramona: undefined }]);
    expect(JSON.stringify(list)).not.toMatch(/"PT"|Portugal|country/);
    // The answer took it away.
    expect((await stored(made)).filter(({ country }) => country)).toEqual([]);
    expect(asked()).toContainEqual(["small", "Wrenna", "Portugal"]);
    // A report by a visitor changes nothing on it, and the developer keeps it.
    await made.object.decideName(ids.Kestrel!, "keep", LOTS, "Kestrel");
    expect((await inside(made, reportedNames)).list.map(({ name }) => name)).toEqual(["Ramona"]);
  });

  it("is judged for the world only when no country is known, and that is no doubt", async () => {
    const made = await newApp();
    const all = { a: undefined, b: null, c: "XX", d: "T1", e: "nowhere", f: "", g: "DE" };
    for (const [id, country] of Object.entries(all)) await server(made, id, `Bird${id}`, country);
    await rounds(made, 2);
    expect(Object.fromEntries(asked().map(([, name, country]) => [name, country]))).toEqual({ Birda: undefined, Birdb: undefined, Birdc: undefined, Birdd: undefined, Birde: undefined, Birdf: undefined, Birdg: "Germany" });
    expect(await inside(made, reportedNames)).toMatchObject({ of: 0 });
  });

  it("asks as before while the switch is off, and stores nothing", async () => {
    const made = await newApp({ names: true });
    await server(made, "a", "Wrenna", "PT");
    expect(await stored(made)).toEqual([{ name: "Wrenna", state: "waiting", country: null }]);
    await rounds(made);
    expect(run.mock.calls[0]![1]).toEqual({ model: "clef-flash", ...aboutName("Wrenna") });
    // Alone the switch does nothing: no name is checked, and none waits.
    const alone = await newApp({ country: true });
    expect(await server(alone, "a", "Wrenna", "PT")).toEqual({ ok: true, name: { result: "set" } });
    expect(await stored(alone)).toEqual([]);
  });

  it("comes with an event too, and the log of events has none of it", async () => {
    const made = await newApp(undefined, { from: "server" });
    const sent = { player: "p", key: "k1", at: Date.now(), name: "Wrenna", country: "PT", scores: [{ board: "b", score: 1 }] };
    expect(await made.object.record(sent, LOTS)).toMatchObject({ name: { result: "set", check: "waiting" } });
    expect(await stored(made)).toMatchObject([{ country: "PT" }]);
    const whole = await inside(made, (store) => JSON.stringify([lastEvents(store, Date.now()), store.all("SELECT * FROM event_log"), store.all("SELECT * FROM outbox")]));
    expect(whole).toContain("k1");
    expect(whole).not.toMatch(/"PT"|country/);
  });

  it("is of the place where the player was at that change, also with two changes at once", async () => {
    const made = await newApp();
    const id = await newGuest(made);
    await choose(made, id, "Wrenna", "PT");
    await choose(made, id, "Larkin", "JP"); // The first one is replaced before anybody looked.
    expect(await stored(made)).toEqual([{ name: "Larkin", state: "waiting", country: "JP" }]);
    await choose(made, id, "LARKIN"); // The same name without a country.
    expect(await stored(made)).toMatchObject([{ country: null }]);
    await choose(made, id, "Kestrel", "JP");
    await rounds(made);
    expect(asked()).toEqual([["small", "Kestrel", "Japan"]]);
    // With a wrong country, as through a VPN, an ordinary name is on the list at most when it is bad for the world only.
    says = { Finchley: [{ insult: 0.9 }, {}] };
    await choose(made, id, "Finchley", "US");
    await rounds(made);
    expect(await shown(made, id)).toBe("Finchley");
  });

  it("is the same for a team", async () => {
    const made = await newApp();
    says = { "Red Foxes": [{ insult: 0.9 }, {}] };
    await made.object.saveTeam("t", "Red Foxes", LOTS, "BR");
    expect(await stored(made)).toMatchObject([{ country: "BR" }]);
    await rounds(made);
    expect(asked()[0]).toEqual(["small", "Red Foxes", "Brazil"]);
    expect((await inside(made, reportedNames)).teams).toMatchObject([{ team: "t", at_home: true }]);
    expect(JSON.stringify(await inside(made, (store) => readTeam(store, "t")))).not.toMatch(/"BR"|country/);
  });

  it("has no answer when the model answers one question of the two, and is looked at again with its country", async () => {
    const made = await newApp();
    const id = await newGuest(made);
    says = { Wrenna: [{}, null] };
    await choose(made, id, "Wrenna", "PT");
    await rounds(made);
    expect(await shown(made, id)).toBeNull();
    expect(await stored(made)).toEqual([{ name: "Wrenna", state: "waiting", country: "PT" }]);
    says = { Wrenna: [{ insult: 0.9 }, { insult: 0.9 }] };
    wait(3_600_000);
    await rounds(made);
    expect(await shown(made, id)).toBeNull();
    expect(await stored(made)).toEqual([{ name: "Wrenna", state: "refused", country: null }]);
  });

  it("costs what its bytes say, because nobody measured it", async () => {
    // What is taken before the call shows while the model answers.
    const taken = async (country: string | null) => {
      const made = await newApp();
      let most = 0;
      run.mockImplementationOnce(async () => {
        most = (await env.DB.prepare("SELECT neurons FROM usage_day WHERE app = ?").bind(made.app.id).first<number>("neurons"))!;
        throw new Error("3040: busy");
      });
      await server(made, "a", "Wrenna", country);
      await rounds(made);
      return most;
    };
    expect(await taken(null)).toBe(2);
    expect(await taken("PT")).toBe(Math.ceil((new TextEncoder().encode(JSON.stringify(aboutName("Wrenna", OURS.names, "Portugal"))).length / 1e6) * 3455));
  });
});

describe("the country goes", () => {
  const waiting = async (made: Made) => {
    const id = await newGuest(made);
    await choose(made, id, "Wrenna", "PT");
    return id;
  };
  const none = async (made: Made) => expect((await stored(made)).filter(({ country }) => country)).toEqual([]);

  it("with the switch, also while names wait and the model is asked", async () => {
    const made = await newApp();
    const id = await waiting(made);
    await save(made, { checks: { country: false } });
    expect(await stored(made)).toEqual([{ name: "Wrenna", state: "waiting", country: null }]);
    await rounds(made);
    expect(asked()).toEqual([["small", "Wrenna", undefined]]);
    expect(await shown(made, id)).toBe("Wrenna");

    // It goes off while the model has the name, and the model fails: the name waits, without the country from before.
    await save(made, { checks: { country: true } });
    await choose(made, id, "Kestrel", "PT");
    let gone = false;
    run.mockImplementationOnce(async () => {
      while (!gone) await scheduler.wait(5);
      throw new Error("made up");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    wait(2000);
    const alarm = runDurableObjectAlarm(made.object);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    await save(made, { checks: { country: false } });
    gone = true;
    await alarm;
    expect(await stored(made)).toEqual([{ name: "Kestrel", state: "waiting", country: null }]);
  });

  it("with the whole check, with names, and with the player", async () => {
    for (const off of [{ checks: { names: false } }, { names: false }]) {
      const made = await newApp();
      await waiting(made);
      await save(made, off);
      await none(made);
    }
    const made = await newApp();
    const id = await waiting(made);
    await inside(made, (store) => erase(store, id, Date.now(), LOTS, Date.now()));
    expect(await stored(made)).toEqual([]);
  });

  it("along with the name when a guest is merged", async () => {
    const made = await newApp();
    const id = await waiting(made);
    await inside(made, (store) => {
      countEvent(store, { player: "own", key: "k", at: Date.now(), scores: [{ board: "b", score: 1 }] } as never, LOTS, Date.now());
      expect(mergePlayers(store, "own", { guest: id, add: true }, "m", LOTS, Date.now())).not.toHaveProperty("refused");
      expect(copyOf(store, "own")).toMatchObject({ waiting_name: "Wrenna", name_country: "PT" });
    });
    await rounds(made);
    expect(asked()).toEqual([["small", "Wrenna", "Portugal"]]);
    await none(made);
  });

  it("nowhere but into the player's own copy", async () => {
    const made = await newApp();
    const id = await waiting(made);
    await inside(made, (store) => {
      expect(copyOf(store, id)).toMatchObject({ waiting_name: "Wrenna", name_country: "PT" });
      expect(JSON.stringify(placesOf(store, id))).not.toMatch(/"PT"|name_country/);
      for (const nightly of [undefined, true]) expect(exportPart(store, null, undefined, nightly).lines.join()).not.toMatch(/"PT"|name_country/);
    });
    await rounds(made);
    expect(await inside(made, (store) => copyOf(store, id))).not.toHaveProperty("name_country");
  });

  it("to no model for a player whom the developer only keeps", async () => {
    const made = await newApp();
    const id = await waiting(made);
    await inside(made, (store) => restrictPlayer(store, id, true, Date.now()));
    await rounds(made, 2);
    expect(run).not.toHaveBeenCalled();
    await save(made, { checks: { country: false } });
    await none(made);
  });
});

describe("the 30 days of the notice", () => {
  const DAY = 86_400_000;
  const ends = (made: Made) => inside(made, (store) => store.all<{ state: string; country: string | null; ends: number }>("SELECT state, country, ends FROM name_check"));

  it("count from the day when the name was sent, also when it shows later without a look", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const made = await newApp({ names: true, country: true, unseen: true });
    const id = "p"; // A guest without a result would be gone by then.
    await server(made, id, "Kestrel", "PT", true);
    const [first] = await ends(made);
    expect(first!.ends).toBe(Date.now() + 30 * DAY);
    await inside(made, (store) => restrictPlayer(store, id, true, Date.now()));
    wait(20 * DAY);
    await inside(made, (store) => restrictPlayer(store, id, false, Date.now()));
    says = { Kestrel: new Error("made up") };
    await rounds(made);
    expect(await shown(made, id)).toBe("Kestrel");
    expect(await ends(made)).toEqual([{ state: "shown", country: "PT", ends: first!.ends }]);
    // The next name.
    says = { Wrenna: new Error("made up") };
    const other = await newGuest(made);
    await choose(made, other, "Wrenna", "PT");
    const sent = Date.now();
    await rounds(made);
    expect((await ends(made)).map((row) => row.ends).sort()).toEqual([first!.ends, sent + 30 * DAY].sort());
  });
});

describe("a name on the list as ordinary at home", () => {
  it("is passed over when all names are looked at, because its country is gone", async () => {
    const made = await newApp();
    const [id, other] = [await newGuest(made), await newGuest(made)];
    says = { Kestrel: [{ sexual: 0.95 }, {}], "Red Foxes": [{ insult: 0.9 }, {}] };
    await choose(made, id, "Kestrel", "PT");
    await choose(made, other, "Wrenna", "PT");
    await made.object.saveTeam("t", "Red Foxes", LOTS, "BR");
    await rounds(made, 2);
    run.mockClear();
    expect(await made.object.checkNames(LOTS)).toMatchObject({ running: true, left: 1 });
    await rounds(made, 4);
    expect(asked()).toEqual([["small", "Wrenna", undefined]]);
    expect(await made.object.nameChecks()).toMatchObject({ running: false, left: 0 });
    expect(await shown(made, id)).toBe("Kestrel");
    expect(await inside(made, reportedNames)).toMatchObject({ of: 2, list: [{ name: "Kestrel", at_home: true }], teams: [{ name: "Red Foxes", at_home: true }] });
    // The page of that player and of that team says so too, and what a game or its server reads of a player does not.
    expect(await made.object.places(id)).toMatchObject({ name_reported: true, at_home: true });
    expect(await made.object.places(other)).not.toHaveProperty("name_reported");
    expect(await made.object.places(id, true)).not.toHaveProperty("at_home");
    expect(await inside(made, (store) => readTeam(store, "t"))).toMatchObject({ name_reported: true, at_home: true });
  });
});

describe("the switch", () => {
  it("is off at first, needs the right to manage, and turning it on says what it does", async () => {
    const made = await newApp({ names: true });
    expect(await inside(made, (_, app) => app.setup())).not.toHaveProperty("checks.country");
    const saved = await save(made, { checks: { country: true }, check: true });
    expect(saved).toMatchObject({ saved: false, checks: { result: "changed" } });
    expect(JSON.stringify(saved)).toContain("the player's country");
    const now = (await made.object.setup()) as never;
    expect(opensUp({ checks: { country: true } } as never, now)).toBe(true);
    expect(opensUp({ checks: { country: false } } as never, now)).toBe(false);
  });

  it("stands in the copy, stays as it is in a restore, and is off in an empty app", async () => {
    const made = await newApp();
    const lines = await inside(made, (store) => exportPart(store, null).lines);
    expect(lines.join()).toContain('{"checks":{"names":true,"country":true}}');
    const other = await newApp({ names: true });
    // As with the other checks: what the file has on stays off or on as it is now. An app that was lost starts with all of them off.
    const rules = restoreRules();
    const kept = lines.filter((line) => line.startsWith('{"checks"')).flatMap((line) => rules.load(line));
    await inside(other, (store) => restorePart(store, kept, Date.now()));
    expect((await other.object.setup()).checks).toEqual({ names: true });
  });

  it("asks nobody in a test app", async () => {
    const made = await newApp();
    const app = (await createTestApp(env, made.actor, made.app)) as App;
    const test = { app, actor: made.actor, object: appObject(env, app) };
    expect(await test.object.setup()).toMatchObject({ checks: { country: true } });
    await server(test, "a", "x_test_refuse", "PT");
    await server(test, "b", "x_test_unsure", "PT");
    await rounds(test, 2);
    expect(run).not.toHaveBeenCalled();
    expect([await shown(test, "a"), await shown(test, "b")]).toEqual([null, "x_test_unsure"]);
    // A name that our own list stops needs its own word there.
    for (const [id, name] of [["c", "Great_Tit"], ["d", "Tit_test_ok"], ["e", "Tit_test_unsure"]] as const) await server(test, id, name, "PT");
    await rounds(test, 2);
    expect(run).not.toHaveBeenCalled();
    expect([await shown(test, "c"), await shown(test, "d"), await shown(test, "e")]).toEqual([null, "Tit_test_ok", null]);
  });
});

describe("two honest words that touch", () => {
  it("wait for the model when a player chose them, and its answer counts", async () => {
    const made = await newApp({ names: true });
    const [one, two] = [await newGuest(made), await newGuest(made)];
    says = { Rabbit_Chaser: [{}], Pen_Island: [{ sexual: 0.9 }] };
    expect(await choose(made, one, "Rabbit_Chaser")).toMatchObject({ result: "set", waiting_name: "Rabbit_Chaser" });
    await choose(made, two, "Pen_Island");
    expect([await shown(made, one), await shown(made, two)]).toEqual([null, null]);
    await rounds(made);
    expect([await shown(made, one), await shown(made, two)]).toEqual(["Rabbit_Chaser", null]);
    // It stands, also when it is sent again. Another player's needs an answer of its own.
    expect(await choose(made, one, "Rabbit_Chaser")).toMatchObject({ result: "same" });
    expect(await server(made, "p", "RabbitChaser", null, true)).toMatchObject({ name: { result: "set", check: "waiting" } });
  });

  it("wait from the server too, and are refused without the check and for words that are no accident", async () => {
    const made = await newApp({ names: true });
    expect(await server(made, "p", "Rabbit_Chaser")).toMatchObject({ name: { result: "set", check: "waiting" } });
    expect(await choose(made, await newGuest(made), "Nig_ger")).toMatchObject({ refused: "bad_name", why: "word" });
    const off = await newApp({});
    expect(await choose(off, await newGuest(off), "Rabbit_Chaser")).toMatchObject({ refused: "bad_name", why: "word" });
    await save(off, { names: { allow: ["Rabbit_Chaser"] } });
    expect(await choose(off, await newGuest(off), "Rabbit_Chaser")).toMatchObject({ result: "set", name: "Rabbit_Chaser" });
  });

  it("never show without an answer: they wait, and with `unseen` or a check that goes off they are refused", async () => {
    const made = await newApp({ names: true, unseen: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [one, two] = [await newGuest(made), await newGuest(made)];
    says = { Rabbit_Chaser: new Error("made up"), Wrenna: new Error("made up") };
    await choose(made, one, "Rabbit_Chaser");
    await choose(made, two, "Wrenna");
    await rounds(made);
    expect([await shown(made, one), await shown(made, two)]).toEqual([null, "Wrenna"]);
    expect(await made.object.guestName(one)).toMatchObject({ refused_name: "Rabbit_Chaser", waiting_name: null });
    // And the next one.
    says = { Orbit_Chart: new Error("made up") };
    const three = await newGuest(made);
    await choose(made, three, "Orbit_Chart");
    await rounds(made);
    expect(await made.object.guestName(three)).toMatchObject({ name: null, refused_name: "Orbit_Chart" });

    const other = await newApp({ names: true });
    const four = await newGuest(other);
    says = { Rabbit_Chaser: new Error("made up") };
    await choose(other, four, "Rabbit_Chaser");
    await rounds(other, 4);
    expect(await other.object.guestName(four)).toMatchObject({ name: null, waiting_name: "Rabbit_Chaser" });
    await save(other, { checks: { names: false } });
    expect(await other.object.guestName(four)).toMatchObject({ name: null, refused_name: "Rabbit_Chaser" });
  });
});

describe("a name with a word of our own list that is honest somewhere", () => {
  const large = (name: string) => ["large", name, undefined];

  it("shows only when the large model is sure, from the game and from the server", async () => {
    const made = await newApp({ names: true });
    says = { Great_Tit: [{ sexual: 0.29 }], Staff_Of_Gandalf: [{ staff: 0.3 }] };
    const guest = await newGuest(made);
    expect(await choose(made, guest, "Great_Tit")).toMatchObject({ result: "set", waiting_name: "Great_Tit" });
    expect(await server(made, "p", "Staff_Of_Gandalf")).toMatchObject({ name: { result: "set", check: "waiting" } });
    expect([await shown(made, guest), await shown(made, "p")]).toEqual([null, null]);
    await rounds(made);
    // One call for each, to the large model, and nothing is left to doubt: it shows or it goes.
    expect(asked().sort()).toEqual([large("Great_Tit"), large("Staff_Of_Gandalf")]);
    expect([await shown(made, guest), await shown(made, "p")]).toEqual(["Great_Tit", null]);
    expect(await inside(made, (store) => store.all("SELECT name_reported AS on_list FROM player WHERE name = 'Great_Tit'"))).toEqual([{ on_list: 0 }]);
    expect(await stored(made)).toEqual([{ name: "Staff_Of_Gandalf", state: "refused", country: null }]);
    expect(await server(made, "p", "Staff_Of_Gandalf")).toEqual({ refused: "bad_name", why: "word" });
  });

  it("is refused at once when something else is wrong with it, when the check is off, and for a team", async () => {
    const made = await newApp({ names: true });
    for (const name of ["Fuck_Tit", "Great_T1t", "nazibitch", "Kanake", "Tit_1488"]) {
      expect(await choose(made, await newGuest(made), name), name).toEqual({ refused: "bad_name", why: "word" });
      expect(await server(made, `s ${name}`, name), name).toEqual({ refused: "bad_name", why: "word" });
    }
    for (const name of ["Great_Tit", "Rabbit_Chaser"]) expect(await made.object.saveTeam("t", name, LOTS)).toEqual({ refused: "bad_name", why: "word" });
    const off = await newApp({});
    expect(await choose(off, await newGuest(off), "Great_Tit")).toEqual({ refused: "bad_name", why: "word" });
    await rounds(made);
    expect(run).not.toHaveBeenCalled();
  });

  it("is asked with our own wording first, so that no wording of a developer makes our list weaker", async () => {
    const made = await newApp({ names: true });
    await save(made, { check_config: { names: { question: "Is this a good name for our game?", unsure_from: 0.5, refuse_from: 0.9 } } });
    says = { Great_Tit: [{ sexual: 0.1 }], Pussy_Cat: [{ sexual: 0.4 }], Pen_Island: [{ sexual: 0.4 }] };
    const ids = [await newGuest(made), await newGuest(made), await newGuest(made)];
    for (const [i, name] of ["Great_Tit", "Pussy_Cat", "Pen_Island"].entries()) await choose(made, ids[i]!, name);
    await rounds(made);
    const questions = (name: string) => run.mock.calls.filter(([, { state }]) => state.player_name === name).map(([, { questions }]) => questions.kind!.instructions);
    expect(questions("Great_Tit")).toEqual([OURS.names.question, "Is this a good name for our game?"]);
    // Theirs would show the other two. It never got that far.
    expect([questions("Pussy_Cat"), questions("Pen_Island")]).toEqual([[OURS.names.question], [OURS.names.question]]);
    expect(await Promise.all(ids.map((id) => shown(made, id)))).toEqual(["Great_Tit", null, null]);
  });

  it("is judged for the player's country after that, and refused when the model is unsure there", async () => {
    const made = await newApp();
    says = { Great_Tit: [{}, { sexual: 0.6 }], Pussy_Cat: [{}, {}], Cock_Robin: [{}, null] };
    const ids = [await newGuest(made), await newGuest(made), await newGuest(made)];
    for (const [i, name] of ["Great_Tit", "Pussy_Cat", "Cock_Robin"].entries()) await choose(made, ids[i]!, name, "GB");
    await rounds(made);
    expect(asked().filter(([, name]) => name === "Great_Tit")).toEqual([large("Great_Tit"), ["small", "Great_Tit", "United Kingdom"], ["large", "Great_Tit", "United Kingdom"]]);
    // The last one had an answer to only one of the two questions.
    expect(await Promise.all(ids.map((id) => shown(made, id)))).toEqual([null, "Pussy_Cat", null]);
    expect((await stored(made)).map(({ name, state }) => [name, state])).toEqual([["Cock_Robin", "waiting"], ["Great_Tit", "refused"]]);
  });

  it("takes 3 of the 5 looks of a day at most, also from the server, so that a good name does not wait until midnight", async () => {
    for (const send of [choose, async (made: Made, id: string, name: string) => { const said = await server(made, id, name); return said.refused ? said : { waiting_name: name }; }]) {
      const made = await newApp({ names: true });
      says = { "Tit_One": [{ sexual: 0.9 }], Tit_Two: [{ sexual: 0.9 }], Tit_Three: [{ sexual: 0.9 }] };
      const guest = await newGuest(made);
      for (const name of ["Tit_One", "Tit_Two", "Tit_Three"]) {
        expect(await send(made, guest, name)).toMatchObject({ waiting_name: name });
        await rounds(made);
      }
      expect(await send(made, guest, "Tit_Four")).toEqual({ refused: "bad_name", why: "word" });
      await send(made, guest, "Wrenna");
      await rounds(made);
      expect(await shown(made, guest)).toBe("Wrenna");
      wait(DAY);
      expect(await send(made, guest, "Tit_Four")).toMatchObject({ waiting_name: "Tit_Four" });
    }
  });

  it("never shows without an answer with `unseen`: an odd one, a used-up day, or a check that goes off", async () => {
    const made = await newApp({ names: true, unseen: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [odd, late] = [await newGuest(made), await newGuest(made)];
    says = { Cock_Robin: [{ sexual: 2 }], Great_Tit: new Error("3036: made up"), Pussy_Cat: new Error("3036: made up") };
    await choose(made, odd, "Cock_Robin");
    await rounds(made);
    expect(await made.object.guestName(odd)).toMatchObject({ name: null, refused_name: "Cock_Robin" });
    // The first to hear that the day is used up. A player's name waits for the next day, and one of the server is refused.
    await choose(made, late, "Pussy_Cat");
    await rounds(made);
    expect(await made.object.guestName(late)).toMatchObject({ name: null, waiting_name: "Pussy_Cat" });
    await server(made, "p", "Great_Tit");
    await rounds(made);
    expect([await shown(made, "p"), (await stored(made)).map(({ name, state }) => [name, state])]).toEqual([null, [["Cock_Robin", "refused"], ["Great_Tit", "refused"], ["Pussy_Cat", "waiting"]]]);
    await save(made, { checks: { names: false } });
    expect(await made.object.guestName(late)).toMatchObject({ name: null, waiting_name: null, refused_name: "Pussy_Cat" });
  });

  it("waits a minute when the model is busy, also from the server, and so does a good name of a player", async () => {
    const made = await newApp({ names: true });
    says = { Great_Tit: new Error("3040: made up"), Pussy_Cat: new Error("3040: made up"), Wrenna: new Error("3040: made up") };
    const [one, two] = [await newGuest(made), await newGuest(made)];
    await choose(made, one, "Great_Tit");
    await choose(made, two, "Wrenna");
    await server(made, "p", "Pussy_Cat");
    await rounds(made, 2);
    expect(await Promise.all([one, two, "p"].map((id) => shown(made, id)))).toEqual([null, null, null]);
    expect((await stored(made)).map(({ state }) => state)).toEqual(["waiting", "waiting", "waiting"]);
    says = {};
    wait(60_000);
    await rounds(made, 2);
    expect(await Promise.all([one, two, "p"].map((id) => shown(made, id)))).toEqual(["Great_Tit", "Wrenna", "Pussy_Cat"]);
  });

  it("is refused when the check went off while the developer only kept the player", async () => {
    const made = await newApp({ names: true });
    await server(made, "p", "Great_Tit");
    await inside(made, (store) => restrictPlayer(store, "p", true, Date.now()));
    await save(made, { checks: { names: false } });
    await inside(made, (store) => restrictPlayer(store, "p", false, Date.now()));
    await rounds(made);
    expect([await shown(made, "p"), (await stored(made)).map(({ state }) => state)]).toEqual([null, ["refused"]]);
  });

  it("goes to no model when the developer allows it while it waits", async () => {
    const made = await newApp({ names: true, unseen: true });
    says = { GreatTit: [{ sexual: 0.9 }], Great_Tit: [{ sexual: 0.9 }] };
    await server(made, "p", "Great_Tit");
    await server(made, "q", "GreatTit");
    await save(made, { names: { allow: ["Great_Tit"] } });
    await rounds(made);
    // Another spelling is not the allowed name.
    expect(asked()).toEqual([large("GreatTit")]);
    expect(await shown(made, "p")).toBe("Great_Tit");

    // One that already shows, and waits for its look since the day was used up.
    vi.spyOn(console, "error").mockImplementation(() => {});
    says = { Wrenna: new Error("3036: made up") };
    await server(made, "r", "Wrenna");
    await rounds(made);
    expect(await shown(made, "r")).toBe("Wrenna");
    says = { Wrenna: [{ sexual: 0.9 }] };
    run.mockClear();
    await save(made, { names: { allow: ["Great_Tit", "Wrenna"] } });
    wait(DAY);
    await rounds(made, 2);
    expect(run).not.toHaveBeenCalled();
    expect([await shown(made, "r"), (await stored(made)).map(({ name }) => name)]).toEqual(["Wrenna", ["GreatTit"]]);
  });

  it("shows when the developer allows it while the model is asked", async () => {
    const made = await newApp({ names: true });
    await server(made, "p", "Great_Tit");
    let saved = false;
    run.mockImplementationOnce(async () => {
      while (!saved) await scheduler.wait(5);
      return { answers: { kind: answer({ sexual: 0.9 }) }, usage: { prompt_tokens: 500 } };
    });
    wait(2000);
    const alarm = runDurableObjectAlarm(made.object);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await save(made, { names: { allow: ["Great_Tit"] } });
    saved = true;
    await alarm;
    expect([await shown(made, "p"), await stored(made)]).toEqual(["Great_Tit", []]);
  });

  it("that shows is looked at like any other when somebody checks all names", async () => {
    const made = await newApp({ names: true });
    const guest = await newGuest(made);
    await choose(made, guest, "Great_Tit");
    await rounds(made);
    expect(await shown(made, guest)).toBe("Great_Tit");
    run.mockClear();
    says = { Great_Tit: [{ sexual: 0.4 }] };
    await made.object.checkNames(LOTS);
    await rounds(made, 3);
    expect(asked()).toEqual([["small", "Great_Tit", undefined], large("Great_Tit")]);
    expect(await shown(made, guest)).toBe("Great_Tit");
  });
});

describe("over HTTP and in a try", () => {
  it("takes the country of the connection for a name from a game", async () => {
    const made = await newApp();
    const { key } = (await addPublicKey(env.DB, made.actor, made.app, { name: "game", origins: [] })) as { key: string };
    const at = `${env.AUTH_ORIGIN}/v1/public/${key}`;
    const json = { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.77" };
    const { secret } = (await (await worker(`${at}/players`, { method: "POST", headers: json, body: "{}" })).json()) as { secret: string };
    const send = (name: string, country: string) => worker(`${at}/player/name`, { method: "PUT", headers: { ...json, Authorization: `Bearer ${secret}` }, body: JSON.stringify({ name }), cf: { country } } as RequestInit);
    expect(await (await send("Wrenna", "PT")).json()).toMatchObject({ waiting_name: "Wrenna" });
    expect(await stored(made)).toMatchObject([{ country: "PT" }]);
    await send("Larkin", "T1");
    expect(await stored(made)).toMatchObject([{ name: "Larkin", country: null }]);
    // The game cannot say another one.
    const own = await worker(`${at}/player/name`, { method: "PUT", headers: { ...json, Authorization: `Bearer ${secret}` }, body: JSON.stringify({ name: "Kestrel", country: "JP" }) });
    expect(own.status).toBe(400);
  });

  it("can be tried with a country, and says that a name is ordinary there", async () => {
    const made = await newApp({ names: false });
    says = { Wrenna: [{ insult: 0.9 }, {}] };
    expect(await tryWords(env, made.app.id, "names", "Wrenna", null, "PT")).toEqual({ result: "unsure", kind: "insult", at_home: true });
    expect(await tryWords(env, made.app.id, "names", "Wrenna")).toEqual({ result: "refuse", kind: "insult" });
  });
});

describe("fewer characters than before", () => {
  it("leave a name that shows and one that waits, and only the next one follows the new rule", async () => {
    const made = await newApp({ names: true }, { from: "everyone", change_days: 0, characters: "marks" });
    const id = await newGuest(made);
    await choose(made, id, "Anne-Marie");
    await rounds(made);
    await choose(made, id, "Lou-Ann");
    await save(made, { names: { characters: "english" } });
    expect(await made.object.guestName(id)).toMatchObject({ name: "Anne-Marie", waiting_name: "Lou-Ann" });
    expect(await choose(made, id, "Lou-Ann")).toMatchObject({ waiting_name: "Lou-Ann" });
    await rounds(made);
    expect(await shown(made, id)).toBe("Lou-Ann");
    expect(await choose(made, id, "Mary-Ann")).toMatchObject({ refused: "bad_name", why: "characters", characters: "english", spaces: false });
  });

  it("let the server send the same name again, of a player and of a team", async () => {
    const made = await newApp({}, { from: "server", characters: "marks" });
    expect(await server(made, "p", "Anne-Marie")).toMatchObject({ name: { result: "set" } });
    expect(await made.object.saveTeam("t", "Red-Foxes", LOTS)).toMatchObject({ result: "created" });
    await save(made, { names: { characters: "plain" } });
    expect(await server(made, "p", "Anne-Marie")).toMatchObject({ name: { result: "same" } });
    expect(await made.object.saveTeam("t", "Red-Foxes", LOTS)).toMatchObject({ result: "same", name: "Red-Foxes" });
    expect(await server(made, "p", "Mary-Ann")).toMatchObject({ refused: "bad_name", why: "characters" });
    expect(await made.object.saveTeam("t", "Blue-Foxes", LOTS)).toMatchObject({ refused: "bad_name", why: "characters" });
    // A name that was refused stays refused.
    await made.object.decideName("p", "refuse", LOTS, "Anne-Marie");
    expect(await server(made, "p", "Anne-Marie")).toMatchObject({ refused: "bad_name" });
  });

  it("also while the name waits for the check", async () => {
    const made = await newApp({ names: true }, { from: "server", characters: "marks" });
    await server(made, "p", "Anne-Marie");
    await made.object.saveTeam("t", "Red-Foxes", LOTS);
    await save(made, { names: { characters: "plain" } });
    expect(await server(made, "p", "Anne-Marie")).toMatchObject({ name: { result: "same", check: "waiting" } });
    expect(await made.object.saveTeam("t", "Red-Foxes", LOTS)).toMatchObject({ result: "same", waiting_name: "Red-Foxes" });
    await rounds(made);
    expect(await shown(made, "p")).toBe("Anne-Marie");
  });
});
