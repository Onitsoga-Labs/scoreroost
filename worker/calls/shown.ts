import { Hono } from "hono";
import { appObject } from "../app-object";
import { birdName } from "../bird-name";
import { checkReceipt } from "../players";
import { sealCard } from "../public-keys";
import { cardInput, receiptCheck } from "../schemas";
import { type Api, answer, json, read, small } from "../wire";

/* Score cards and receipts. worker/v1.ts mounts this behind its gate. */
export const shown = new Hono<Api>();

/** A card is a sealed text in an address. We store nothing: it shows how things stood when it was made. worker/card.ts is its page. */
shown.post("/cards", small, async (c) => {
  const body = read(c, cardInput, await json(c));
  if ("no" in body) return body.no;
  const { player, board, period, creation } = body.ok;
  const { app } = c.var;
  const said = await appObject(c.env, app).card(board, { period: period ? [period] : undefined, creation }, player);
  if ("refused" in said) return answer(c, said);
  const card = sealCard([app.id, Date.now(), said.title, said.every, said.period, said.place, said.of, said.score, birdName(said.handle), said.hash, said.shown]);
  return c.json({ url: `${c.env.AUTH_ORIGIN}/card/${card}` });
});

// A POST, although it only reads: a player's id stays out of the address.
shown.post("/receipts", small, async (c) => {
  const body = read(c, receiptCheck, await json(c));
  return "no" in body ? body.no : c.json(await checkReceipt(c.env, c.var.app, body.ok.receipt, body.ok.player));
});
