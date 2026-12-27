import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signInAfter } from "../worker/app-object/sign-in-setup";
import type { PlayerAccounts, Rewards } from "../worker/contract";
import { type SignInNow, signInSettings } from "../worker/schemas";
import { MOST_RETURNS, OWN_WORDS } from "../worker/sign-in-words";

/* The part "Player accounts" in the settings of an app: its form says what the server says, and each state has its words. */

let answer: PlayerAccounts;
let app: Record<string, unknown>;
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: () => ({ data: answer, reload: async () => {} }), useCheck: () => ({}) }));
vi.mock("../src/app", () => ({ Words: ({ children }: { children: string }) => children, useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }) }));
vi.mock("../src/shell", () => ({ useMe: () => ({}), useStudio: () => ({}), useApps: () => ({}) }));
type Draft = { contact: string; order: string[]; on: string[]; apple: string; google: string; returns: string; look: Record<string, unknown>; words: Record<string, string> };
type Form = {
  wrongReturn: (text: string) => string | undefined;
  wrongReturns: (text: string) => string | undefined;
  wrongSentence: (text: string) => string | undefined;
  draftOf: (now: SignInNow) => Draft;
  pageOf: (draft: Draft) => object;
  missingOf: (draft: Draft, of: object) => { what: string; met: boolean; needed: boolean; to?: string }[];
  PlayerAccounts: (props: object) => unknown;
};
const form = (await Object.values(import.meta.glob("../src/player-accounts.tsx"))[0]!()) as Form;

const GOOGLE = "123456789012-pageofthenest.apps.googleusercontent.com";
const page: NonNullable<SignInNow["page"]> = { ways: ["google", "email"], google: GOOGLE, returns: ["https://game.example/in"], look: { bg: "102030", radius: 12, logo: false, look: "light" }, words: { title: "Entrar" } };
beforeEach(() => {
  app = { id: "a1", name: "Nest", status: "live", workspace: { id: "w", name: "Owl" } };
  answer = { ways: { apple: "off: none", google: "ready", email: "ready", page: "ready" } as never, mail: "ready", mails: { a_month: 2400, a_day: 160 }, clients: { google: [GOOGLE], apple: [] }, addresses: { page: "https://scores.example/play/sr_pk_A", delete: "https://scores.example/play/sr_pk_A/delete", back: "https://scores.example/play/back" } };
});
const html = (setup: Partial<Rewards>) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(form.PlayerAccounts as never, { setup: { privacy_url: "https://game.example/privacy", ...setup }, reload: async () => {} })));
const off = (text: string) => text.match(/<input[^>]*role="switch"[^>]*>/g)!.map((one) => one.includes("disabled"));

describe("the return addresses", () => {
  const WRONG: Record<string, RegExp> = {
    "https://ann@game.example/": /user name/, "https://game.example/#a": /has a #/, "https://game.example/?code=1": /code or state/, "https://game.example/?STATE=1": /code or state/, "javascript:alert(1)": /can't open your game/, "data:text/html,a": /can't open/,
    "mygame:/signed-in": /needs a dot/, "http://game.example/": /starts with http/, "http://localhost/a": /starts with http/, "http://127.0.0.1:8080/a": /has a port/, "https://game.example./": /dot after the domain/, "https://Game.example/": /Write https:\/\/game\.example\//,
    "https://game.example": /Write https:\/\/game\.example\/$/, "https://game.example/ä": /outside a to z/, "https://xn--bcher-kva.example/": /outside a to z/, "com.example.game:": /slash and a path/, "com.example.game://a": /slash and a path/, "https://game.example/a b": /space/,
    "Com.example.game:/a": /capital/, "https://game.example/a/../b": /Write https:\/\/game\.example\/b/, "//game.example/": /beginning/, "game.example/in": /beginning/, "https://game/": /full domain/, "file:///etc/passwd": /can't open/, "https://": /isn't a whole/,
    [`https://game.example/${"a".repeat(300)}`]: /300/, "https://game.example\\@evil.example/": /./, "http://127.1/a": /./, "https://game.example/%zz\"": /./,
  };
  it("are refused with the reason, exactly where the server refuses them", () => {
    const saves = (text: string) => signInSettings.safeParse({ page: { returns: [text] } }).success;
    for (const [text, why] of Object.entries(WRONG)) {
      expect(form.wrongReturn(text), text).toMatch(why);
      expect(saves(text), text).toBe(false);
    }
    for (const text of ["https://game.example/in", "https://game.example:8443/a?b=c", "http://127.0.0.1/in", "com.example.game:/in"]) expect([form.wrongReturn(text), saves(text)], text).toEqual([undefined, true]);
  });
  it("name the line, and end at the most", () => {
    expect(form.wrongReturns("https://game.example/in\n\nmygame:/in")).toMatch(/^Line 2 needs a dot/);
    const many = Array.from({ length: MOST_RETURNS + 1 }, (_, i) => `https://game.example/${i}`);
    expect([form.wrongReturns(many.join("\n")), form.wrongReturns(many.slice(1).join("\n")), form.wrongReturns("")]).toEqual([`Up to ${MOST_RETURNS} addresses fit.`, undefined, undefined]);
  });
});

