import { expect, it } from "vitest";
import { namesOf, scanBuild } from "../scripts/scan-build";

const names = namesOf(Object.values(import.meta.glob<string>("../wrangler.app.jsonc", { query: "?raw", import: "default", eager: true }))[0]!);

it("names the table, the binding and the file that a page gives away", () => {
  expect(scanBuild("a.html", "<p>ok</p>\n<p>We write to ops_audit.</p>")).toEqual(["a.html:2  table name: ops_audit"]);
  expect(scanBuild("a.js", `q("SELECT 1 FROM player")`)).toEqual(["a.js:1  table name in SQL: FROM player"]);
  expect(scanBuild("a.js", "env.APPS PLAYER_HASH_KEY", names)).toEqual(["a.js:1  name of ours: APPS", "a.js:1  name of ours: PLAYER_HASH_KEY"]);
  expect(scanBuild("a.js", "//# sourceMappingURL=a.js.map").map((hit) => hit.split("  ")[1])).toEqual(["source map: sourceMappingURL"]);
  expect(scanBuild("a.js.map", "")).toEqual(["a.js.map  source map"]);
  expect(scanBuild("a.css", "/* worker/card.ts */ CREATE TABLE IF NOT EXISTS ledger").map((hit) => hit.split("  ")[1])).toEqual(["table name in SQL: TABLE IF NOT EXISTS ledger", "file of ours: worker/card.ts"]);
  expect(scanBuild("a.js", `k = "sr_sk_${"a-_1".repeat(10)}" // secret-scan:allow`)).toEqual(["a.js:1  ScoreRoost secret key"]);
  expect(scanBuild("a.js", `k = "sr_ps_${"a-_1".repeat(20)}" // secret-scan:allow`)).toEqual(["a.js:1  ScoreRoost token, webhook secret or move code"]);
  expect(scanBuild("a.html", "One Durable Object")).toEqual(["a.html:1  how it works inside: Durable Object"]);
});

it("passes a page that says these words as plain English", () => {
  expect(scanBuild("a.html", "<p>A player of your app is on the board. Each user and member has a rank, from board to board.</p>", names)).toEqual([]);
});
