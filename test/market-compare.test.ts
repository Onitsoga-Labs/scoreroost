import { expect, it } from "vitest";
import { build, fileOf } from "../scripts/site";
import { CHECKED } from "../site/market/compare";

/* The pages that compare ScoreRoost with other products. What they say about another product links to that product, and no price stands on them. */

const PAGES = { playfab: /(?:developer\.microsoft\.com|docs\.xbox\.com)/, lootlocker: /lootlocker\.com/, trophy: /trophy\.so/ };
const files = build(undefined, true);

it("links each fact about another product to that product's own page, with the day it was read", () => {
  for (const [name, domain] of Object.entries(PAGES)) {
    const main = files[fileOf(`/${name}-alternative`)]!.split("<main")[1]!.split("</main>")[0]!;
    expect(main, name).toContain(CHECKED);
    const better = [...main.split('id="theirs"')[1]!.split("</section>")[0]!.matchAll(/<dd>(.*?)<\/dd>/g)].map(([, html]) => html!);
    const theirs = [...main.split('id="side"')[1]!.split("</section>")[0]!.matchAll(/<th scope="row">.*?<\/th><td>(.*?)<\/td>/g)].map(([, html]) => html!);
    expect(better.length, name).toBeGreaterThan(4);
    expect(theirs.length, name).toBeGreaterThan(4);
    for (const fact of [...better, ...theirs]) expect(fact, name).toMatch(new RegExp(`<a class="from" href="https://[^"/]*${domain.source}/`));
  }
});

it("names no price, and none of the words that these pages must not say", () => {
  for (const name of Object.keys(PAGES)) {
    const words = files[fileOf(`/${name}-alternative`)]!.split("<main")[1]!.split("</main>")[0]!.replace(/<[^>]+>/g, " ");
    // The two amounts are what a studio earned, ours and LootLocker's.
    expect(words.replaceAll("$100,000", ""), name).not.toMatch(/[$€£]|\bper month\b|\ba month\b|\/mo\b|\bSteam\b|codes? by email|faster than|cheaper|\bonly we\b/i);
  }
});

it("has each sentence about what ScoreRoost lacks on one line of its own", () => {
  const source = Object.values(import.meta.glob<string>("../site/market/compare.ts[x]", { query: "?raw", import: "default", eager: true }))[0]!;
  const lines = source.split("\n").filter((line) => line.includes("ScoreRoost has no "));
  expect(lines.length).toBeGreaterThan(10);
  for (const line of lines) expect(line).toMatch(/^ {2}\[\[[^\]]+\], "ScoreRoost has no [^"]+\."\],$/);
  const shown = Object.keys(PAGES).map((name) => files[fileOf(`/${name}-alternative`)]!).join("");
  for (const line of lines) expect(shown).toContain(/"(ScoreRoost has no [^"]+)"/.exec(line)![1]!);
});
