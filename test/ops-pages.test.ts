import { type Context, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";
import { wordingState } from "../worker/clef-words";
import type { AlertRules, AuditLine, OpsAppInfo, OpsApp, OpsDirectory, OpsEnding, OpsPersonInfo, OpsSettings, OpsStudioInfo } from "../worker/contract";

/* The pages of the desk with an answer already there. No browser here: this reads what they say and where they lead. */

let answer: unknown;
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: () => ({ data: answer, reload: () => {} }) }));
// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const pages = Object.assign({}, ...(await Promise.all(Object.values(import.meta.glob<object>("../src/ops/{studios,people,apps,directory}.tsx")).map((load) => load())))) as Record<"Studio" | "Studios" | "Person" | "AppList" | "AppPage" | "Directory", () => unknown>;
const { Studio, Studios, Person, AppList, AppPage, Directory } = pages;
const { Alone } = (await Object.values(import.meta.glob<object>("../src/ops/kit.tsx"))[0]!()) as { Alone: Context<{ is: boolean; look: () => void }> };
vi.stubGlobal("location", { host: "copy.example" });

const html = (page: () => unknown, data: unknown, at = "/x", path = "/:workspace", alone = false) => {
  answer = data;
  const routes = createElement(Routes, null, createElement(Route, { path, element: createElement(page as never) }));
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, createElement(Alone, { value: { is: alone, look: () => {} } }, routes)));
};

const app: OpsApp = { id: "app-1", name: "Game", workspace: "ws-1", status: "live", used: 10, created: 1, events: 1, players: 1, refused: 0, rows: 1, storage: 1, month_players: 1, cost: 0 };
const line: AuditLine = { time: 1, by: "scoreroost", who: "scoreroost", what: "studio.wait", target: "ws-1", studio: 1, name: "Night Owl", you: false, detail: null };
const member = (user: string, role: "owner" | "admin") => ({ user, email: `${user}@x.test`, role, frozen: false, created: 1 });
const studio: OpsStudioInfo = {
  id: "ws-1", name: "Night Owl", created: 1, state: "active", state_until: null, frozen: false, owner: "ann@x.test", apps: 1, people: 2, events: 5, waits: null,
  stopped: null, may_end: false, warned: null, player_mail: false, player_mail_free: false, player_mail_from: "shared", gives: { apps: 100 }, own: { apps: null, most: {} }, plan: "free", wait_days: 14, offer: null,
  members: [member("ann", "owner"), member("bob", "admin")], list: [app], pictures: [{ id: "pic", app: "app-1", kind: "logo", name: "Game", shown: true }], copy_keys: { live: 0, last_used: null }, trail: [line],
};

it("shows a profile that waits beside the public one, and marks what changed", () => {
  const shown = { type: "game", name: "Nest", headline: "Old line.", description: null, categories: ["quiz"], platforms: [], status: null, play_modes: [], price: null, languages: [], for_children: false, url: "https://nest.example.test/", board: null, logo: null, banner: null, screenshots: [{ id: "one", shape: "wide", alt: "The start." }] } as const;
  const now = { ...shown, headline: "New line.", categories: [], screenshots: [{ id: "two", shape: "tall", alt: "The end." }] };
  const one = { app: "app-1", name: "Game", workspace: "ws-1", state: "waiting", reason: null, proved: 1, how: "dns", misses: 0, reports: {}, now, shown, created: 1, changed: 2 };
  const page = html(Directory, { on: true, queue: [one], shown: [] } as unknown as OpsDirectory, "/ops/directory", "/ops/directory");
  for (const text of ["Public now", "Waits for your yes", "Old line.", "New line.", 'src="/api/ops/pictures/one"', 'src="/api/ops/pictures/two" alt="The end." width="720" height="1280"', "nothing"]) expect(page, text).toContain(text);
  expect(page.match(/changed<\/span>/g)).toHaveLength(3); // The line, the categories and the screenshots.
  // A first one stands alone, with no mark.
  const alone = html(Directory, { on: true, queue: [{ ...one, shown: null }], shown: [] } as unknown as OpsDirectory, "/ops/directory", "/ops/directory");
  for (const text of ["Public now", "changed</span>", "Old line."]) expect(alone, text).not.toContain(text);
});

