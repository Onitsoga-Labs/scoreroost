import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { build } from "../scripts/site";
import { appObject } from "../worker/app-object";
import type { Actor } from "../worker/apps";
import { ITEMS_SETUP } from "../worker/guide";
import { sealSignedIn } from "../worker/public-keys";
import { APP } from "../worker/reference";
import { SITE, liveApp, madeStudio, worker } from "./agent";

/* The examples of /docs/items as they stand on the page, one after the other, with the real Worker behind them. */

it("runs every example of the page: a shop and gift codes, from a server and from a game", async () => {
  const page = build()["docs/items.md"]!;
  const samples = [...page.matchAll(/```js\n([\s\S]*?)\n```/g)].map(([, code]) => code!);
  expect(samples).toHaveLength(6);
  const [shopOfServer, shopOfGame, shared, once, redeemOnServer, redeemInGame] = samples as [string, string, string, string, string, string];
  expect(JSON.parse(/```json\n([\s\S]*?)\n```/.exec(page)![1]!)).toEqual(ITEMS_SETUP);

  const actor: Actor = { user: "owner of items-docs", workspace: "items-docs", role: "owner" };
  await madeStudio(actor.workspace);
  const { app, key, secret } = await liveApp(actor);
  const process = { env: { SCOREROOST_KEY: secret, LAUNCH_CODE: "launch-2027-owl" } };
  const fetch = (url: string, init: RequestInit = {}) => worker(url.replace(APP, SITE).replace("PUBLIC_KEY", key), init);
  const run = (code: string, more: Record<string, unknown>, gives = "") => new Function("fetch", "process", ...Object.keys(more), `return (async () => {\n${code}\n${gives}\n})();`)(fetch, process, ...Object.values(more)) as Promise<any>;
  const post = async (path: string, body: object) => {
    const res = await worker(`${SITE}/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) });
    expect(res.status).toBe(200);
  };
  await post("/setup", ITEMS_SETUP);
  await post("/events", { player: "ann", occurred_at: new Date().toISOString(), actions: [{ name: "go" }] });
  await post("/players/ann/points", { currency: "coins", amount: 500, reason: "start" });

  const user = { id: "ann" };
  const server = await run(shopOfServer, { user }, "return { buy, give, owned };");
  const price = { currency: "coins", amount: 200 };
  expect(await server.buy("order-1", "red-hat", price)).toMatchObject({ duplicate: false, balance: 300 });
  expect(await server.buy("order-1", "red-hat", price)).toMatchObject({ duplicate: true });
  expect(await server.give("gift-1", "potion", 2, "support")).toMatchObject({ item: "potion", amount: 2 });

  // The game has `call` and `state` of the page for games without a server. Its sign-in is stood in for.
  const { handle } = await runInDurableObject(appObject(env, app), ({ store }) => (store as any).all("UPDATE player SET device = 2 WHERE external_id = ? RETURNING handle", "ann")[0]);
  const state = { secret: await sealSignedIn(app.id, { id: "ann", handle, until: Date.now() + 86_400_000 }) };
  const call = async (method: string, path: string, body?: unknown, secret?: string, id?: string) =>
    (await worker(`${SITE}/v1/public/${key}${path}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(secret && { Authorization: `Bearer ${secret}` }), ...(id && { "Idempotency-Key": id }) }, body: body ? JSON.stringify(body) : undefined })).json();
  const game = await run(shopOfGame, { call, state }, "return { shop, mine, buy, use, wear, dress };");
  const { items } = await game.shop();
  const potion = items.find((one: { key: string }) => one.key === "potion");
  expect(await game.buy(potion, "press-1")).toMatchObject({ balance: 280 });
  expect(await game.buy(potion, "press-1")).toMatchObject({ duplicate: true });
  expect(await game.use("potion")).toMatchObject({ amount: 2 });
  expect(await game.wear("hat", "red-hat")).toEqual({ worn: { hat: "red-hat" } });
  expect(await game.dress({ hat: "red-hat" })).toEqual({ worn: { hat: "red-hat" } });

  await run(shared, {});
  const { codes } = await run(once, {}, "return { codes };");
  expect(codes).toHaveLength(500);
  const { said } = await run(redeemOnServer, { user, code: "Launch 2027 OWL" }, "return { said };");
  expect(said).toMatchObject({ duplicate: false, batch: "launch" });
  // Ann has the hat, so nothing of this batch would come, and the code is not used up.
  const { redeem } = await run(redeemInGame, { call, state }, "return { redeem };");
  expect((await redeem(codes[0])).error).toBe("item_full");
  expect((await server.owned()).items.map(({ item, amount, worn }: any) => [item, amount, worn]).sort()).toEqual([["potion", 7, false], ["red-hat", 1, true]]);
});
