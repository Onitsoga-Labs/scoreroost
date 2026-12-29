import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { guides } from "../site/guides";
import { howTo } from "../site/how-to";
import { reference } from "../site/reference";
import { closed, ended, lasts, lateWords, movedOn, until, weeksFrom } from "../src/clock";
import { DOCS, type Place, isSecret, marked, search } from "../src/find";
import type { BoardLine } from "../worker/contract";
import { REASONS } from "../worker/reasons";

/* What the search of the app finds, and what the clock of a test app passes on its way. */

const place = (label: string, more: Partial<Place> = {}): Place => ({ id: label, label, icon: "x", to: `/${label}`, ...more });
const PLACES = [place("Boards", { also: "leaderboard" }), place("New board"), place("Weekly sprint", { also: "weekly-sprint" }), place("Dashboard skins"), place("Keys and webhooks", { also: "secret public" })];
const HOPPER = { at: "/app/a", name: "Sky Hopper" };
const names = (text: string, at?: string) => search(PLACES, text, at ? [HOPPER] : []).map(({ label }) => label);

describe("the search", () => {
  it("puts the start of a name before the start of a word, and that before the inside of one", () => {
    expect(search(PLACES, "board").flatMap(({ to, label }) => (to ? label : []))).toEqual(["Boards", "New board", "Dashboard skins"]);
    expect(names("board").indexOf("Boards")).toBe(0); // Also before the page of the docs with the same name.
    expect(names("prin")[0]).toBe("Weekly sprint");
    expect(names("web key")[0]).toBe("Keys and webhooks");
    expect(names("secret")[0]).toBe("Keys and webhooks");
    expect(names("   ")).toEqual([]);
    expect(names("zebra")).toEqual([]);
  });

  it("does not speak of an end of the service", () => {
    for (const text of ["service", "service_ended", "service_ending", "bad_last_day", "ending"]) expect(names(text).filter((label) => /service_end|last_day|ending_/.test(label)), text).toEqual([]);
    expect(names("slow_down")).toContain("slow_down");
  });

  it("finds the achievements by each word that people use", () => {
    for (const word of ["achievements", "badges", "quests", "goals"]) expect(search(PLACES, word).map(({ docs }) => docs), word).toContain("/docs/goals");
  });

  it("marks what fits, once, also when two words fit the same letters", () => {
    const [hit] = search(PLACES, "week weekly s");
    expect(marked(hit!.label, hit!.marks).map(({ text }) => text).join("")).toBe("Weekly sprint");
    expect(marked("Weekly sprint", [[0, 4], [0, 6], [7, 8]]).filter(({ on }) => on).map(({ text }) => text)).toEqual(["Week", "ly", "s"]);
  });

  it("offers the player whose id was typed, and keeps the id behind the #", () => {
    const [first] = search(PLACES, "u-48151", [HOPPER]);
    expect(first).toMatchObject({ label: "Open the player u-48151", to: "/app/a/players#u-48151" });
    for (const id of ["a:b|c", "lagoon", "board-7"]) expect(search(PLACES, id, [HOPPER]).at(-1)?.to, id).toBe(`/app/a/players#${encodeURIComponent(id)}`);
    // A plain word that fits something else is no id, and an id with a figure stands after all that fits.
    expect(names("board", "/app/a").some((label) => label.startsWith("Open the player"))).toBe(false);
    expect(search([place("Sprint 2")], "2", [HOPPER]).map(({ label }) => label).filter((label) => /Sprint 2|player 2$/.test(label))).toEqual(["Sprint 2", "Open the player 2"]);
    expect(names("board", "/app/a")[0]).toBe("Boards");
    expect(search(PLACES, "u-48151")).toEqual([]); // There is no app yet, so there is nobody to open.
    // With no app open, each app gets a line.
    expect(search(PLACES, "u-48151", [HOPPER, { at: "/app/b", name: "Word Garden" }]).map(({ to, kind }) => [to, kind])).toEqual([["/app/a/players#u-48151", "Sky Hopper"], ["/app/b/players#u-48151", "Word Garden"]]);
    for (const no of ["ann@example.test", "two words", "x".repeat(129)]) expect(names(no, "/app/a").some((label) => label.startsWith("Open the player")), no).toBe(false);
  });

  it("leads support work to Players, for who may do it", () => {
    const home = { ...HOPPER, manage: true, live: true };
    for (const [text, label] of [["give points", "Give or take points"], ["take points", "Give or take points"], ["refund", "Give or take points"], ["repair a streak", "Repair a streak or give freezes"], ["delete a player", "Delete a player"], ["hide a player", "Hide or show a player"]])
      expect(search(PLACES, text!, [home])[0], text).toMatchObject({ label, to: "/app/a/players", kind: "Sky Hopper" });
    expect(search(PLACES, "undo", [home]).map(({ label }) => label).sort()).toEqual(["Change a counter", "Give or take points", "Hide or show a player", "Take back an achievement"]);
    // The name of the app alone brings none of them, and neither does it without the right.
    expect(search(PLACES, "sky hopper", [home]).some(({ job }) => job)).toBe(false);
    expect(search(PLACES, "give points", [HOPPER]).some(({ job }) => job)).toBe(false);
    // An app that takes no changes still removes and downloads.
    expect(search(PLACES, "delete a player", [{ ...home, live: false }])[0]!.label).toBe("Delete a player");
    expect(search(PLACES, "give points", [{ ...home, live: false }]).some(({ job }) => job)).toBe(false);
  });

  it("says what a refusal means and where it shows", () => {
    expect(search(PLACES, "tiebreak_missing", [HOPPER]).slice(0, 2)).toMatchObject([
      { label: "tiebreak_missing", about: REASONS.tiebreak_missing, to: "/app/a/events?show=refused&why=tiebreak_missing" },
      { docs: "/docs/errors#tiebreak_missing" },
    ]);
    expect(search(PLACES, "Tiebreak missing", [HOPPER])[0]!.label).toBe("tiebreak_missing");
    expect(search([place("Sky Hopper (test)", { also: "test app" })], "test app", [HOPPER])[0]!.label).not.toMatch(/test_app/); // Words mean a page, not a code that has them.
    expect(search(PLACES, "bad_key", [HOPPER])[0]).toMatchObject({ label: "bad_key", docs: "/docs/errors#bad_key" }); // No event ever has it.
  });

  it("opens a key by its first 12 characters, and calls anything longer a secret", () => {
    expect(isSecret("sr_sk_AbCd12")).toBe(false);
    expect(search(PLACES, "sr_sk_AbCd12", [HOPPER])[0]).toMatchObject({ to: "/app/a/keys#sr_sk_AbCd12" });
    for (const secret of [`sr_sk_${"x".repeat(43)}`, `Authorization: Bearer sr_sk_${"x".repeat(43)}`, "sr_sk_AbCd123", `sr_ck_${"x".repeat(43)}`, `sr_ak_${"x".repeat(43)}`, `sr_wh_${"x".repeat(43)}`, `sr_pt_${"x".repeat(30)}`, `sr_ps_${"x".repeat(60)}`, `sr_rc_${"x".repeat(100)}`, `sr_gk_${"x".repeat(43)}`]) expect(isSecret(secret), secret).toBe(true);
    expect(isSecret(`sr_pk_${"x".repeat(43)}`)).toBe(false); // A public key is no secret, and no player either.
    expect(names(`sr_pk_${"x".repeat(43)}`, "/app/a")).toEqual(["Open the public keys"]);
    expect(search(PLACES, "sr_gk_AbCd12", [HOPPER])[0]).toMatchObject({ label: "Open the signing keys", to: "/app/a/keys/signing" }); // Nothing of the key is in the address.
    expect(search(PLACES, "signature").map(({ docs }) => docs)).toContain("/docs/no-server");
    expect(search(PLACES, "sr_ak_AbCd12", [HOPPER])).toEqual([]);
    expect(search(PLACES, "sr_ck_AbCd12", [HOPPER])).toEqual([]); // The key of a studio is in no app.
  });

  it("knows every page of the docs, by its name there", () => {
    const pages = [...guides, ...howTo, reference].filter(({ hidden }) => !hidden).map(({ path, nav }) => [path, nav]);
    expect(DOCS.map(([path, name]) => [path, name]).sort()).toEqual(pages.sort());
  });
});