it("shows a studio with what the desk can do now, and nothing else", () => {
  const open = html(Studio, studio);
  for (const text of ["Stop studio", "Exceptions for this studio", "Every studio has 100", "Offer the studio", "Take it down", 'src="/api/ops/pictures/pic"', "/ops/developers/ann", "/ops/apps/app-1", "/ops/audit?workspace=ws-1", "/ops/studios/ws-1", ">ScoreRoost<"]) expect(open, text).toContain(text);
  for (const text of ["Delete studio", "Make owner", "waits for you", "/ops/developers/scoreroost"]) expect(open, text).not.toContain(text);

  // Whether it may send codes to players, and with which address.
  for (const text of ["Player mail", "Codes by email to players", "Codes share the address of all other mail", "You can give players' codes another address".replace("'", "&#x27;"), "/ops/settings/mail"]) expect(open, text).toContain(text);
  expect(html(Studio, { ...studio, player_mail_from: "own" })).toContain("Codes have their own address");
  expect(html(Studio, { ...studio, player_mail_from: "none" })).toContain("no code is sent");
  const free = html(Studio, { ...studio, player_mail_free: true });
  expect(free).toContain("needs no yes");
  expect(free).not.toContain("Codes by email to players");

  const back = html(Studio, { ...studio, state: "closing", owner: null, waits: "back", may_end: true, members: [member("bob", "admin")] });
  for (const text of ["waits for you", "no date", "Delete studio", "Make owner", "Make somebody else the owner"]) expect(back, text).toContain(text);
  expect(back).not.toContain("Offer the studio");

  // Only a studio without an owner goes on a day.
  expect(html(Studio, { ...studio, state: "closing", state_until: Date.parse("2027-02-03") })).not.toContain("Deleted on");

  const stopped = html(Studio, { ...studio, frozen: true, stopped: "owner" });
  expect(stopped).toContain("Stop it by itself too");
  for (const text of ["Resume studio", "/pictures/pic", "Offer the studio"]) expect(stopped, text).not.toContain(text);
  expect(html(Studio, { ...studio, frozen: true, stopped: "itself" })).toContain("Resume studio");

  const offered = html(Studio, { ...studio, offer: { receiver: "bob", desk: true, from: Date.parse("2027-01-06"), until: Date.parse("2027-02-05") } });
  expect(offered).toContain("They can say yes from 2027-01-06 until 2027-02-05.");
  expect(offered).toContain("Take it back");
  expect(html(Studio, { ...studio, offer: { receiver: "bob", desk: false, from: 1, until: 2 } })).not.toContain("Take it back");
  for (const page of [open, back, stopped]) expect(page).not.toMatch(/\bplans?\b|\bfree\b|\bgift\b/i);
});

it("keeps the filter on the way to older studios", () => {
  const page = html(Studios, { studios: [{ ...studio, waits: "alone", owner: null }], next: 7 }, "/x?needs=1");
  for (const text of ["waits for you", "?needs=1&amp;before=7", "/ops/studios/ws-1", ">none<"]) expect(page, text).toContain(text);
  expect(html(Studios, { studios: [], next: null }, "/x?needs=1")).toContain("No studio waits for you");
  expect(html(Studios, { studios: [], next: null })).toContain("No studio yet");
});

it("sorts the apps by what the address asks for, and by the most events when it asks for nothing it knows", () => {
  const apps = [{ ...app, id: "app-busy", events: 9 }, { ...app, id: "app-refusing", events: 1, refused: 5 }];
  const first = (at: string) => /href="\/ops\/apps\/(app-[a-z]+)"/.exec(html(AppList, { apps }, at, "/ops/apps"))![1];
  expect(first("/ops/apps?sort=refused")).toBe("app-refusing");
  for (const at of ["/ops/apps", "/ops/apps?sort=toString", "/ops/apps?sort=nothing"]) expect(first(at), at).toBe("app-busy");
});

