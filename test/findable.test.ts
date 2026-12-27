import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PAGES, build, fileOf } from "../scripts/site";
import { type Entry, MEANS, MOST, find, nearest, wordsOf } from "../site/find";
import { Data } from "../site/layout";
import { markdown } from "../site/machine";
import { groups } from "../site/reference";
import { curlOf } from "../site/pages";
import { FREEZES, PLAYED, dateOf, inWords, runOf } from "../site/streak";
import { standingOf } from "../worker/app-object/streak";
import { GUIDE, guide } from "../worker/guide";
import { ALL_CALLS, EXAMPLE_NOW, EXAMPLE_SETUP, SITE } from "../worker/reference";
import { streak } from "../worker/schemas";
import { REPO } from "../worker/website";

const files = build(undefined, true);
// Read with a pattern that names one file each, as the other tests do: a test cannot open a file of the repo.
const read = (all: Record<string, unknown>) => Object.values(all)[0] as string;
const redirects = read(import.meta.glob("../public/_redirect[s]", { query: "?raw", import: "default", eager: true }));
const main = read(import.meta.glob("../src/main.ts[x]", { query: "?raw", import: "default", eager: true }));
const wrangler = read(import.meta.glob("../wrangler.json[c]", { query: "?raw", import: "default", eager: true }));
const vite = read(import.meta.glob("../vite.config.t[s]", { query: "?raw", import: "default", eager: true }));

const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" })[name]!);
/** What only a person needs, and the Markdown copy leaves out: the buttons under the first sentence, and the streak to try. */
const EXTRA = /<div class="tools">.*?<\/div>|<section class="part try".*?<\/section>/gs;
const article = (path: string) => files[fileOf(path)]!.split("<article>")[1]!.split("</article>")[0]!.replace(EXTRA, "");
const data = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(([, json]) => JSON.parse(json!));

