import { expect, it } from "vitest";

/* The first file of the app is what everybody waits for. A page of a studio or of an app comes when somebody opens it. */

const FILES = import.meta.glob<string>("../src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const at = (name: string) => [`../src/${name}.tsx`, `../src/${name}.ts`].find((path) => path in FILES);
/** What a file brings with it. An import of types only brings nothing. */
const brings = (path: string) => [...FILES[path]!.matchAll(/^import (?!type )[^;]*?"\.\/([\w-]+)";/gm)].flatMap(([, name]) => at(name!) ?? []);

it("holds none of the pages that main.tsx brings later", () => {
  const first = new Set([at("main")!]);
  for (const path of first) for (const next of brings(path)) first.add(next);
  const later = [...FILES[at("main")!]!.matchAll(/import\("\.\/([\w-]+)"\)/g)].map(([, name]) => at(name!)!);
  expect(new Set(later).size).toBeGreaterThan(20);
  expect(later.filter((path) => first.has(path))).toEqual([]);
});

it("holds every style, in one order", () => {
  const main = FILES[at("main")!]!;
  const used = Object.entries(FILES).filter(([path]) => !path.includes("/ops") && !path.includes("/kit")).flatMap(([, text]) => [...text.matchAll(/^import "\.\/([\w-]+\.css)";/gm)].map(([, name]) => name!));
  expect([...new Set(used)].filter((name) => !main.includes(`import "./${name}";`))).toEqual([]);
});
