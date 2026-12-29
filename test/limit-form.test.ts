import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { AppLimits, LimitLine, OpsLimits } from "../worker/contract";
import { ALL, COPY, PRODUCTS, type Plan, type Product, dollars, productsOf } from "../worker/guard-words";
import { WORDS, amount, costs, fullWords, means, numberIn, share, stepsIn, textOf, together, withPlan, wrongLimit } from "../src/limit-words";

/* The form of the spending limits: what it says, what it takes, and what each person can do with it. */

let answer: unknown;
let me = { ops: false };
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: () => ({ data: answer, reload: async () => {} }) }));
vi.mock("../src/shell", () => ({ useMe: () => me, useStudio: () => ({ studio: { id: "ws-1", name: "Night Owl" } }), useApps: () => ({}) }));
const load = (files: Record<string, () => Promise<unknown>>) => Object.values(files)[0]!() as Promise<Record<string, (props: object) => unknown>>;
const form = await load(import.meta.glob("../src/limits.tsx"));
const desk = await load(import.meta.glob("../src/ops/limits.tsx"));
const html = (page: unknown, data: unknown, props: object = {}, at = "/") => {
  answer = data;
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, createElement(page as never, props)));
};

const line = (product: Product, more: Partial<LimitLine> = {}): LimitLine => ({ product, known: PRODUCTS[product].known, per: PRODUCTS[product].per.free, used_today: 10, used_month: 20, used: product === "neurons" ? 0 : 10, limit: null, full: null, reaches: null, ...more });
const may = (manage: boolean) => ({ boards: manage, manage, clear: manage, messages: true, own: manage });
const ofApp = (more: Partial<AppLimits> = {}, lines: Partial<Record<Product, Partial<LimitLine>>> = {}): AppLimits => ({ begins: "2027-01-01", ends: "2027-02-01", rows_per_score: 9, own: false, may: may(true), lines: productsOf("app").map((product) => line(product, lines[product])), ...more });

describe("the numbers that somebody types", () => {
  it("are read without a guess", () => {
    expect(["50000", "50,000", "50 000", " 1,000,000 ", "0"].map((text) => numberIn("rows_written", text))).toEqual([50_000, 50_000, 50_000, 1_000_000, 0]);
    for (const text of ["", "1.5", "1,5", "5000,000", "-1", "1e6", "a", "1".repeat(16)]) expect(numberIn("rows_written", text), text).toBeNaN();
    expect(["5", "0.5", "0.001"].map((text) => numberIn("stored", text))).toEqual([5e9, 5e8, 1e6]);
    for (const text of ["0,5", "1,000", ".5", "5 GB"]) expect(numberIn("stored", text), text).toBeNaN();
  });
  it("come back as they were", () => {
    for (const [product, n] of [["rows_written", 52_345_678], ["stored", 123_456_789], ["mails", 0]] as const) expect(numberIn(product, textOf(product, n))).toBe(n);
  });
  it("are refused above the level above, with the highest that fits", () => {
    expect(wrongLimit("rows_written", "80,001", 80_000)).toBe("80,000 rows is the highest number that fits here.");
    expect(wrongLimit("rows_written", "80,000", 80_000)).toBeUndefined();
    expect(wrongLimit("rows_written", "9")).toBeUndefined();
  });
  it("read the steps of the mails", () => {
    expect([stepsIn("90, 50 75%"), stepsIn(""), stepsIn("0"), stepsIn("101"), stepsIn("1 2 3 4 5 6")]).toEqual([[50, 75, 90], [], undefined, undefined, undefined]);
  });
});

