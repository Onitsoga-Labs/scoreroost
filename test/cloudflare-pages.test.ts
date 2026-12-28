import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Door } from "../worker/contract";

/* What the pages say in a copy with Cloudflare's login. The answer is already there, and no browser runs here. */

let answer: Door;
const api = vi.fn(async (_path: string, _init: object) => ({}));
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), api: (path: string, init: object) => api(path, init), useData: () => ({ data: answer, reload: async () => {} }) }));
const { SignIn, signOut, Told, toTell } = Object.assign({}, ...(await Promise.all(Object.values(import.meta.glob<object>("../src/{door,shell,people}.tsx")).map((load) => load())))) as Record<string, any>;

const TEAM = "acme.cloudflareaccess.com";
const door = (more: Partial<Door> = {}): Door => ({ ready: false, signed_in: false, cloudflare: { team: TEAM }, ...more });
const page = (query = "", now = door()) => {
  answer = now;
  vi.stubGlobal("location", { search: query });
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/signin${query}`] }, createElement(SignIn))).replaceAll("&amp;", "&").replaceAll("&#x27;", "'");
};
const way = (html: string) => /<a class="button main" href="([^"]*)">Continue with Cloudflare/.exec(html)?.[1];
beforeEach(() => void vi.stubGlobal("sessionStorage", { getItem: () => null }));
afterEach(() => void vi.unstubAllGlobals());

it("has one way in, a code below it, and leads on to the page that was asked for", () => {
  expect(way(page())).toBe("/auth/cloudflare?next=%2Fapp");
  expect(page()).toContain("I have a code");
  expect(page()).not.toMatch(/type="email"|Send me a code/);
  expect(way(page("?again&next=/app/account"))).toBe("/auth/cloudflare?next=%2Fapp%2Faccount");
  expect(way(page("?next=//evil.test"))).toBe("/auth/cloudflare?next=%2Fapp");
  // The codes are as they were.
  const codes = page("", door({ ready: true, cloudflare: undefined }));
  expect(codes).toContain("Send me a code");
  expect(codes).not.toContain("Cloudflare");
  // Nobody can register, and the page says whom to ask.
  expect(codes).toContain("nothing to register");
  expect(codes).not.toMatch(/new account|invite|sign up/i);
});

it("asks for the setup password only in a copy that has one and sends no code", () => {
  const plain = { cloudflare: undefined };
  expect(page("", door({ ...plain, setup: "open" }))).toContain('type="password"');
  expect(page("", door({ ...plain, setup: "open" }))).not.toContain('type="email"');
  for (const more of [plain, { ...plain, ready: true, setup: "open" as const }, { setup: "open" as const }]) expect(page("", door(more))).not.toContain('type="password"');
  expect(way(page("", door({ setup: "open" })))).toBeTruthy();
  // A sender that does not work must not shut the owner out. Nobody else hears of the password once it was used.
  const mails = { ...plain, ready: true };
  expect([undefined, "used", "open"].map((setup) => page("", door({ ...mails, setup: setup as Door["setup"] })).includes("Use the setup password"))).toEqual([false, false, true]);
  for (const setup of ["used", "no_owner"] as const) {
    const html = page("", door({ ...plain, setup }));
    for (const text of ["Variables and Secrets", 'href="/docs/your-own-copy#button"']) expect(html, setup).toContain(text);
    expect(html, setup).not.toContain("<form");
  }
});

it("hands on the question of an agent as it came, without the word of a refusal", () => {
  const html = page("?client_id=c&scope=read+write&sig=a%2Bb%3D&error=not_guarded");
  expect(way(html)).toBe("/auth/cloudflare?client_id=c&scope=read+write&sig=a%2Bb%3D");
  expect(html).toContain("Sign in to let your agent in");
  expect(html).toContain("<code>bun run setup login</code>");
});

it("says what a missing code of Cloudflare means", () => {
  expect(page()).toContain("let your address in first");
  expect(page("", door({ ready: true, cloudflare: undefined }))).not.toContain("let your address in first");
});

it("offers the sign-out of Cloudflare after ours, and only then", () => {
  const link = `href="https://${TEAM}/cdn-cgi/access/logout"`;
  expect(page("?out")).toContain(link);
  expect(page()).not.toContain(link);
  expect(page("?out", door({ ready: true, cloudflare: undefined }))).not.toContain("signed out here");
});

it("says that the settings are wrong, and leaves only the code", () => {
  for (const query of ["?out", "?out&next=/app/account"]) {
    const html = page(query, door({ cloudflare: { team: null } }));
    expect(html).toContain("not set up right here");
    expect(way(html)).toBeUndefined();
    expect(html).toContain("Only a code works at the moment.");
    expect(html).toContain("I have a code");
    for (const text of ["Cloudflare asks who you are", "No code from Cloudflare"]) expect(html).not.toContain(text);
  }
  // A copy from the deploy button sends no code, so its spare way has its own name.
  for (const more of [{}, { cloudflare: { team: null } }]) {
    const html = page("", door({ setup: "open", ...more }));
    expect(html).toContain("Use the setup password");
    expect(html).not.toMatch(/I have a code|Only a code/);
  }
});

it("takes any word in the address for a refusal, also one that every object knows", () => {
  for (const now of [door(), door({ ready: true, cloudflare: undefined })])
    for (const word of ["constructor", "__proto__", "toString", "x"]) expect(page(`?error=${word}`, now), word).toContain("That sign-in took too long");
});

it("signs out here", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { origin: "https://play.example.com", assign });
  await signOut();
  expect(api.mock.calls.map(([path]) => path)).toEqual(["/auth/sign-out"]);
  expect(assign.mock.calls.flat()).toEqual(["/signin?out"]);
});

it("says after somebody was added what is left to do, and nothing when our mail told them", () => {
  vi.stubGlobal("location", { origin: "https://play.example.com" });
  const told = (more: { sent?: boolean; ready?: boolean; cloudflare?: boolean }) => renderToStaticMarkup(createElement(Told, { email: "bob@example.com", sent: false, ready: true, cloudflare: false, onDone: () => {}, ...more }));
  expect(told({ cloudflare: true, sent: true })).toContain("Please let bob@example.com sign in to our ScoreRoost.");
  const words = told({});
  for (const text of ["https://play.example.com/app", "sign in with bob@example.com"]) expect(words).toContain(text);
  expect(words).not.toMatch(/Cloudflare|bun run code/);
  expect(told({ ready: false })).toContain("bun run code bob@example.com");
  expect([{ sent: true }, { sent: false }].map((added) => toTell(added, door({ cloudflare: undefined })))).toEqual([false, true]);
  expect(toTell({ sent: true }, door())).toBe(true); // Cloudflare's list has to let them in too.
});
