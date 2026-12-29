import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import type { PlayerInfo } from "../worker/contract";
import { lineOf } from "../worker/consent";

/* What our pages say of sign-ins and of who is online. All ids are made up. */

let app: object = {};
let answers: Record<string, unknown> = {};
const asked: (string | null)[] = [];
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: (path: string | null) => (asked.push(path), { data: path === null ? undefined : answers[path], reload: async () => {} }) }));
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: ({ children }: { children: unknown }) => children, why: () => "", short: () => "" }));
vi.mock("../src/shell", () => ({ useMe: () => ({}), useStudio: () => ({}), useApps: () => ({}) }));
const load = async (files: Record<string, () => Promise<unknown>>) => (await Object.values(files)[0]!()) as Record<string, never>;
const { OnlineNow } = await load(import.meta.glob("../src/analytics.tsx"));
const { SignInsOf } = await load(import.meta.glob("../src/players.tsx"));
const { PlayerSettings } = await load(import.meta.glob("../src/player-settings.tsx"));
const draw = (page: never, props: object = {}) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page, props)));

it("shows the public number of who is online, and never a small one", () => {
  app = { id: "a1", may: { manage: true } };
  const said = (online: number | null) => {
    answers = { "/api/apps/a1/public-keys": { keys: [{ key: "sr_pk_old", revoked: 1 }, { key: "sr_pk_now", revoked: null }] }, "/v1/public/sr_pk_now/online": { online } };
    return draw(OnlineNow!);
  };
  expect(said(1237)).toContain("1,237");
  expect(said(null)).toContain("Fewer than 10 players");
  answers = { "/api/apps/a1/public-keys": { keys: [{ key: "sr_pk_old", revoked: 1 }] } };
  asked.length = 0;
  expect(draw(OnlineNow!)).toContain("Make a public key");
  expect(asked.filter((path) => path?.startsWith("/v1"))).toEqual([]); // A stopped key is never asked with.
});

it("lists the sign-ins of a player for every role, with no button to remove one", () => {
  app = { id: "a1", may: { manage: false, clear: false } };
  const added_at = "2026-12-01T10:00:00.000Z";
  const show = (more: Partial<PlayerInfo>) => draw(SignInsOf!, { player: { player: "pl_first", first_event_at: added_at, entries: [], ...more } });
  const [google, apple] = [{ id: "pl_first", provider: "google" as const, added_at }, { id: "pl_second", provider: "apple" as const, added_at }];
  const both = show({ signed_in: true, signed_in_with: "google", sign_ins: [google, apple] });
  for (const word of ["Google", "Apple", "2026-12-01", "pl_second", "#server-remove-sign-in"]) expect(both).toContain(word);
  expect(both).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*(Remove|Join)/);
  // The first one was taken away: the list says it all.
  expect(show({ signed_in: true, signed_in_with: "google", sign_ins: [apple] })).not.toContain("Google");
  // The last way in cannot go, unless the player has an id of the developer.
  expect(show({ signed_in: true, signed_in_with: "steam" })).toMatch(/Steam.*2026-12-01/);
  expect(show({ signed_in: true, signed_in_with: "steam" })).not.toContain("#server-remove-sign-in");
  expect(show({ player: "u_1", sign_ins: [apple] })).toContain("#server-remove-sign-in");
  expect(show({})).toBe("");
});

it("opens the switch for online status only with friends, and never in an app for children", () => {
  const names = { friends_ending: false, names: null, checks: { names: false }, feedback: false, feedback_days: 180, saves: null, teams: null, show_platforms: false, unique_visitors: false, privacy_url: null };
  const part = (friends: "codes" | null, online: boolean, for_children = false) => {
    app = { id: "a1", name: "Nest", status: "live", for_children, may: {} };
    return draw(PlayerSettings!, { setup: { ...names, friends, online }, reload: async () => {} }).match(/<section class="turn" id="online">.*?<\/section>/s)![0];
  };
  const input = (html: string) => html.match(/<input[^>]*>/)![0];
  expect(input(part("codes", false))).not.toContain("disabled");
  expect(part("codes", false)).toContain(lineOf("online").why.slice(0, 40));
  expect(input(part(null, false))).toContain("disabled");
  expect(part(null, false)).toContain("Turn on friends first");
  expect(input(part("codes", false, true))).toContain("disabled");
  expect(part("codes", true)).toContain("/app/a1/analytics/online");
});
