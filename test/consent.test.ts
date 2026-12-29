import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGES, build } from "../scripts/site";
import { readyText, wrongNotice } from "../src/notice";
import { appObject } from "../worker/app-object";
import { ABOUT, FEATURES, NEEDS, REFUSED_ONCE, type Feature, after, asksPerson, lineOf, needLine, needsOf, shortLine, noticeOf, noticeText, onIn, turnsOn } from "../worker/consent";
import { GUIDE } from "../worker/guide";
import { askFirst, openLines } from "../worker/open-lines";
import { ALL_CALLS } from "../worker/reference";
import * as s from "../worker/schemas";
import { CALLS } from "../worker/wire";
import { Agent, Person, SITE, worker } from "./agent";

/* The list of what each feature needs from players (worker/consent.ts): it is whole, every place says the same, and no sample sends before a yes. */

describe("the list", () => {
  /** The line of each setting, or why it has none. A new setting fails here until it has one. */
  const SETTINGS: Record<keyof s.Setup, Feature | { why: string }> = {
    $schema: { why: "For an editor." }, complete: { why: "How the request is read." }, replay: { why: "Made-up players only." }, check: { why: "Saves nothing." },
    boards: "boards", streaks: "scores", currencies: "scores", goals: "scores", counters: "scores", rules: "studio", leagues: "boards", segments: "segments", config: "config", teams: "scores",
    guest_days: { why: "An end date." }, daily_draw_size: { why: "The same number for every player." }, quiet_days: { why: "An end date." }, feedback_days: { why: "An end date." }, ledger_days: { why: "An end date." }, log_days: { why: "An end date." },
    names: "names", checks: "name_checks", check_config: { why: "Words of the developer. They turn no check on." }, show_platforms: "platforms", feedback: "feedback", friends: "friends", online: "online", messages: "inbox", languages: { why: "Which languages the texts of the developer have." }, saves: "saves", unique_visitors: "unique_visitors", studio_from: "studio",
    invites: "play_invites", invite_links: "invite_links", groups: "groups", player_cards: "player_cards", recent_players: "recent_players",
    creations: "creations", privacy_url: { why: "An address of the developer." }, sign_in: "email_codes", crashes: "crashes", experiments: "experiments", game_versions: "game_versions", rooms: "rooms", ladders: "rooms", module_rooms: "module_rooms", tournaments: "tournaments", // The page has a line of its own: sign_in_page.
    items: "items", item_use: "worn_items",
    products: { why: "What a purchase gives. It counts none." }, purchases: "purchases",
  };
  /** The settings of a board, a league and a counter that show something, or let the game send. The others say how to count. */
  const INSIDE = {
    board: { public: "boards", page: "boards", unchecked: "guest", unusual: "unusual_scores", proof: "score_proofs" },
    league: { public: "boards" },
    counter: { public: "totals" },
    streak: { warn_before: "reminders", unchecked: "guest" },
    goal: { unchecked: "guest" },
  } satisfies Record<string, Record<string, Feature>>;
  const COUNTS = {
    board: "archived banner buckets closes_after creations description ends icon keep_periods key least least_seconds list_from mode most most_each_second one_period opens_before order period prizes run_code season_days season_start segment shown signed starts steam teams tiebreak_order ties title",
    league: "banner description down icon key off on size tiers title up",
    counter: "banner description for icon key least most off refill resets secret start title",
    streak: "banner day_starts days_off description every freezes icon key off on title",
    goal: "after banner daily_draw description ends for freeze gives icon key levels off resets secret starts steam steps title",
  };

  it("has a line for each setting, or a reason", () => {
    expect(Object.keys(s.setup.shape).sort()).toEqual(Object.keys(SETTINGS).sort());
    for (const said of Object.values(SETTINGS)) if (typeof said === "string") expect(FEATURES).toContain(said);
    for (const [kind, lines] of Object.entries(INSIDE)) {
      const known = [...Object.keys(lines), ...COUNTS[kind as keyof typeof COUNTS].split(" ")];
      expect(Object.keys((s as any)[kind].shape).filter((field) => !known.includes(field)), kind).toEqual([]);
      for (const field of Object.keys(lines)) expect(Object.keys((s as any)[kind].shape)).toContain(field);
    }
  });

  it("has every call that a game makes to write something", () => {
    const named = FEATURES.flatMap((name) => lineOf(name).calls ?? []);
    const writes = Object.entries(CALLS).filter(([call, { by }]) => !call.startsWith("GET ") && by.some((kind) => kind !== "secret" && kind !== ("copy" as never))).map(([call]) => call);
    expect(writes.length).toBeGreaterThan(10);
    // These only read. A body carries what an address must not.
    expect(writes.filter((call) => !named.includes(call) && !/\/(view|progress|leagues\/:league|config\/mine|among)$/.test(call))).toEqual([]);
    expect(named.filter((call) => !(call in CALLS))).toEqual([]);
  });

  it("starts with nothing that players must agree to or can refuse", () => {
    expect(onIn({ boards: [], leagues: [], rules: [], segments: [], studio_from: [], names: false, saves: null }).filter((name) => ["ask", "object"].includes(lineOf(name).needs))).toEqual([]);
  });

  it("promises nothing about the law", () => {
    const said = JSON.stringify([NEEDS, ABOUT, noticeText(FEATURES), askFirst(), askFirst(true)]);
    expect(said).not.toMatch(/no consent needed|anonym|GDPR|compliant|zero personal data|never leaves the EU|is legal|is illegal|—|!["”]/i);
  });

  it("knows what a save turns on, and what stays", () => {
    const saved = { boards: [{ key: "a", public: true }, { key: "b" }], leagues: [{ key: "a", public: false }], names: true };
    expect(turnsOn({ boards: [{ key: "a", public: true }], names: true }, saved)).toEqual([]);
    expect(turnsOn({ boards: [{ key: "b", public: true }] }, saved)).toEqual(["boards"]); // A second public board is a new thing.
    expect(turnsOn({ leagues: [{ key: "a", public: true }] }, saved)).toEqual(["boards"]);
    expect(turnsOn({ boards: [{ key: "a", public: false }], names: false }, saved)).toEqual([]);
    expect(after({ complete: true, boards: [{ key: "b" }] }, saved).boards).toEqual([{ key: "b", public: undefined, unchecked: undefined, archived: false }, { key: "a", public: true, archived: true }]);
    expect(turnsOn({ rules: [{ key: "x", do: [{ app: "other" }] }] }, {})).toEqual(["studio"]);
    // More days of recent players are a new thing to say in the notice.
    const met = { friends: "codes", recent_players: true } as const;
    expect([turnsOn({ recent_players: { days: 90 } }, met), turnsOn({ recent_players: { days: 7 } }, met), turnsOn({ recent_players: true }, { ...met, recent_players: { days: 90 } })]).toEqual([["recent_players"], [], []]);
    expect(lineOf("recent_players").notice).toContain("[7 days]");
    expect(turnsOn({ rules: [{ key: "x", off: true, do: [{ app: "other" }] }] }, {})).toEqual([]);
    expect(turnsOn({ module_rooms: [{ key: "guess" }] }, { rooms: [{ key: "duel" }] })).toEqual(["module_rooms"]);
    expect(turnsOn({ module_rooms: [{ key: "guess" }] }, { module_rooms: [{ key: "guess" }] })).toEqual([]);
    expect(turnsOn({ complete: true, module_rooms: [] }, { module_rooms: [{ key: "guess" }] })).toEqual([]);
  });

  it("reaches the notice: each sentence is always in it, read from the app, or asked for with a box", () => {
    for (const name of FEATURES) if (lineOf(name).notice && lineOf(name).told !== "team") expect(noticeText(FEATURES)).toContain(lineOf(name).notice);
    // The people who sign in to the copy have a notice of their own, which no player reads.
    expect(lineOf("team_login").notice).toContain("runs this copy");
    expect(noticeText(FEATURES)).not.toContain(lineOf("team_login").notice);
    expect(GUIDE.privacy).toContain(lineOf("team_login").notice);
    expect(noticeText([])).toContain(lineOf("scores").notice);
    expect(noticeText([])).not.toContain(lineOf("saves").notice);
    expect(noticeOf(["platforms"])).toEqual([]);
  });

  it("says that a match can be outside the EU only where a module runs matches", () => {
    expect(noticeText(["rooms"])).toContain("Databases and backups are stored in the EU. Requests");
    expect(noticeText(["module_rooms"])).toContain("stored in the EU[, except for matches that are stored near their players].");
    expect(lineOf("module_rooms").notice).toContain("outside the EU");
    expect(ABOUT.eu).toContain("except for matches that you choose to store near their players");
  });
});

describe("every place", () => {
  const files = build();
  const plain = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replaceAll("`", "");

  it("has the text of each line: the docs page, its Markdown and the guide", () => {
    const [html, md] = [plain(files["docs/privacy.html"]!), files["docs/privacy.md"]!.replaceAll("`", "")];
    for (const name of FEATURES) {
      const line = shortLine(name).replaceAll("`", ""); // Its heading says what it needs.
      expect(needLine(name)).toContain(lineOf(name).why);
      expect(html, name).toContain(line);
      expect(md, name).toContain(line);
      expect(GUIDE.privacy).toContain(needLine(name));
    }
    expect(html).toContain("Ask players firstA child's own yes may not count.");
    const first = html.split("Do I need a banner?").at(-1)!.split("Ask before you count opens")[0]!;
    for (const name of FEATURES.filter((name) => lineOf(name).needs === "ask")) expect(first).toContain(lineOf(name).name);
    expect(files["llms.txt"]).toContain("/docs/privacy.md before you turn one on or count opens");
  });

  it("names everything that save_setup refuses once", () => {
    // What a setup can turn on, asked of the setup itself and not of the list.
    const all = after({ unique_visitors: true, friends: "open", online: true, studio_from: ["other"], names: true, feedback: true, saves: {}, creations: {}, purchases: {}, show_platforms: true, sign_in: { email: true, page: {} }, checks: { names: true, feedback: true, calls: true }, crashes: true, rooms: [{ key: "duel", matchmaking: {}, stand_ins: {} }], messages: { push: {} } }, {});
    const refused = turnsOn(all, {}).filter(asksPerson).map((name) => lineOf(name).children);
    expect(refused).toHaveLength(12);
    expect([...REFUSED_ONCE].sort()).toEqual(refused.sort());
    for (const name of REFUSED_ONCE) {
      expect(plain(files["docs/privacy.html"]!).split("What your agent does").at(-1), name).toContain(name);
      expect(GUIDE.privacy.split("## Do I need a banner?")[0], name).toContain(name);
    }
  });

  it("links to a page and a place that are there", () => {
    for (const name of FEATURES) {
      const [path, id] = lineOf(name).docs.split("#") as [string, string?];
      expect(PAGES.map((page) => page.path), name).toContain(path);
      if (id) expect(files[`${path.slice(1)}.html`], name).toContain(` id="${id}"`);
    }
  });

  it("tells it at each call of a game and in the schema of the setup file", () => {
    for (const name of FEATURES) for (const [at, one] of (lineOf(name).calls ?? []).entries()) expect(ALL_CALLS.find(({ method, path }) => `${method} ${path}` === one)!.does, one).toContain(at ? "/docs/privacy" : needLine(name));
    const schema = JSON.stringify(JSON.parse(files["scoreroost.schema.json"]!));
    for (const name of ["unique_visitors", "names", "feedback", "saves", "studio", "platforms", "segments", "boards", "guest", "reminders"] as const) expect(schema, name).toContain(JSON.stringify(needLine(name)).slice(1, -1));
  });
});

/* ---- The answers of a save, and the agent ---- */

describe("a save", () => {
  const ann = new Person("ann@scoreroost.test");
  const agent = new Agent();
  let app: string;
  let other: string;
  const PRIVACY = "https://game.example/privacy";
  const use = async (tool: string, more: object) => (await agent.use(tool, { app, ...more })).body;
  beforeAll(async () => {
    await agent.ask(ann);
    app = (await agent.use("create_app", { name: "Nest" })).body.app;
    other = (await agent.use("create_app", { name: "Other" })).body.app;
  });

  it("says what it turns on, once, for a check and for the save", async () => {
    const board = { key: "daily", title: "Daily", mode: "best", public: true };
    const needs = needsOf(["boards"], env.AUTH_ORIGIN);
    expect((await use("save_boards", { boards: [board], check: true })).needs).toEqual(needs);
    expect((await use("save_boards", { boards: [board] })).needs).toEqual(needs);
    expect(await use("save_boards", { boards: [board] })).not.toHaveProperty("needs");
    expect((await use("save_setup", { boards: [{ ...board, key: "second" }] })).needs).toEqual(needs);
    expect((await use("save_setup", { feedback: true })).needs).toEqual(needsOf(["feedback"], env.AUTH_ORIGIN));
    // A webhook that a streak leads to is a message to the server, so the save says nothing of it.
    expect(await use("save_setup", { streaks: [{ key: "days", title: "Days", on: "go", warn_before: 60 }] })).not.toHaveProperty("needs");
  });

  it("is refused to an agent for what players must agree to, until it says that its person agreed", async () => {
    const send = { unique_visitors: true, privacy_url: PRIVACY };
    expect((await use("save_setup", { ...send, check: true })).needs).toEqual(needsOf(["unique_visitors"], env.AUTH_ORIGIN));
    const no = await use("save_setup", send);
    expect(no).toMatchObject({ error: "ask_the_person", needs: needsOf(["unique_visitors"], env.AUTH_ORIGIN) });
    for (const name of ["unique_visitors", "privacy_url"]) expect(await use("get_setup", {})).not.toHaveProperty(name);
    expect((await use("save_setup", { ...send, person_agreed: ["studio"] })).error).toBe("ask_the_person");
    expect((await use("save_setup", { ...send, person_agreed: ["unique_visitors"] })).saved).toBe(true);
    const setup = await use("get_setup", {});
    expect(setup).toMatchObject({ unique_visitors: true, privacy_url: PRIVACY });
    expect(setup).not.toHaveProperty("person_agreed");
    expect((await use("save_setup", { unique_visitors: true })).saved).toBe(true); // It is on already.

    expect((await use("save_setup", { studio_from: [other] })).error).toBe("ask_the_person");
    expect((await use("save_setup", { studio_from: [other], person_agreed: ["studio"] })).saved).toBe(true);
    expect((await agent.use("get_status", { app })).body.players_need).toEqual(expect.arrayContaining(["unique_visitors", "studio", "boards"]));
    expect((await use("save_setup", { studio_from: [], unique_visitors: false })).saved).toBe(true);
    expect((await use("save_setup", { crashes: true })).error).toBe("ask_the_person");
    expect((await use("save_setup", { crashes: true, person_agreed: ["crashes"] })).saved).toBe(true);
    expect((await agent.use("get_status", { app })).body).toMatchObject({ crashes: { open: 0 }, players_need: expect.arrayContaining(["crashes"]) });
    expect((await use("save_setup", { crashes: false })).saved).toBe(true);

    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE '%!%'").bind(app).all<{ what: string }>();
    expect(results.map(({ what }) => what.split("!")[1]).sort()).toEqual(["crashes", "studio", "unique_visitors"]);
  });

  it("needs the address of the notice for unique visitors, and keeps it while they are on", async () => {
    const yes = { person_agreed: ["unique_visitors"] };
    expect((await use("save_setup", { privacy_url: null })).saved).toBe(true);
    expect((await use("save_setup", { unique_visitors: true, ...yes })).error).toBe("privacy_link_missing");
    for (const privacy_url of ["http://game.example/privacy", "https://localhost/x", "https://a:b@game.example/", "javascript:alert(1)", ""]) {
      const refused = await agent.use("save_setup", { app, privacy_url }).then((said) => JSON.stringify(said), String);
      expect(refused, privacy_url).not.toContain('"saved":true');
    }
    expect((await use("save_setup", { unique_visitors: true, privacy_url: PRIVACY, ...yes })).saved).toBe(true);
    expect((await use("save_setup", { privacy_url: null })).error).toBe("privacy_link_missing");
    expect((await use("save_setup", { privacy_url: null, unique_visitors: false })).saved).toBe(true);
  });

  it("does not let a member turn it on by claiming a yes", async () => {
    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first<{ workspace: string }>())!;
    await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = ?").bind(workspace).run();
    try {
      expect((await use("save_setup", { unique_visitors: true, privacy_url: PRIVACY, person_agreed: ["unique_visitors"] })).error).toBe("not_allowed");
      expect((await use("save_setup", { privacy_url: PRIVACY })).error).toBe("not_allowed");
    } finally {
      await env.DB.prepare("UPDATE member SET role = 'owner' WHERE workspace = ?").bind(workspace).run();
    }
  });

  it.each([["show_platforms", []], ["unique_visitors", ["unique_visitors"]]])("lets a member turn %s off, and never on", async (name, person_agreed) => {
    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first<{ workspace: string }>())!;
    const on = { [name]: true, person_agreed };
    expect((await use("save_setup", { privacy_url: PRIVACY })).saved).toBe(true); // Alone, because an address in the same call is refused by its own rule.
    await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = ?").bind(workspace).run();
    try {
      expect((await use("save_setup", on)).error).toBe("not_allowed");
      await env.DB.prepare("UPDATE member SET role = 'owner' WHERE workspace = ?").bind(workspace).run();
      expect((await use("save_setup", on)).saved).toBe(true);
      await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = ?").bind(workspace).run();
      expect((await use("save_setup", { [name]: false })).saved).toBe(true);
    } finally {
      await env.DB.prepare("UPDATE member SET role = 'owner' WHERE workspace = ?").bind(workspace).run();
    }
  });

  it("drops an open from a browser that said no by a signal, and counts nothing for children", async () => {
    const added = await use("add_public_key", { name: "web", origins: ["https://game.example"] });
    expect(added.next).toContain("guide `privacy`");
    const { key } = (await env.DB.prepare("SELECT key FROM public_key WHERE app = ?").bind(app).first<{ key: string }>())!;
    const open = (headers: object = {}) => worker(`${SITE}/v1/public/${key}/opens?platform=web`, { method: "POST", headers: { Origin: "https://game.example", ...headers } });
    const count = () => runInDurableObject(appObject(env, { id: app } as never), ({ store }) => store.all<{ n: number }>("SELECT ifnull(sum(count), 0) AS n FROM open_day")[0]!.n);
    for (const headers of [{ DNT: "1" }, { "Sec-GPC": "1" }]) expect((await open(headers)).status).toBe(204);
    expect(await count()).toBe(0);
    expect((await open({ DNT: "0" })).status).toBe(204);
    expect(await count()).toBe(1);
    await use("save_setup", { feedback: false });
    expect(await use("save_profile", { type: "game", name: "Nest", for_children: true })).not.toHaveProperty("error");
    expect((await open()).status).toBe(204);
    expect(await count()).toBe(1);
  });
});

