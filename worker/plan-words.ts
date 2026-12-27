/* The numbers that the pages say. It stands apart from plans.ts, which would bring Zod into the browser. */

export const OFFER_DAYS = 7; // The answer to an offer of its owner.
export const NO_OWNER_DAYS = 30; // For the admins of a studio, after its owner deleted the account.

/* Agent keys: worker/agent-keys.ts. */
export const MOST_AGENT_KEYS = 5; // That work, for each person in each studio.
export const AGENT_KEY_DAYS = [30, 90, 365] as const;

/* Copy keys: worker/copies.ts. */
export const MOST_COPY_KEYS = 2; // For each studio, so that one can take the place of the other.
export const COPIES_A_DAY = 4; // With a copy key, for each studio. A copy reads every row of its apps.