describe("what the form says", () => {
  it("writes short amounts", () => {
    expect([amount("rows_written", 41_230), amount("rows_read", 25e9), amount("stored", 3.2e8), amount("d1_stored", 0), amount("requests", 1)]).toEqual(["41,230 rows", "25 billion rows", "320 MB", "0 GB", "1 call"]);
  });
  it("says how many scores fit only when that was measured", () => {
    const said = "Room for about 10,000 scores a day from your server. Games without a server can send about 3,100 and add 1,700 new players.";
    expect(means("rows_written", 100_000, "day", 9)).toBe(said);
    expect(means("rows_written", 3_000_000, "month", 9)).toBe(said);
    expect(means("rows_written", 100_000, "day", 9, 35)).toContain("send about 1,500 and add 870 new"); // The desk knows its own part.
    expect(means("rows_written", 100_000, "day", null)).toBeUndefined();
    expect(means("rows_written", 0, "day", 9)).toContain("stops at once");
  });
  it("names whose limit is full, and gives a studio nothing of the copy", () => {
    const full = (who: "all" | "strangers", level: "copy" | "studio" | "app") => fullWords(line("rows_written", { full: { who, level } }), "app", "2027-02-01")!;
    expect(full("all", "app")).toEqual({ title: "This limit is reached", then: "New scores and changes are refused until midnight UTC. Boards can still be read." });
    expect(full("all", "studio").title).toBe("The limit of the studio is reached");
    expect(full("all", "copy").title).toBe("The whole copy has no room left for this app");
    expect(full("strangers", "app").then).toContain("Your own server goes on.");
    expect(fullWords(line("requests", { full: { who: "reads", level: "copy" } }), "app", "")).toEqual({ title: "The whole copy has little room left for this app", then: "Boards, ranks and progress can't be loaded until midnight UTC, not even by your own server. It can still send scores and load game saves." });
    expect(ALL.filter((product) => WORDS[product].reads)).toEqual(["requests", "rows_read", "busy"]); // Those that `judge` can stop for reads alone.
    expect(fullWords(line("rows_written"), "app", "")).toBeUndefined();
    expect(fullWords(line("rows_written", { per: "month", used: 9, limit: 5, full: { who: "all", level: "app" } }), "app", "2027-02-01")!.then).toContain("until 2027-02-01");
    expect(fullWords(line("stored", { full: { who: "all", level: "app" } }), "app", "")!.then).toContain("until something is deleted");
  });
  it("has words for each product, and a share that a limit of 0 fills", () => {
    expect(Object.keys(WORDS).sort()).toEqual([...ALL].sort());
    expect([share({ used: 5, limit: 10 }), share({ used: 0, limit: 0 }), share({ used: 5, limit: null })]).toEqual([0.5, 1, null]);
  });
  it("speaks of money only where Cloudflare sends a bill", () => {
    expect(costs("rows_written", "paid", 52e6)).toBe("Up to about $2 a month above your plan.");
    expect(costs("rows_written", "free", 200_000)).toContain("changes nothing");
    expect(costs("r2_stored", "free", 12e9)).toContain("$0.04 a month");
    expect(together([line("rows_written", { limit: 52e6 }), line("d1_read"), line("worker_requests", { limit: 20e6 })], "paid")).toEqual({ most: 2, off: 1 });
    expect(together([line("rows_written")], "free")).toEqual({ most: 0, off: 0 });
  });
  it("takes a number for a day back when the plan counts by month, and keeps the rest", () => {
    const settings = { ...COPY, copy: { rows_written: 200_000, r2_stored: 5e9, d1_stored: null } };
    expect(withPlan(settings, "paid")).toEqual({ next: { ...settings, plan: "paid", copy: { r2_stored: 5e9 } }, back: ["rows_written", "d1_stored"] });
    expect(withPlan(settings, "free")).toEqual({ next: settings, back: [] });
  });
});

