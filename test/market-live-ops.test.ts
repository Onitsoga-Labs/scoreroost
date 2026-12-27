import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { build, fileOf } from "../scripts/site";
import { CRASHES, NEXT, REPORT, RULES, START, STARTS, countsOf, crowdOf, resultOf } from "../site/market/trial";
import { appObject } from "../worker/app-object";
import { addCrash, listCrashes, markCrash } from "../worker/app-object/crash";
import { listExperiments } from "../worker/app-object/experiment";
import { saveEndpoint } from "../worker/app-object/outbox";
import { saveSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { runDue } from "../worker/app-object/timer";
import { lineOf } from "../worker/consent";
import { compareVersions, updateFor } from "../worker/game-version";
import { configPart, gameCrash, gameVersions, setup } from "../worker/schemas";
import { verdict } from "../worker/verdict";
import { room } from "./room";

/* /live-ops shows crashes, an A/B test and old versions. Here the engine gets the same ones, and each sample goes through its schema. */

const LOTS = room(1e9);
const NOW = Date.parse("2027-01-10T12:00:00Z");
const HOOK = Date.parse("2027-01-14T18:20:00Z");
const inside = (name: string, run: (store: Store) => void) =>
  runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => {
    const kept = store.offset;
    store.offset = NOW - Date.now(); // A save goes by the clock of the app.
    run(store);
    store.offset = kept;
  });
const save = (store: Store, sent: object, now = NOW) => saveSetup(store, setup.parse(sent), now) as any;
const count = (store: Store, report: object, now = NOW) => addCrash(store, gameCrash.parse(report), true, LOTS, now) as { made: boolean };

const page = build(undefined, true)[fileOf("/live-ops")]!;
const text = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
/** What stands under a caption. */
const sample = (what: string) => text(new RegExp(`<figcaption>${what}[^<]*</figcaption><pre[^>]*>([\\s\\S]*?)</pre>`).exec(page)![1]!);
const bodyOf = (what: string) => JSON.parse(sample(what).replace(/^[A-Z]+ .*\n/, ""));

it("groups the reports of the page as the engine does", () =>
  NEXT.reduce(
    (before, { what, report, same }, i) =>
      before.then(() =>
        inside(`live-ops-next-${i}`, (store) => {
          save(store, { crashes: true });
          expect(count(store, REPORT)).toEqual({ made: true });
          expect({ what, ...count(store, { ...REPORT, ...report }) }).toEqual({ what, made: !same });
        }),
      ),
    Promise.resolve(),
  ));

it("lets the message decide where a stack has no names or only one line", () =>
  inside("live-ops-message", (store) => {
    save(store, { crashes: true });
    for (const stack of ["at Enemy.Move () in Enemy.cs:41", "0x00401000\n0x00402000"]) {
      expect(count(store, { ...REPORT, stack })).toEqual({ made: true });
      expect(count(store, { ...REPORT, stack, message: "Something else" })).toEqual({ made: true });
    }
  }));

it("ends with the three crashes of the opening, and sends the webhook of the sample", () =>
  inside("live-ops-opening", (store) => {
    save(store, { crashes: true });
    expect(saveEndpoint(store, { url: "https://game.example/hook", events: ["crash.opened"], off: false })).toHaveProperty("id");
    for (const { name, frame, fixed_in, reports } of CRASHES) {
      const all = reports.flatMap(([version, times]) => Array.from({ length: times }, () => version)).sort(compareVersions);
      const send = (versions: string[]) => versions.forEach((version) => expect(count(store, { ...REPORT, name, stack: `${frame}\nat Level.Update ()`, version }, HOOK)).toHaveProperty("made"));
      // It is marked before the last version reports it. The fixed one gets more from older versions after that.
      const old = all.filter((version) => !fixed_in || compareVersions(version, fixed_in) < 0);
      send(old.slice(0, -1));
      if (fixed_in) {
        const line = listCrashes(store, "all", HOOK).crashes.find(({ title }) => title === `${name}: ${frame}`)!;
        expect(markCrash(store, line.crash, { state: "fixed", fixed_in }, LOTS, HOOK)).toMatchObject({ state: "fixed" });
      }
      send([...old.slice(-1), ...all.slice(old.length)]);
    }
    const { crashes } = listCrashes(store, "all", HOOK);
    expect(crashes).toHaveLength(CRASHES.length);
    for (const { name, frame, state, fixed_in, reports } of CRASHES)
      expect(crashes.find(({ title }) => title === `${name}: ${frame}`)).toMatchObject({ state: state === "fixed" ? "fixed" : "open", fixed_in: state === "fixed" ? fixed_in : null, again: state === "again" ? 1 : 0, count: reports.reduce((sum, [, n]) => sum + n, 0) });
    const back = store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body)).filter(({ data }) => data.again);
    const shown = bodyOf("The webhook crash.opened");
    expect(back).toEqual([{ ...shown, data: { ...shown.data, crash: expect.stringMatching(/^[0-9a-f]{16}$/) } }]);
    expect(shown.data.crash).toMatch(/^[0-9a-f]{16}$/);
  }));

