import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { FEATURES, lineOf } from "../worker/consent";
import { APP_VIEWS, STUDIO_VIEWS, type View } from "../src/views";

/* The view "All features": a new switch needs its line there, and every link has to lead somewhere. */

let app: object;
vi.mock("../src/app", () => ({ useApp: () => ({ app, at: "/api/apps/a1", reload: async () => {} }), Words: () => null }));
// By a glob, as in test/kit.test.ts: the types of a browser are not here.
type Lines = { to: string; name: string }[];
const { Features, GROUPS, placeOf, addressOf } = (await Object.values(import.meta.glob<object>("../src/features.tsx"))[0]!()) as { Features: unknown; GROUPS: [string, Lines][]; placeOf: (of: string) => string | undefined; addressOf: (to: string, app: object) => string };
const sources = Object.values(import.meta.glob<string>("../src/*.tsx", { query: "?raw", import: "default", eager: true })).join("\n");
const all = GROUPS.flatMap(([, lines]) => lines);

it("has a line for every feature that a setup can turn on", () => {
  expect(FEATURES.filter((name) => lineOf(name).on && !placeOf(name))).toEqual([]);
});

it("links only views and anchors that exist", () => {
  const goes = new Set([...sources.matchAll(/useWayTo\(([^)]*)\)/g)].flatMap(([, ids]) => [...ids!.matchAll(/"([^"]+)"/g)].map(([, id]) => id)));
  const viewed = (views: View[], at: string) => views.some((view) => view.at === at);
  const tos = [...all.map(({ to }) => to), ...FEATURES.flatMap((name) => placeOf(name) ?? [])];
  for (const to of tos) {
    const [path, anchor] = to.split("#") as [string, string?];
    const [first, second, ...rest] = path.startsWith("studio/") ? path.slice("studio/".length).split("/") : path.split("/");
    const views = (path.startsWith("studio/") ? STUDIO_VIEWS : APP_VIEWS)[first as "settings"] as View[] | undefined;
    // A page with views names one of them. Every other page has a route of its own.
    if (views) expect(viewed(views, second ?? ""), to).toBe(true);
    else expect(sources.includes(`path="${path}"`), to).toBe(true);
    expect(rest, to).toEqual([]);
    if (anchor) expect(goes.has(anchor), to).toBe(true);
  }
  expect(addressOf("studio/settings/sign-in", { id: "a1", workspace: { id: "w1" } })).toBe("/app/s/w1/settings/sign-in");
});

it("says what is on, what needs something first, and what an app for children can't have", () => {
  const setup = { friends: null, online: false, teams: { size: 4 }, saves: null, rooms: [], ladders: [], game_versions: null, checks: { names: false, feedback: false, calls: false }, crashes: true };
  const draw = (more: object = {}) => {
    app = { id: "a1", boards: [], workspace: { id: "w1" }, for_children: false, ...more };
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Features as never, { setup })));
  };
  const rowOf = (html: string, name: string) => html.split("<li>").find((row) => row.includes(`> ${name}</h3>`) || row.includes(`${name}</span></h3>`) || row.includes(`${name}</h3>`))!.split("</li>")[0]!;
  const page = draw();
  expect(rowOf(page, "Teams")).toContain(">on<");
  expect(rowOf(page, "Crash reports")).toContain(">on<");
  expect(rowOf(page, "Friends")).toContain(">off<");
  expect(rowOf(page, "Online status")).toContain("Needs friends first.");
  expect(rowOf(page, "Steam")).not.toMatch(/>o(n|ff)</);
  expect(page).not.toContain("made for children");
  const small = draw({ for_children: true });
  expect(rowOf(small, "Friends")).toContain("Not for an app made for children.");
  expect(rowOf(small, "Teams")).not.toContain("Not for an app made for children.");
});