it("shows what a change was on by name, and tells your own work in a studio from another person's", async () => {
  const { AuditTable } = (await Object.values(import.meta.glob<object>("../src/ops/kit.tsx"))[0]!()) as { AuditTable: (props: { lines: AuditLine[] }) => null };
  const table = (more: Partial<AuditLine>) => html(() => createElement(AuditTable, { lines: [{ ...line, ...more }] }), null, "/x", "/x");
  for (const text of ['href="/ops/studios/ws-1"', ">Night Owl<", "ws-1"]) expect(table({}), text).toContain(text);
  expect(table({ target: "app-1", studio: 0, name: "Game" })).toContain('href="/ops/apps/app-1"');
  expect(table({ target: "gone", studio: 0, name: null })).not.toContain('href="/ops/apps/gone"');
  expect(table({ target: null, name: null })).toContain("the whole copy");
  for (const [more, says] of [[{ by: "developer", you: true }, "You, in a studio"], [{ by: "agent", you: true }, "Your agent"], [{ by: "developer" }, "A person"], [{ by: "agent" }, "An agent"], [{ by: "owner", you: true }, ">You<"]] as const) expect(table({ who: "u", ...more }), says).toContain(says);
});

it("leads from an app and from a person to each studio, also when nobody owns it", () => {
  const info: OpsAppInfo = { ...app, status: "suspended", user: "", keys: [], days: [], live: null, backups: [], trail: [] };
  const page = html(AppPage, info, "/x", "/:app");
  expect(page).toContain("/ops/studios/ws-1");
  expect(page).not.toContain("/ops/developers/");
  expect(html(AppPage, { ...info, user: "ann" }, "/x", "/:app")).toContain("/ops/developers/ann");
  // Also without a backup: the first night of an app is not over yet.
  for (const text of ["Go back to a minute", 'type="datetime-local"', "Any minute from the last 30 days"]) expect(page, text).toContain(text);
  expect(html(AppPage, { ...info, status: "deleting" }, "/x", "/:app")).not.toContain("Go back to a minute");

  const person: OpsPersonInfo = { you: false, user: "ann", email: "ann@x.test", waits: false, created: 1, last_seen: null, workspace: "ws-1", frozen: false, apps: 1, agents: 0, list: [], trail: [], studios: [{ id: "ws-1", name: "Own", state: "active", frozen: false, role: "owner" }, { id: "ws-2", name: "Other", state: "closing", frozen: false, role: "viewer" }] };
  const both = html(Person, person, "/x", "/:user");
  for (const text of ["/ops/studios/ws-1", "/ops/studios/ws-2", "viewer"]) expect(both, text).toContain(text);
  for (const text of ["Freeze", "Delete person", "Sign out everywhere"]) expect(both, text).toContain(text);

  // Their own login: nobody can freeze or delete it here.
  const mine = html(Person, { ...person, you: true }, "/x", "/:user");
  for (const text of ["Sign out everywhere", "This is your own login.", 'href="/app/account"']) expect(mine, text).toContain(text);
  for (const text of ["Freeze<", "Delete person"]) expect(mine, text).not.toContain(text);
});

it("leaves the public game list out of the menu while you are alone and it is off", async () => {
  const { default: Desk } = (await Object.values(import.meta.glob<object>("../src/ops.tsx"))[0]!()) as { default: () => unknown };
  const menu = (alone: boolean, directory: "on" | "off") => html(Desk, { alone, directory }, "/ops/nothing", "/ops/*");
  expect(menu(true, "off")).not.toContain('href="/ops/directory"');
  for (const page of [menu(true, "on"), menu(false, "off")]) expect(page).toContain('href="/ops/directory"');
});

it("says what the public game list is while it is off", () => {
  const off = { on: false, queue: [], shown: [] } satisfies OpsDirectory;
  const page = html(Directory, off, "/ops/directory", "/ops/directory");
  for (const text of ["Public game list", "copy.example/apps", "It&#x27;s off, so nobody sees anything.", "How it works", "A developer opens the profile", "Turn it on"]) expect(page, text).toContain(text);
  for (const text of ['href="/apps"', "Waiting for your answer", "Games you said yes to"]) expect(page, text).not.toContain(text);
  const alone = html(Directory, off, "/ops/directory", "/ops/directory", true);
  expect(alone).toContain("you open the profile");
  expect(alone).not.toContain("A developer");
  const on = html(Directory, { ...off, on: true }, "/ops/directory", "/ops/directory");
  for (const text of ['href="/apps"', "Turn it off", "Waiting for your answer", "Games you said yes to"]) expect(on, text).toContain(text);
  expect(on).not.toContain("How it works");
});