describe("letting an agent in", () => {
  it("has the commands of the docs", async () => {
    const { WAYS } = await Object.values(import.meta.glob<{ WAYS: Record<string, { steps: string[] }> }>("../src/agents.tsx"))[0]!();
    const page = renderToStaticMarkup(guides.find(({ path }) => path === "/docs/mcp")!.body);
    for (const step of Object.values(WAYS).flatMap(({ steps }) => steps)) for (const part of step.split("{mcp}")) expect(page).toContain(part);
  });
});

describe("the clock of a test app", () => {
  const board = (more: object) => ({ key: "b", title: "B", archived: false, closes_after: 0, season_start: null, season_days: null, ...more }) as BoardLine;
  const at = (text: string) => Date.parse(text);

  it("names the periods that stopped taking results on the way", () => {
    const [from, to] = [at("2026-12-23T10:00Z"), at("2026-12-28T00:00Z")]; // From a Wednesday to a Monday.
    expect(closed([board({ period: "day" }), board({ period: "week" }), board({ period: "month" }), board({ period: "all" }), board({ period: "day", archived: true })], from, to)).toMatchObject([
      { period: "day", times: 5, last: "2026-12-27" },
      { period: "week", times: 1, last: "2026-12-21" },
    ]);
    // One minute earlier the week is still open. With an hour more for late results, it is open for that hour.
    expect(closed([board({ period: "week" })], from, to - 60_000)).toEqual([]);
    expect(closed([board({ period: "week", closes_after: 60 })], from, to + 59 * 60_000)).toEqual([]);
    expect(closed([board({ period: "week", closes_after: 60 })], from, to + 60 * 60_000)).toHaveLength(1);
    // A period that ended before the move, and closes during it.
    // A board that runs once closes at its own hour, one time.
    const cup = board({ period: "once", starts: "2026-12-22T01:00:00.000Z", ends: "2026-12-22T02:30:00.000Z" });
    const over = Date.parse("2026-12-22T02:30:00Z");
    expect(closed([cup], over - 1, over)).toMatchObject([{ period: "event", times: 1, last: "2026-12-22" }]);
    expect([closed([cup], over, over + 9e9), closed([cup], over - 9e9, over - 1)]).toEqual([[], []]);
    expect(closed([board({ period: "day", closes_after: 720 })], from, from + 3 * 3_600_000)).toMatchObject([{ times: 1, last: "2026-12-22" }]);
    // The first season starts later.
    expect(closed([board({ period: "season", season_start: "2027-01-01", season_days: 7 })], from, at("2027-01-08T00:00Z"))).toMatchObject([{ times: 1, last: "2027-01-01" }]);
  });

  it("closes no period of a board for the last 24 hours or 7 days, and says how far back its list goes", () => {
    const hot = board({ period: "last_24_hours" });
    const warm = board({ period: "last_7_days", archived: true }); // Time goes on there too.
    const from = at("2026-12-23T10:30Z");
    expect(closed([hot, warm], from, at("2027-01-23T00:00Z"))).toEqual([]);
    const since = (to: string) => movedOn([hot, warm, board({ period: "day" }), board({ period: "all" })], from, at(to)).map(({ since }) => new Date(since).toISOString());
    expect(since("2026-12-23T10:59Z")).toEqual([]);
    expect(since("2026-12-23T11:00Z")).toEqual(["2026-12-22T11:00:00.000Z"]);
    expect(since("2026-12-23T12:00Z")).toEqual(["2026-12-22T12:00:00.000Z", "2026-12-16T12:00:00.000Z"]);
  });

  it("says why a period closed so long after its end", () => {
    const [first] = closed([board({ period: "day", closes_after: 3600 })], at("2026-12-23T10:00Z"), at("2026-12-29T10:00Z"));
    expect(lateWords(first!.period, first!.late)).toBe("Each day takes results for 60 hours after it ends.");
    expect([lateWords("week", 60), lateWords("day", 90), lateWords("day", 0)]).toEqual(["Each week takes results for 1 hour after it ends.", "Each day takes results for 90 minutes after it ends.", ""]);
    expect([1, 59, 60, 90].map(lasts)).toEqual(["1 minute", "59 minutes", "1 hour", "90 minutes"]);
  });

  it("counts the days and weeks that ended, by UTC", () => {
    expect(ended(at("2026-12-27T23:00Z"), at("2026-12-28T00:00Z"))).toEqual({ days: 1, weeks: 1 });
    expect(ended(at("2026-12-23T00:00Z"), at("2026-12-23T23:59Z"))).toEqual({ days: 0, weeks: 0 });
    expect(new Date(weeksFrom(at("2026-12-27T23:00Z"), 1)[0]!).toISOString()).toBe("2026-12-21T00:00:00.000Z");
  });

  it("goes to the start of a later day, and 400 days ahead at most", () => {
    const now = at("2026-12-23T23:58:30Z");
    expect(until("2026-12-24", now, now)).toEqual({ minutes: 2 });
    for (const day of ["2026-12-23", "2026-02-30", "24.12.2026", "", "2029-01-01"]) expect(until(day, now, now), day).toHaveProperty("wrong");
  });
});
