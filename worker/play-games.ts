import { z } from "zod";
import { isDown } from "./provider-token";
import type { Reason } from "./reasons";

/**
 * Who is signed in to Google Play Games. The game got a code for the studio's own client, and Google tells its owner whose code it is, once.
 * We read the player's id and drop the rest. Neither the code, a token nor the secret is stored or logged, and no failure says what was in it.
 * Google is asked at two fixed addresses.
 */
const TOKEN = "https://oauth2.googleapis.com/token";
const ME = "https://games.googleapis.com/games/v1/players/me?fields=playerId,originalPlayerId"; // Only the ids, so that no name or picture comes here at all.

const granted = z.object({ access_token: z.string().min(1).max(4096) });
const failed = z.object({ error: z.string() });
const playerId = z.string().min(1).max(255);
/** `originalPlayerId` is there when Google gave the player a new id later. It is the one from their first time, so the account stays the same. */
const me = z.object({ playerId, originalPlayerId: playerId.optional() });

/** The answer, or null when Google did not give one in time. */
async function ask(address: string, init: RequestInit) {
  try {
    const res = await fetch(address, { ...init, signal: AbortSignal.timeout(4000), redirect: "manual" });
    return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
  } catch {
    return null;
  }
}

export async function whoPlays(client: string, secret: string, code: string): Promise<{ who: string } | { no: Reason }> {
  // The redirect address is empty for a code of Play Games: that is what Google's own sample sends.
  const got = await ask(TOKEN, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: client, client_secret: secret, redirect_uri: "" }) });
  if (!got || isDown(got.status)) return { no: "sign_in_unavailable" };
  // Only `invalid_grant` is about the code. All else is about the studio's client.
  if (got.status !== 200) return { no: failed.safeParse(got.body).data?.error === "invalid_grant" ? "wrong_sign_in" : "play_games_refused" };
  const token = granted.safeParse(got.body).data?.access_token;
  if (!token) return { no: "sign_in_unavailable" };
  const said = await ask(ME, { headers: { Authorization: `Bearer ${token}` } });
  if (!said || isDown(said.status)) return { no: "sign_in_unavailable" };
  if (said.status !== 200) return { no: "play_games_refused" };
  const { data } = me.safeParse(said.body);
  return data ? { who: data.originalPlayerId ?? data.playerId } : { no: "sign_in_unavailable" };
}
