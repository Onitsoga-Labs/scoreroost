import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";

/* The view of the profile in the settings, with its answers already there. No browser here: this reads what it says and offers. */

let app: object;
let answer: object;
let me: object = {};
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: () => ({ data: answer, reload: async () => {} }) }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }) }));
vi.mock("../src/shell", () => ({ useMe: () => me }));
// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const { Profile } = (await Object.values(import.meta.glob<object>("../src/profile.tsx"))[0]!()) as { Profile: () => unknown };

const page = (more: object) => {
  app = { id: "a1", name: "Nest", status: "live", test_of: null, workspace: { name: "Night Owl" }, may: { manage: true, clear: true }, boards: [] };
  answer = { profile: null, open: true, listing: null, missing: ["headline", "url", "categories", "platforms"], proof: null, use: { events: 0, players: 0, need_events: 50, need_players: 10 }, sets: "", keys: [], ...more };
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Profile as never)));
};
const shot = (id: string, alt: string) => ({ id, shape: "wide", alt });
const profile = { type: "game", name: "Nest", headline: "A line.", description: null, categories: ["quiz"], platforms: [{ platform: "ios", url: null }], status: null, play_modes: [], price: null, languages: ["en"], for_children: false, url: "https://nest.example.test/", board: null, screenshots: [shot("one", "The start."), shot("two", "The end.")] };
const listing = { slug: "nest", state: "draft", reason: null, proved_at: 1, how: "dns", misses: 0, confirmed: false, shown: null, address: null };

it("starts with the name of the app, and takes screenshots after the first save", () => {
  const first = page({});
  for (const text of ['value="Nest"', "Save the profile first.", "Before you ask for a public page", "0 of 50 events"]) expect(first, text).toContain(text);
  for (const text of ["Choose screenshots", "Remove the public page", "I may use the pictures"]) expect(first, text).not.toContain(text);
});

it("shows each screenshot with its words, and a button for each direction that it can go", () => {
  const html = page({ profile });
  expect(html).toContain('src="/api/apps/a1/profile/screenshots/one" alt="The start." width="1280" height="720"');
  for (const text of ["2 of 8", "What screenshot 2 shows", "Store link for iOS", "Languages: English"]) expect(html, text).toContain(text);
  const off = (label: string) => /disabled=""/.test(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(html)![0]);
  expect(["Move screenshot 1 earlier", "Move screenshot 1 later", "Move screenshot 2 earlier", "Move screenshot 2 later"].map(off)).toEqual([true, false, false, true]);
});

it("asks for the right to the pictures once, and says what visitors see while a change waits", () => {
  const ready = { profile, missing: [], use: { events: 50, players: 10, need_events: 50, need_players: 10 } };
  expect(page({ ...ready, listing })).toContain("I may use the pictures");
  expect(page({ ...ready, listing: { ...listing, confirmed: true } })).not.toContain("I may use the pictures");
  const waits = page({ ...ready, listing: { ...listing, confirmed: true, state: "waiting", shown: { ...profile, name: "Old Nest" }, address: "/apps/nest" } });
  for (const text of ["waiting for the copy&#x27;s owner", "Old Nest", "See the public page"]) expect(waits, text).toContain(text);
  expect(waits).not.toContain("Ask for a public page");
});

it("keeps the form while the directory is closed", () => {
  const closed = page({ profile, open: false });
  expect([closed.includes("the public game list is off in this copy."), closed.includes("Save the profile"), closed.includes("Before you ask")]).toEqual([true, true, false]);
  expect(closed).not.toContain('href="/ops/directory"');
});

it("links the desk for the owner of the copy only, who can turn the list on and answer", () => {
  const waits = { profile, listing: { ...listing, state: "waiting" } };
  expect(page(waits)).not.toContain('href="/ops/directory"');
  me = { ops: true };
  for (const more of [{ profile, open: false }, waits]) expect(page(more)).toContain('href="/ops/directory"');
  me = {};
});