it("takes the sentences that the server takes", () => {
  for (const text of ["Entrar", "a".repeat(OWN_WORDS), "a".repeat(OWN_WORDS + 1), "", " ", "Ask ann@people.example", "See www.game.example", "two\nlines", "Olá, {game}"])
    expect(form.wrongSentence(text) === undefined, text.slice(0, 20)).toBe(signInSettings.safeParse({ page: { words: { title: text } } }).success);
});

it("sends a page that comes back as it was, and takes away what was emptied", () => {
  const sent = form.pageOf(form.draftOf({ page }));
  expect(signInAfter({}, signInSettings.parse({ page: sent })).page).toEqual(page);
  const empty = signInAfter({ page }, signInSettings.parse({ page: form.pageOf(form.draftOf({})) })).page;
  expect(empty).toEqual({ ways: [], returns: [] });
  expect(form.draftOf({}).order).toEqual(["apple", "email", "google"]);
  expect([form.draftOf({}).on, form.draftOf({ page }).order]).toEqual([[], ["google", "email", "apple"]]);
});

it("lists what is missing, with the way to each", () => {
  const of = (draft: Partial<Draft>, setup: object = {}, more: object = {}) => form.missingOf({ ...form.draftOf({}), ...draft }, { setup: { privacy_url: null, ...setup }, accounts: { ...answer, ...more }, app: { id: "a1", test: false } }).filter(({ met }) => !met).map(({ what }) => what);
  expect(of({})).toEqual(["The address of your privacy notice", "A contact for players"]);
  expect(of({ on: ["google", "email"], contact: "help@game.example" }, { privacy_url: "https://game.example/p" }, { addresses: { page: null } })).toEqual(["The web client ID from Google", "A public key, which gives the page its address", "Code by email, turned on"]);
  expect(of({ on: ["email"], contact: "help@game.example" }, { privacy_url: "https://game.example/p", sign_in: { email: true } }, { mail: "no_yes" })).toEqual(["A copy that can send codes for this studio"]);
});

describe("the part", () => {
  it("offers both when all is ready, with the numbers of the server", () => {
    const text = html({});
    for (const part of ["Code by email", "Sign-in page", "2,400", "160", "3,000", "$0.35", "Set it up"]) expect(text, part).toContain(part);
    for (const part of ["recommend", "Try it", "Own words in the email"]) expect(text, part).not.toContain(part);
    expect(off(text)).toEqual([false, false]);
  });
  it("says why email cannot be turned on", () => {
    answer = { ...answer, mail: "no_sender" };
    expect(html({})).toContain("no address that sends codes");
    answer = { ...answer, mail: "no_yes" };
    expect(html({})).toContain("hasn&#x27;t allowed your studio");
    answer = { ...answer, mail: "ready" };
    expect(html({ privacy_url: null })).toContain("Add your privacy notice first");
    expect(off(html({ privacy_url: null }))).toEqual([true, false]); // The switch of the page opens what is missing.
  });
  it("shows where the page is, a try for each way, and what stops one", () => {
    const text = html({ sign_in: { contact: "help@game.example", page } });
    for (const part of [answer.addresses.page!, answer.addresses.delete!, "Code by email is off", ": Google, in a new tab", ": a code from the game", "Return address for Google", answer.addresses.back, "Save the page"]) expect(text, part).toContain(part);
    expect(text).not.toContain(": Email, in a new tab");
    answer = { ...answer, addresses: { ...answer.addresses, page: null, delete: null } };
    expect(html({ sign_in: { page } })).toContain("Make a public key");
  });
  it("keeps both off in an app made for children, and promises no email in a test app", () => {
    app = { ...app, for_children: true };
    const text = html({});
    expect(text).toContain("made for children");
    expect(off(text)).toEqual([true, true]);
    expect(text).not.toContain("Set it up");
    app = { ...app, for_children: undefined, test_of: { id: "a0", name: "Nest" } };
    answer = { ...answer, mail: "no_sender" };
    const test = html({});
    expect(test).toContain("no email is sent");
    for (const part of ["2,400", "no address that sends codes"]) expect(test).not.toContain(part);
  });
});
