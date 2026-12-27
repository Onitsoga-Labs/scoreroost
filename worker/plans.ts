import { z } from "zod";

export { AGENT_KEY_DAYS, COPIES_A_DAY, MOST_AGENT_KEYS, MOST_COPY_KEYS, NO_OWNER_DAYS, OFFER_DAYS } from "./plan-words";

/**
 * What every studio may have. This is the only list: the server, the pages and the docs read it. The desk can write other numbers for one studio.
 */
export const STUDIO_LIMITS = { apps: 100 }; // Live ones, without test apps. What they may use together: worker/guard.ts.

/* Limits that the desk does not change. */
export const NEW_APPS_A_DAY = 5; // Each new one is an object of its own, and a line in every sum of the limits.
export const NEW_STUDIOS_A_DAY = 3;

/* When a studio changes its owner. In days. */
export const DESK_OFFER_DAYS = 44; // An offer that our desk made, because the owner does not answer.
export const DESK_WAIT_DAYS = 14; // Of those, the first ones are for the owner alone. Then the admin can say yes.

const whole = z.int().min(0).optional().catch(undefined);
const exceptions = z.object({ apps: whole }).catch({});
/** What the desk wrote for one studio. The most that it may use stands in the same text: `mostIn` in worker/guard.ts. */
export const exceptionsOf = (json: string | null) => {
  try {
    return exceptions.parse(JSON.parse(json ?? "{}"));
  } catch {
    return {}; // A slip on the desk must not close the pages of a studio.
  }
};

/** What one studio may have. What the desk wrote for this studio wins. */
export function limitsOf({ limits_json }: { limits_json: string | null }) {
  const own = exceptionsOf(limits_json);
  return { apps: own.apps ?? STUDIO_LIMITS.apps };
}