/* ---- The code for a web game, run against a page of our own making ---- */

describe("the web code", () => {
  class Element {
    hidden = true;
    focused = false;
    onclick = () => {};
    constructor(readonly dataset: Record<string, string> = {}, readonly inside: Element[] = []) {}
    querySelectorAll = () => this.inside;
    focus() {
      this.focused = true;
    }
  }
  let kept: Map<string, string>;
  let sent: string[];
  let touched: string[];
  beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"] }));
  afterAll(() => void vi.useRealTimers());
  beforeEach(() => void ([kept, sent, touched] = [new Map(), [], []]));

  function open(day: string, { unique = false, navigator = {}, frame = false, blocked = false, change = (code: string) => code } = {}) {
    vi.setSystemTime(new Date(`${day}T12:00:00Z`));
    const [yes, no, again] = [new Element({ answer: "yes" }), new Element({ answer: "no" }), new Element()];
    const box = new Element({}, [yes, no]);
    const guard = () => {
      if (blocked) throw new Error("SecurityError");
    };
    const localStorage = {
      getItem: (key: string) => (guard(), kept.get(key) ?? null),
      setItem: (key: string, text: string) => (guard(), touched.push(key), void kept.set(key, text)),
      removeItem: (key: string) => (guard(), void kept.delete(key)),
    };
    const window = {};
    const code = `${openLines("https://x.example", "KEY", unique).web}\n${askFirst(unique).js}\nreturn countOpen;`;
    const countOpen = new Function("document", "navigator", "localStorage", "fetch", "window", "top", change(code))(
      { getElementById: (id: string) => ({ "count-me": box, "count-me-change": again })[id] }, navigator, localStorage,
      async (to: string) => void sent.push(to.split("platform=web")[1]!), window, frame ? {} : window,
    ) as (yes: boolean) => void;
    return { box, yes, no, again, countOpen };
  }
  const COUNTED = "my-game counted";

  it("keeps and sends nothing before an answer, and the first piece alone never sends", () => {
    const { box, again } = open("2026-12-24");
    expect([box.hidden, again.hidden, touched, sent]).toEqual([false, true, [], []]);
    new Function("navigator", "localStorage", "fetch", openLines("https://x.example", "KEY").web)({}, {}, () => sent.push("sent"));
    expect(sent).toEqual([]);
  });

  it("counts opens after a yes, once for each load, and keeps no day for them", () => {
    open("2026-12-24").yes.onclick();
    expect([sent, kept.has(COUNTED)]).toEqual([[""], false]);
    expect(open("2026-12-25").box.hidden).toBe(true);
    expect(sent).toEqual(["", ""]);
  });

  it("says month, nothing, day and month for a visitor", () => {
    open("2026-12-30", { unique: true }).yes.onclick();
    for (const day of ["2026-12-30", "2026-12-31", "2027-01-01"]) open(day, { unique: true });
    expect(sent).toEqual(["&first=month", "", "&first=day", "&first=month"]);
    expect(kept.get(COUNTED)).toBe("2027-01-01");
  });

  it("forgets the day after a no, and a page that changes its mind sends once", () => {
    const { yes, no, again, box } = open("2026-12-24", { unique: true });
    yes.onclick();
    again.onclick();
    expect([box.hidden, box.focused]).toEqual([false, true]);
    no.onclick();
    expect(kept.has(COUNTED)).toBe(false);
    yes.onclick();
    expect(sent).toEqual(["&first=month"]);
  });

  it("asks again after half a year, new words or a broken answer, and sends nothing until then", () => {
    open("2026-12-24", { unique: true }).yes.onclick();
    const answer = kept.get("my-game may-count")!;
    sent = [];
    expect(open("2027-06-25", { unique: true }).box.hidden).toBe(false);
    expect(kept.size).toBe(0);
    kept.set("my-game may-count", answer);
    expect(open("2026-12-25", { unique: true, change: (code) => code.replace("WORDS = 2", "WORDS = 3") }).box.hidden).toBe(false);
    kept.set("my-game may-count", "{");
    expect(open("2026-12-25", { unique: true }).box.hidden).toBe(false);
    expect(sent).toEqual([]);
  });

  it("takes a signal of the browser as a no, also after a yes", () => {
    open("2026-12-24", { unique: true }).yes.onclick();
    sent = [];
    for (const navigator of [{ doNotTrack: "1" }, { globalPrivacyControl: true }]) {
      const { box, again, countOpen } = open("2026-12-25", { unique: true, navigator });
      countOpen(true);
      expect([box.hidden, again.hidden, kept.size, sent]).toEqual([true, true, 0, []]);
    }
  });

  it("forgets the day once unique visitors are off in the code, counts nobody in a frame, and works without storage", () => {
    open("2026-12-24", { unique: true }).yes.onclick();
    open("2026-12-25", { unique: true, change: (code) => code.replace("UNIQUE = true", "UNIQUE = false") });
    expect([sent, kept.has(COUNTED)]).toEqual([["&first=month", ""], false]);
    sent = [];
    open("2026-12-26", { unique: true, frame: true });
    expect([sent, kept.has(COUNTED)]).toEqual([[""], false]);
    sent = [];
    const { box, yes } = open("2026-12-26", { unique: true, blocked: true });
    expect(box.hidden).toBe(false);
    yes.onclick();
    expect(sent).toEqual([""]);
  });

  it("puts the days of the app into the ready text, and takes only an address that anybody can open", () => {
    const text = readyText(["scores", "feedback", "guest"], { guest_days: 60, quiet_days: 365, feedback_days: 30 });
    for (const says of ["365 days", "after 30 days", "60"]) expect(text).toContain(says);
    expect(text).not.toMatch(/\[guest_days\]|\[24\]|\[180\]/);
    expect([wrongNotice(""), wrongNotice("https://game.example/privacy")]).toEqual([undefined, undefined]);
    for (const bad of ["game.example", "http://game.example", "https://localhost"]) expect(wrongNotice(bad)).toBeTruthy();
  });

  it("has one source, and the native samples send only after a kept yes", () => {
    const { web, unity, godot } = openLines("{api}", "PUBLIC_KEY");
    for (const code of [web, unity, godot, askFirst().html, askFirst().js]) expect(GUIDE.stats).toContain(code);
    expect(GUIDE.privacy).toContain(askFirst(true).html);
    expect(unity.split("void CountOpen()")[1]).toMatch(/GetInt\(Answer, 0\) != 1\) return;[^]*SendWebRequest/);
    expect(godot.match(/^.*count_open\(\)$/gm)).toHaveLength(2); // Both inside an "if yes".
    expect(godot).toMatch(/get_value\("count_me", "yes", false\):\n\t\tcount_open\(\)[^]*if yes:\n\t\tcount_open\(\)/);
  });
});
