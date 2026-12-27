import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { type Place, iconAt } from "../src/find";
import { SIGN, type Thing, signOfGoal } from "../src/signs";

// Read this way, because the types of the Worker do not know the browser.
const { Empty, Here, Page } = Object.values(import.meta.glob("../src/ui.tsx", { eager: true }))[0] as Record<string, any>;
const names = (files: Record<string, unknown>) => Object.keys(files).map((path) => path.split("/").at(-1)!.slice(0, -4));
const app = names(import.meta.glob("../src/icons/*.svg", { query: "?raw" }));
const desk = names(import.meta.glob("../src/ops/icons/*.svg", { query: "?raw" }));
const docs = names(import.meta.glob("../site/icons/*.svg", { query: "?raw" }));
const shades = names(import.meta.glob("../src/shades/*.svg", { query: "?raw" }));
const pages = import.meta.glob<string>(["../src/**/*.tsx"], { query: "?raw", import: "default", eager: true });

it("has a file for each sign, and none in two places", () => {
  const all = [...app, ...desk, ...docs];
  expect(Object.values(SIGN).filter((name) => !all.includes(name))).toEqual([]);
  expect(new Set(all).size).toBe(all.length);
});

it("shows only icons that exist, and the app none that only the desk or the docs bring", () => {
  for (const [path, text] of Object.entries(pages)) {
    const has = path.includes("/ops") ? [...app, ...desk] : app;
    const used = [...text.matchAll(/(?:\bicon=|<Icon name=)"([\w-]+)"/g), ...[...text.matchAll(/(?:\bsign=|\bof=|sign: |SIGN\.)"?(\w+)/g)].filter(([, thing]) => thing! in SIGN).map(([all, thing]) => [all, SIGN[thing as Thing]])].map(([, name]) => name!);
    expect({ path, missing: used.filter((name) => !has.includes(name)) }).toEqual({ path, missing: [] });
  }
});

it("draws each empty part with its shade", () => {
  const used = Object.values(pages).flatMap((text) => [...text.matchAll(/<Empty sign="(\w+)"/g)].map(([, thing]) => SIGN[thing as Thing]));
  expect(used.length).toBeGreaterThan(10);
  expect(used.filter((name) => !shades.includes(name))).toEqual([]);
  const html = renderToStaticMarkup(createElement(Empty, { title: "No board yet", sign: "board" }, "Make one."));
  expect(html).toContain('class="drawing"');
  expect(html).toContain('opacity="0.2"');
  expect(html).toContain('aria-hidden="true"');
  expect(html).not.toContain("undefined");
});

it("gives the heading of a page the icon of its line in the menu", () => {
  const place = (to: string, icon: string): Place => ({ id: to, label: to, icon, to }) as Place;
  const places = [place("/app/a", "squares-four"), place("/app/a/boards", "ranking"), place("/app/a/board", "x")];
  expect(iconAt(places, "/app/a/boards/daily")).toBe("ranking");
  expect(iconAt(places, "/app/a/new")).toBe("squares-four");
  expect(iconAt(places, "/app/b")).toBeUndefined();
  const page = (props: object) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Here, { value: "ranking" }, createElement(Page, { title: "Boards", children: null, ...props }))));
  expect(page({})).toMatch(/<h1><svg class="icon"[^>]*><path.*?<\/svg>Boards<\/h1>/);
  expect(page({ logo: null })).toContain("<h1>Boards</h1>");
});

it("tells an achievement, a quest and one for everybody apart", () => {
  expect(signOfGoal({ for: "player", resets: "never", starts: null, ends: null })).toBe("medal");
  expect(signOfGoal({ resets: "week" })).toBe("flag-banner");
  expect(signOfGoal({ ends: "2027-01-01" })).toBe("flag-banner");
  expect(signOfGoal({ for: "team", ends: "2027-01-01" })).toBe("users-three");
  expect(signOfGoal({ for: "everyone", ends: "2027-01-01" })).toBe("handshake");
});