it("gives the results that the page speaks of", () => {
  const at = (players: number, share: number) => verdict(countsOf({ players, share }));
  expect(at(400, 22)).toMatchObject({ verdict: "better", by: 7, from: 1.6, to: 12.4 });
  expect(at(400, 20)).toMatchObject({ verdict: "no_clear_difference" });
  expect(at(800, 20)).toMatchObject({ verdict: "better", from: 1.3, to: 8.7 });
  expect(at(200, 22)).toMatchObject({ verdict: "no_clear_difference" });
  expect(at(240, 22)).toMatchObject({ verdict: "better", from: 0.2, to: 14 });
  expect(at(80, 22)).toMatchObject({ verdict: "too_early" });
  expect(at(400, 10)).toMatchObject({ verdict: "no_clear_difference", kept: true });
  expect(text(page)).toContain(resultOf(START));
});

it("starts the test of the setup sample, and ends it with the first result of the demo", () =>
  inside("live-ops-test", (store) => {
    const sent = bodyOf("In the body of POST /v1/setup");
    expect(save(store, { config: [{ key: "enemy_speed", value: 5 }], ...sent })).toMatchObject({ saved: true, experiments: [{ result: "created" }] });
    countsOf(START).forEach(({ seen, did }, at) => store.all("INSERT INTO experiment_day (experiment, day, variant, seen, did) VALUES (1, '2027-01-12', ?, ?, ?)", at, seen, did));
    const during = listExperiments(store, Date.parse("2027-01-24T23:00:00Z")).experiments[0]!;
    expect(during).toMatchObject({ state: "running", verdict: "too_early", winner: null, variants: [{ seen: 400, did: 60 }, { seen: 400, did: 88 }] });
    const end = Date.parse("2027-01-25T00:00:00Z");
    store.change(end, () => runDue(store, end));
    expect(listExperiments(store, end).experiments[0]).toMatchObject({ state: "ended", winner: "b", applied: true, reads: resultOf(START) });
  }));

it("sends a report and asks for a version as the schemas take them", () => {
  expect(gameCrash.parse(bodyOf("Your game sends this"))).toEqual(REPORT);
  expect(gameCrash.safeParse({ ...REPORT, player: "u_1001" }).success).toBe(false);
  const asked = configPart.parse(Object.fromEntries(new URL(sample("Your game asks when it starts").replace(/^GET |\s/g, ""), "https://scores.example.com").searchParams));
  const response = bodyOf("Response");
  const rules = gameVersions.parse({ platforms: { ios: RULES }, offer: response.update.text });
  expect(rules.refuse).toBe(false);
  expect(updateFor(rules, { ...asked, platform: asked.platform!, version: asked.version! }, ["en"], response.update.store)).toEqual(response.update);
  for (const { version, state } of STARTS) expect({ version, state: updateFor(rules, { platform: "ios", version }, ["en"], null).state }).toEqual({ version, state });
});

it("names two features that an app made for children can't have", () => {
  expect([lineOf("crashes").children, lineOf("experiments").children, lineOf("game_versions").children]).toEqual(["crash reports", "A/B tests", undefined]);
});

it("fits every crowd into its lane, and draws the first one without the script", () => {
  for (const [w, h] of [[1152, 96], [335, 120], [280, 100]] as const)
    for (let players = 40; players <= 800; players += 40) {
      const { rows, high, at } = crowdOf(players, w, h);
      expect(high).toBeGreaterThanOrEqual(6);
      const [last] = at(players - 1);
      expect(last).toBeLessThanOrEqual(w);
      expect(-at(rows - 1)[1] + high).toBeLessThanOrEqual(h + 0.01);
    }
  // The tiles and the single eggs together are the players of the counts.
  for (const [i, { seen, did }] of countsOf(START).entries())
    for (const size of ["wide", "narrow"]) {
      const { rows, pitch } = crowdOf(seen, size === "wide" ? 1152 : 335, size === "wide" ? 96 : 120);
      const svg = [...page.matchAll(new RegExp(`<svg class="still ${size}"[\\s\\S]*?</svg>`, "g"))][i]![0];
      const eggs = (kind: string) => (Number(new RegExp(`width="([\\d.]+)" height="\\d+" fill="url\\(#${size}-${kind}s\\)`).exec(svg)![1]) / pitch) * rows + svg.split(`href="#${size}-${kind}"`).length - 1;
      expect([Math.round(eggs("done")), Math.round(eggs("other"))]).toEqual([did, seen - did]);
    }
});