it("shows the end of the service with what can be done now, and says UTC", async () => {
  const { Settings } = await Object.values(import.meta.glob<Record<string, () => unknown>>("../src/ops/system.tsx"))[0]!();
  const settings: OpsSettings = { intake: "on", mcp: "on", alerts: "on", studio_moves: "on", directory: "off", check_pictures: "off", upload_wording: wordingState("uploads"), ai: true, first_setup: "", quiet_login_months: "24", run_by: "", run_by_contact: "", run_by_notice: "", last_day: "", email: true, alone: false };
  const alertRules: AlertRules = { kinds: { limits: "now", errors: "now", jobs: "now", apps: "now", people: "now" }, hour: 8, quiet_hours: 6, error_mails: 10 };
  const none: OpsEnding = { last_day: null, over: false, fetch_until: null, may_delete: false, first: "2027-03-31", word: "end the service", mails: { sent: 0, wait: 0, a_day: 200, held: false }, left: { studios: 2, apps: 3 } };
  Object.assign(settings, { months: 24, people: [], more: 0, mail: true, deletes: true }); // One answer serves every read here, also the list of logins that nobody uses.
  Object.assign(settings, { rules: alertRules, defaults: alertRules, waiting: 0 }); // And which alerts come by mail.
  const views = (data: unknown) => ["", "/mail", "/switches", "/end"].map((view) => html(Settings!, data, `/ops/settings${view}`, "/ops/settings/*")).join("");
  const page = (more: Partial<OpsEnding> = {}) => views({ ...settings, ...none, ...more, ...(!more.last_day && { last_day: null }) });
  const calm = page();
  for (const text of ["End of the service", "Set the last day", "goes on"]) expect(calm, text).toContain(text);
  for (const text of ["Call it off", "waiting.", "Left here"]) expect(calm, text).not.toContain(text);

  // Alone, the parts about other people are closed away. The way to the public game list is always there.
  const alone = views({ ...settings, ...none, alone: true });
  for (const text of ["Delete unused logins", "Warn and delete studios without an owner", "Set the last day", "For when other people have a login here"]) expect([calm.includes(text), alone.includes(text)], text).toEqual(text.startsWith("For") ? [false, true] : [true, false]);
  for (const page of [calm, alone]) expect(page).toContain('href="/ops/directory"');
  expect(views({ ...settings, ...none, alone: true, last_day: "2027-03-31" })).toContain("Move to a later day"); // One that is set stays in sight.

  // With Cloudflare's login its list decides. Else people are added, and nobody can register.
  const theirs = views({ ...settings, ...none, cloudflare: { team: "acme.cloudflareaccess.com" } });
  expect(theirs).toContain("its policy decides who may");
  for (const text of ["Nobody can register", "/ops/developers"]) expect([calm.includes(text), theirs.includes(text)], text).toEqual([true, false]);
  const wrong = views({ ...settings, ...none, cloudflare: { team: null } });
  for (const text of ["bun run setup login", "bun run code"]) expect([theirs.includes(text), wrong.includes(text)], text).toEqual([false, true]);
  for (const text of ["by Cloudflare&#x27;s list", "has a login here"]) expect([theirs.includes(text), wrong.includes(text)], text).toEqual([true, false]);

  const set = page({ last_day: "2027-04-10", fetch_until: "2027-05-10", mails: { sent: 1, wait: 4, a_day: 200, held: true } });
  for (const text of ["2027-04-10", "midnight UTC", "2027-05-10", "1 sent, 4 waiting.", "Move to a later day", "Call it off", "No mail goes out while", "nobody new, because the service ends"]) expect(set, text).toContain(text);

  const over = page({ last_day: "2027-04-10", fetch_until: "2027-05-10", over: true });
  for (const text of ["2 studios", "3 apps", "You can delete them after 2027-05-10."]) expect(over, text).toContain(text);
  for (const text of ["Call it off", "Move to a later day"]) expect(over, text).not.toContain(text);
  expect(page({ last_day: "2027-04-10", fetch_until: "2027-05-10", over: true, may_delete: true })).toContain("/ops/studios");
});