describe("the part of an app and of a studio", () => {
  const app = (data: AppLimits) => html(form.SpendingLimits, data, { level: "app", path: "/api/apps/a", live: true });
  it("starts with the studio's limits and nothing to set", () => {
    const page = app(ofApp());
    for (const text of ["Use the studio&#x27;s limits", "Set limits for this app", "Scores and changes", "Calls", "Stored data", "3 more limits", "AI checks", "/app/s/ws-1/settings/limits"]) expect(page, text).toContain(text);
    for (const text of ["Set a limit<", "Take the limit away", "/ops/limits", "class=\"meter\""]) expect(page, text).not.toContain(text);
  });
  it("shows a limit of its own with its meter, and that a lower one above counts", () => {
    const page = app(ofApp({ own: true }, { rows_written: { limit: 100_000, most: 40_000 } }));
    for (const text of ["Change: Scores and changes", "Set a limit: Calls", "class=\"meter\"", "Room for about 10,000 scores a day from your server.", "The studio allows 40,000 rows a day."]) expect(page, text).toContain(text);
  });
  it("says which limit of the level above counts where nothing is set here", () => {
    expect(app(ofApp())).toContain("The studio has no limits of its own, so only those of the whole copy count.");
    const under = app(ofApp({}, { rows_written: { most: 40_000 } }));
    expect(under).toContain("The studio&#x27;s limit is 40,000 rows a day, for all its apps together.");
    expect(under).not.toContain("no limits of its own");
    expect(app(ofApp({ own: true }, { rows_written: { used: 80, limit: 100 } }))).toContain("80% used. It counts as full at 90%.");
    expect(app(ofApp({ own: true }, { rows_written: { per: "month", used: 80, limit: 100 } }))).not.toContain("counts as full");
  });
  it("shows a member everything and lets them change nothing", () => {
    const page = app(ofApp({ own: true, may: may(false) }, { rows_written: { limit: 100_000, full: { who: "all", level: "app" } } }));
    for (const text of ["This app has its own limits.", "An owner or an admin of Night Owl can change that.", "This limit is reached"]) expect(page, text).toContain(text);
    expect(page).not.toMatch(/<button|type="radio"/);
  });
  it("leads the owner of the copy to the desk, and nobody else", () => {
    const studio = () => html(form.SpendingLimits, ofApp(), { level: "studio", path: "/api/studios/s", live: true });
    expect(studio()).not.toContain("/ops/limits");
    me = { ops: true };
    expect(studio()).toContain("/ops/limits");
    me = { ops: false };
  });
});

describe("the page of the desk", () => {
  const data = (plan: Plan, more: Partial<OpsLimits> = {}, copy: Partial<Record<Product, number | null>> = {}): OpsLimits => ({
    begins: "2027-01-01", ends: "2027-02-01", rows_per_score: null, settings: { ...COPY, plan, copy }, defaults: { ...COPY, plan, copy: {} }, mail: true, backups: { fewer: [], none: [] },
    lines: ALL.map((product) => {
      const limit = copy[product] === null ? null : (copy[product] ?? PRODUCTS[product][plan]);
      return line(product, { per: PRODUCTS[product].per[plan], usual: PRODUCTS[product][plan], limit, ...(limit !== null && { dollars: dollars(product, plan, limit) }) });
    }),
    ...more,
  });
  /** All its views, one after the other. */
  const page = (of: OpsLimits) => ["", "/plan", "/stop"].map((view) => html(desk.SpendingLimits, { ...of, intake: "on", alerts: "on" }, {}, `/ops/limits${view}`)).join("");
  it("is calm for a copy that nobody set up", () => {
    const calm = page(data("free"));
    for (const text of ["inside what Cloudflare gives for free", "11 more limits", "AI checks", "Databases of the apps, rows written", "Stop all writes", "Spend Management", "Newest backups that always stay", "Part of a day for calls that only read", "Scores from servers still count until 90%"]) expect(calm, text).toContain(text);
    for (const text of ["No mail about a limit can reach you", "Day of the month", "limit is off", "details open"]) expect(calm, text).not.toContain(text);
  });
  it("says in red when no mail can arrive, and which apps have fewer backups", () => {
    expect(page(data("free", { mail: false }))).toContain("No mail about a limit can reach you.");
    const full = page(data("free", { backups: { fewer: [{ app: "a", name: "Egg Hunt", since: "2027-01-03" }], none: [{ app: "b", name: "Moon" }] } }));
    for (const text of ["lost old backups", "since 2027-01-03", "got no new backup", "/ops/apps/b"]) expect(full, text).toContain(text);
  });
  it("says what the limits can add, and that one without a limit has no end", () => {
    expect(page(data("paid", {}, { rows_written: 53e6 }))).toContain("about $3 a month");
    const off = page(data("paid", {}, { d1_read: null }));
    for (const text of ["One limit is off", "No limit: Cloudflare bills whatever is used", "Day of the month on which it renews"]) expect(off, text).toContain(text);
    expect(off).toMatch(/<details class="limits-more" open/);
  });
});