/** The fenced blocks of a Markdown text, without the indent of the list that they are in, and the text around them. */
function fences(text: string) {
  const blocks: { language: string; code: string }[] = [];
  const around = text.replace(/^( *)(`{3,})(\w*)\n([\s\S]*?)\n\1\2$/gm, (_, indent: string, _fence: string, language: string, code: string) => {
    blocks.push({ language, code: code.split("\n").map((line) => line.slice(indent.length)).join("\n") });
    return "";
  });
  return { blocks, around };
}

describe("the Markdown copies", () => {
  const guideLanguages = new Map(Object.keys(GUIDE).flatMap((topic) => [...guide(topic as keyof typeof GUIDE, SITE).matchAll(/```(\w+)\n([\s\S]*?)```/g)].map(([, language, code]) => [code!.trimEnd(), language!] as const)));

  it("say what each page says, word for word and in the same order", () => {
    const words = (text: string) => text.match(/\w+/g);
    for (const { path } of PAGES) {
      const copy = files[`${path.slice(1)}.md`]!;
      const plain = copy
        .replace(/^ *`{3,}\w*$/gm, "")
        .replace(/\]\(https:\/\/[^)\s]*\)/g, " ")
        .replace(/^ *(\d+\.|-) /gm, "");
      expect(words(plain), path).toEqual(words(decode(article(path).replace(/<img [^>]*alt="([^"]*)"[^>]*>/g, "$1").replace(/<[^>]+>/g, " "))));
    }
  });

  it("keep every heading and code block, with no tag left and every link absolute", () => {
    for (const { path } of PAGES) {
      const html = article(path);
      const { blocks, around } = fences(files[`${path.slice(1)}.md`]!);
      const headings = [...html.matchAll(/<h([1-4])[^>]*>(.*?)<\/h\1>/g)].map(([, level, inner]) => `${"#".repeat(Number(level))} ${decode(inner!.replace(/<[^>]+>/g, ""))}`);
      expect([...around.matchAll(/^ *(?:(?:\d+\.|-) )?(#{1,4} .*)$/gm)].map(([, line]) => line!.replaceAll("`", "")), path).toEqual(headings);
      expect(blocks.map(({ code }) => code), path).toEqual([...html.matchAll(/<pre[^>]*><code>([\s\S]*?)<\/code><\/pre>/g)].map(([, code]) => decode(code!.replace(/<\/?span[^>]*>/g, ""))));
      for (const { language, code } of blocks) {
        expect(language, code).not.toBe("");
        if (guideLanguages.has(code)) expect(language, code).toBe(guideLanguages.get(code));
        if (language === "json") expect(() => JSON.parse(code), code).not.toThrow();
      }
      const text = around.replace(/`[^`\n]*`/g, "");
      expect(text, path).not.toMatch(/<[a-z!/]|&(amp|lt|gt|quot|#x27);/i);
      for (const [, to] of text.matchAll(/\]\(([^)]*)\)/g)) expect(to, path).toMatch(/^https:\/\//);
    }
  });

  it("leave out the tools of every page and the streak to try, and nothing else", () => {
    for (const { path } of PAGES) {
      const extra = files[fileOf(path)]!.match(EXTRA)!;
      expect(extra.map((html) => html.slice(0, 20)), path).toEqual(['<div class="tools"><', ...(path === "/docs/streaks" ? ['<section class="part'] : [])]);
      expect(extra[0], path).toContain(`<a href="${path}.md">`);
    }
  });

  it("stop at an element that they do not know", () => {
    expect(() => markdown("<p><video></video></p>", "/docs")).toThrow("<video>");
  });

  it("are what llms.txt, each page and the guide point to", () => {
    for (const { path } of PAGES) {
      expect(files["llms.txt"]).toContain(`(${SITE}${path}.md)`);
      expect(files[fileOf(path)]).toContain(`<link rel="alternate" type="text/markdown" href="${path}.md"/>`);
    }
    for (const topic of Object.keys(GUIDE) as (keyof typeof GUIDE)[]) expect(guide(topic, SITE), topic).toContain(`such as ${SITE}/docs.md. The list is in ${SITE}/llms.txt.`);
  });
});

it("gives each group of calls a Markdown file, and llms.txt every call under its file", () => {
  const whole = files["docs/reference.md"]!;
  for (const { path, title, calls } of groups) {
    const file = files[`${path.slice(1)}.md`]!;
    const own = file.slice(file.indexOf(`\n## ${title}\n`)).trimEnd();
    expect(own.match(/^### /gm), title).toHaveLength(calls.length);
    expect(whole, title).toContain(own); // The same words as in the whole reference.
    const listed = files["llms.txt"]!.split(`- [${title}](${SITE}${path}.md)\n`)[1]!.split("\n- ")[0]!;
    for (const call of calls) expect(listed).toContain(`  - \`${call.method} ${call.path}\`: `);
  }
  expect(groups.flatMap(({ calls }) => calls)).toEqual(ALL_CALLS);
});

it("points each link to a call at its heading in the Markdown file of its group", () => {
  const copies = Object.entries(files).filter(([path]) => path.endsWith(".md"));
  const links = copies.flatMap(([, text]) => [...text.matchAll(/\]\(([^)]*\/docs\/reference[^)]*#[^)]*)\)/g)].map(([, to]) => to!));
  expect(links.length).toBeGreaterThan(100);
  for (const to of new Set(links)) {
    const [file, id] = to.replace(`${SITE}/`, "").split("#") as [string, string];
    const headings = [...(files[file] ?? "").matchAll(/^### (.*)$/gm)].map(([, title]) => title!.toLowerCase().replace(/[^\w -]/g, "").replaceAll(" ", "-"));
    expect(headings.filter((one) => one === id), to).toHaveLength(1);
  }
});

describe("the facts for search engines", () => {
  it("name the site, its logo and its code on the home page, and nothing else", () => {
    const schema = { "@context": "https://schema.org", name: "ScoreRoost", url: `${SITE}/` };
    expect(data(files[fileOf("/")]!)).toEqual([{ ...schema, "@type": "WebSite" }, { ...schema, "@type": "Organization", logo: `${SITE}/logo.png`, sameAs: [REPO] }]);
  });

  it("give each docs page its way from the home page", () => {
    for (const { path, nav } of PAGES) {
      const [list, ...more] = data(files[fileOf(path)]!);
      expect(more).toEqual([]);
      expect(list["@type"]).toBe("BreadcrumbList");
      expect(list.itemListElement.map((part: any) => [part.position, part.item])).toEqual((path === "/docs" ? ["/", "/docs"] : ["/", "/docs", path]).map((to, i) => [i + 1, `${SITE}${to}`]));
      expect(list.itemListElement.at(-1).name).toBe(path === "/docs" ? "Docs" : nav);
    }
  });

  it("come without the pictures of our logo in a copy, whose pages can hide our name", () => {
    expect(files[fileOf("/docs")]).toContain('href="/mark.svg"');
    expect(files[fileOf("/docs")]).not.toMatch(/favicon\.ico|apple-touch-icon/);
  });

  it("cannot be closed by a text inside them", () => {
    const html = renderToStaticMarkup(createElement(Data, { of: { name: "</script><b>" } }));
    expect(html.match(/</g)).toHaveLength(2);
    expect(data(html)[0].name).toBe("</script><b>");
  });
});

describe("the menu, the parts and the search", () => {
  const index = JSON.parse(files["docs/search.json"]!) as Entry[];
  const titles = (text: string) => find(index, wordsOf(text)).map(([, , title]) => title);

  it("name every part of a page in the rail, and give each heading an address", () => {
    for (const { path } of PAGES) {
      const html = files[fileOf(path)]!;
      const parts = [...html.split("<article>")[1]!.split("</article>")[0]!.matchAll(/<h2 id="([^"]+)">(?:<svg.*?<\/svg>)?<a href="#\1">/g)].map(([, id]) => id);
      expect(parts, path).toHaveLength(html.split("<article>")[1]!.split("</article>")[0]!.match(/<h2/g)?.length ?? 0);
      const rail = /<ol class="parts".*?<\/ol>/.exec(html)?.[0] ?? "";
      expect([...rail.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id), path).toEqual(parts);
    }
  });

  it("lead from each page to the one before and the one after", () => {
    PAGES.forEach(({ path }, i) => {
      const html = files[fileOf(path)]!;
      expect([/<a href="([^"]+)" rel="prev"/.exec(html)?.[1], /<a class="next" href="([^"]+)"/.exec(html)?.[1]], path).toEqual([PAGES[i - 1]?.path, PAGES[i + 1]?.path]);
    });
  });

  it("find pages, calls and errors, and the code inside a pasted answer", () => {
    expect(titles("streaks")[0]).toBe("Streaks");
    expect(titles("Send an event")[0]).toBe("Send an event");
    expect(titles("warn_before")).toContain("Set up a streak");
    expect(titles('{ "error": "too_old", "message": "The score is older than 7 days." }')[0]).toBe("too_old");
    expect(titles("{\"result\":\"refused\",\"reason\":\"closed\"}")[0]).toBe("closed");
    expect(titles("zzzz")).toEqual([]);
    for (const word of ["achievement", "achievements", "badges", "quests", "goals"]) expect(find(index, wordsOf(word)).some(([, , , to]) => to.startsWith("/docs/goals")), word).toBe(true);
    expect(titles("gift").slice(0, 2)).not.toContainEqual(expect.stringMatching(/^gift_/)); // The page before the codes of errors.
    expect(titles("gift_code_had")[0]).toBe("gift_code_had");
    expect(find(index, wordsOf("a")).length).toBeLessThanOrEqual(MOST);
    for (const text of ["(", "\\", "[a", "*.?", ""]) expect(() => find(index, wordsOf(text))).not.toThrow();
  });

  it("know every call, and only the errors that the docs show", () => {
    expect(index.filter(([kind]) => kind === "Call").map(([, , , to]) => to)).toEqual(ALL_CALLS.map(({ id }) => `/docs/reference#${id}`));
    const errors = index.filter(([kind]) => kind === "Error").map(([, , code]) => code);
    expect(errors.sort()).toEqual([...files["docs/errors.html"]!.matchAll(/<div id="(\w+)"><dt>/g)].map(([, code]) => code).sort());
    expect(errors).toContain("unknown_board");
    expect(errors).not.toContain("forbidden");
  });
});

describe("the samples for a terminal", () => {
  const curls = PAGES.flatMap(({ path }) => [...files[`${path.slice(1)}.md`]!.matchAll(/Your server, with curl:\n\n *```sh\n([\s\S]*?)\n *```/g)].map(([, code]) => ({ path, code: code! })));

  it("are calls that exist, with a body that the call takes", () => {
    expect(curls.length).toBeGreaterThan(15);
    for (const { path, code } of curls) {
      const method = /-X (\w+)/.exec(code)?.[1] ?? (code.includes(" -d '") ? "POST" : "GET");
      const address = new URL(/"(https:[^"]+)"/.exec(code)![1]!).pathname;
      const call = ALL_CALLS.find((call) => call.method === method && new RegExp(`^${call.path.replace(/:\w+/g, "[^/]+")}$`).test(address));
      expect(call, `${path}: ${method} ${address}`).toBeDefined();
      const now = new Date().toISOString();
      // As the shell reads it: the time and the day of now stand between two quotes.
      const body = /-d '([\s\S]*)'$/.exec(code)?.[1]?.replaceAll(`'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'`, `${now.slice(0, 19)}Z`).replaceAll(`'"$(date -u +%Y-%m-%d)"'`, now.slice(0, 10));
      if (call!.body) expect(call!.body.safeParse(JSON.parse(body!)).error, `${path}: ${code}`).toBeUndefined();
      expect(code).toContain('-H "Authorization: Bearer $SCOREROOST_KEY"');
    }
  });

  it("stay out where one call is not the whole sample", () => {
    expect(curlOf('await fetch("https://a.example/v1/x");')).toBeNull();
    expect(curlOf(`await fetch("${SITE}/v1/x", { body: JSON.stringify(unknown) });`)).toBeNull();
    expect(curlOf(`await fetch("${SITE}/v1/x"); await fetch("${SITE}/v1/y");`)).toBeNull();
    expect(curlOf(`await fetch("${SITE}/v1/boards");`)).toBe(`curl "${SITE}/v1/boards"`);
  });

  it("delete a player and send a result with the time of now, not the date of an example", () => {
    for (const page of ["players", "reference"]) expect(files[`docs/${page}.md`], page).toContain('?occurred_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"');
    // One that stands still is refused after a week.
    const all = Object.entries(files).filter(([name]) => name.startsWith("docs/") && name.endsWith(".md")).flatMap(([, text]) => [...text.matchAll(/^ *curl [\s\S]*?\n *```$/gm)].map(([code]) => code));
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((code) => code.includes(`"occurred_at": "${EXAMPLE_NOW.slice(0, 10)}`))).toEqual([]);
    expect(all.filter((code) => code.includes(`"occurred_at": "'"$(date`)).length).toBeGreaterThan(5);
  });
});

describe("the streak to try", () => {
  it("counts as the engine does, for every pattern of two weeks", () => {
    const rule = { ...streak.parse(EXAMPLE_SETUP.streaks[0]), id: 1 };
    expect(rule.freezes).toEqual(FREEZES);
    const now = Date.parse(`${dateOf(PLAYED.length - 1)}T12:00:00Z`);
    for (let pattern = 0; pattern < 2 ** PLAYED.length; pattern++) {
      const played = PLAYED.map((_, i) => !!(pattern & (1 << i)));
      const { last, run, best, freezes, state } = runOf(played);
      const days = played.flatMap((yes, i) => (yes ? [dateOf(i)] : []));
      const engine = standingOf(rule, { base: null, days }, now, 0);
      // `expect` for each of 16,384 patterns is slow.
      if (JSON.stringify({ run, best, freezes, last: last < 0 ? null : dateOf(last), state }) !== JSON.stringify(engine)) expect({ played: days, run, best, freezes, last, state }).toEqual(engine);
    }
    expect(now).toBe(Date.parse(`${EXAMPLE_NOW.slice(0, 10)}T12:00:00Z`));
  });

  it("says for each day what it did", () => {
    expect(runOf(PLAYED).days.map(({ is }) => is).join(" ")).toBe("played played played played played freeze played earned played played played played freeze played");
    expect(runOf([true, false, false, false]).days.map(({ is }) => is)).toEqual(["played", "freeze", "ended", "today"]);
    expect(files["docs/streaks.html"]).toContain(inWords(runOf(PLAYED)));
  });
});

describe("the pages that come near a wrong address", () => {
  const paths = ["/", ...PAGES.map(({ path }) => path), "/signin"];

  it("are found by a slip of the hand, by another word and by a part", () => {
    expect(nearest("/docs/streks", paths)[0]).toBe("/docs/streaks");
    expect(nearest("/docs/leaderboards", paths)[0]).toBe("/docs/boards");
    expect(nearest("/docs/webhook-events", paths)[0]).toBe("/docs/webhooks");
    expect(nearest("/docs/Goals.html", paths)[0]).toBe("/docs/goals");
    expect(nearest("/zzzzzzzzzz", paths)).toEqual([]);
    for (const address of ["/", "", "//", "/constructor", "/__proto__", `/${"a".repeat(5000)}`]) expect(() => nearest(address, paths)).not.toThrow();
  });

  it("exist for each word that people try", () => {
    for (const word of Object.values(MEANS)) expect(paths.some((path) => path.endsWith(`/${word}`)), word).toBe(true);
  });
});

describe("an address that has nothing", () => {
  const rules = redirects
    .split("\n")
    .filter((line) => line.endsWith(" / 200"))
    .map((line) => new RegExp(`^${line.split(" ")[0]!.replace("*", ".*")}$`));
  const isApp = (address: string) => rules.some((rule) => rule.test(address));

  it("gets a page that no search engine lists, with a way home and to the docs", () => {
    const html = files["404.html"]!;
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).not.toMatch(/rel="canonical"|rel="alternate"|<script(?! type="module" src="\/missing\.js" blocking="render"><\/script>)/);
    expect(html.split("<article>")[1]).toMatch(/href="\/"[\s\S]*href="\/docs"/);
  });

  it("is not a page of the app: public/_redirects names every page of src/main.tsx", () => {
    const pages = [...main.matchAll(/<Route path="(\/[^"]+)"/g)].map(([, path]) => path!.replace("/*", "")).filter((path) => path !== "/kit"); // Only vite dev has /kit.
    expect(pages).toEqual(expect.arrayContaining(["/signin", "/connect", "/invite", "/app", "/ops"]));
    for (const page of pages) expect(isApp(page), page).toBe(true);
    for (const address of ["/app/x", "/app/x/boards/+new", "/ops/apps/x"]) expect(isApp(address), address).toBe(true);
    for (const address of ["/", "/nothing", "/docs", "/docs/nothing", "/appx", "/signin/x"]) expect(isApp(address), address).toBe(false);
  });

  // `vite dev` does not read public/_redirects. Without a rewrite of its own, every page of the app is a 404 there.
  it("answers 404, and vite dev still serves the app's pages", () => {
    expect(wrangler).toContain('"not_found_handling": "404-page"');
    expect(vite).toContain("_redirects");
  });
});
