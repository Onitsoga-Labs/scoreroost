import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";

/* The part "Invites, groups and cards" of the settings as React draws it: off, on, and for games made for children. */

let app: any;
let answers: Record<string, object>;
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: (path: string | null) => ({ reload: async () => {}, ...(path && answers[path] ? { data: answers[path] } : {}) }) }));
vi.mock("../src/app", () => ({ Words: ({ children }: { children: string }) => children, useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }) }));
vi.mock("../src/shell", () => ({ useMe: () => ({}), useStudio: () => ({}), useApps: () => ({}) }));
const social = (await Object.values(import.meta.glob<Record<string, unknown>>("../src/social.tsx"))[0]!());

const OFF = { friends: "codes", invites: null, invite_links: null, groups: [], groups_ending: false, player_cards: null, recent_players: null, privacy_url: null, streaks: [], currencies: [], goals: [], counters: [], rules: [], leagues: [], segments: [] };
const ON = {
  ...OFF,
  invites: { minutes: 10 },
  recent_players: { players: 20, days: 7 },
  invite_links: { days: 14, open: "mygame://join/{code}", referral: { on: "level_done", counts_as: "friend_joined", most: 10 } },
  groups: [{ key: "city", title: "City", from: "player", values: ["lisbon"], least: 10, open: false, off: false }],
  player_cards: { level: null, goals: ["gone"], numbers: ["streak.daily"] },
  streaks: [{ key: "daily", title: "Daily", on: "win", off: false }],
};
const draw = (setup: object) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(social.SocialPart as never, { setup, reload: async () => {} }))).replaceAll("&#x27;", "'");
const switches = (html: string) => [...html.matchAll(/<input[^>]*role="switch"[^>]*>/g)].map(([one]) => [one.includes("checked"), one.includes("disabled")]);
beforeEach(() => {
  app = { id: "a1", name: "Nest", logo: null, status: "live", for_children: false, workspace: { id: "w", name: "Owl" }, may: { manage: true, clear: true }, boards: [] };
  answers = { "/api/apps/a1/social": { open_links: 3 }, "/api/apps/a1/profile": { profile: null } };
});

it("is off with one switch each, a sentence and what players need", () => {
  const html = draw(OFF);
  expect(switches(html)).toEqual([[false, false], [false, false], [false, false], [false, false]]);
  expect(html.match(/Read more<span class="sr"> about: /g)).toHaveLength(5); // What players need, beside each switch and the card.
  expect(html).not.toContain("<form");
  for (const id of ["invites", "recent", "invite-links", "groups", "cards"]) expect(html).toContain(`id="${id}"`);
});

it("shows each form once it is on, and what a card can't show any more", () => {
  const html = draw(ON);
  expect(switches(html).map(([on]) => on)).toEqual([true, true, true, true]);
  expect(html.match(/<form/g)).toHaveLength(4);
  expect(html).toMatch(/Nothing counts this action yet/);
  expect(html).toMatch(/gone.*not on cards now/);
  expect(html).toMatch(/Daily/);
  expect(html).not.toMatch(/undefined|\[object|NaN/);
});

it("says first that two of them need friends, only while friends are off", () => {
  expect(draw(OFF)).not.toContain("Invites and recent players need friends");
  expect(draw({ ...OFF, friends: null })).toContain("Invites and recent players need friends");
  app.for_children = true;
  expect(draw({ ...OFF, friends: null })).not.toContain("Invites and recent players need friends");
});

it("stays closed for a game made for children, but for the card without numbers", () => {
  app.for_children = true;
  expect(switches(draw(OFF))).toEqual([[false, true], [false, true], [false, true], [false, false]]);
});
