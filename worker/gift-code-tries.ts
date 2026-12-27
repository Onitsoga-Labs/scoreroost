import type { appObject } from "./app-object";
import type { Redeemed } from "./app-object/gift-codes";
import type { Caller } from "./app-object/items";
import { sealed } from "./auth";
import type { Room } from "./guard";
import { giveBack, isFull, midnight, takeOne } from "./limit";
import { GIFT_CODE_TRIES as TRIES } from "./numbers";

/**
 * A player redeems a gift code, from a game or from the developer's server. A try is taken before the look and given back unless the code was wrong, so that many calls at once try no more than one after the other.
 * What can't be a guess counts nothing here, and writes nothing in the database.
 * For a guest that the game made it also counts for all of these together, because a stranger can make many. That never stops a player who signed in.
 * The count is named by a sealed id: no id of a player stands in the database.
 */
export async function redeemGift(object: ReturnType<typeof appObject>, app: string, who: Caller, code: string, key: string, budget: Room) {
  if (!(await object.isGuess(who, code, key))) {
    const { made: _, ...said } = (await object.redeemCode(who, code, { player: false, guests: false }, key, budget)) as Redeemed & { made?: true };
    return said as Redeemed;
  }
  const id = "id" in who ? who.id : typeof who.holder === "string" ? who.holder : who.holder.id;
  const name = sealed(`${app} ${id}`);
  const [own, guests] = [`gift code tries ${name}`, `gift code tries ${app}`];
  const signedIn = "holder" in who && typeof who.holder !== "string" && "handle" in who.holder;
  const [took, full] = await Promise.all([takeOne(own, TRIES.player, midnight()), !signedIn && isFull(guests, TRIES.guests)]);
  const said = await object.redeemCode(who, code, { player: !took, guests: full }, key, budget);
  const wrong = "refused" in said && said.refused === "wrong_gift_code";
  if (took && !wrong && (!("refused" in said) || (await takeOne(`gift codes back ${name}`, TRIES.back, midnight())))) await giveBack(own);
  if (!wrong) return said;
  const { made, ...answer } = said;
  if (made) await takeOne(guests, TRIES.guests, midnight());
  return answer;
}
