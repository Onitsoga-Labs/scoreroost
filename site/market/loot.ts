/*
 * The crown pack of /items: what its purchase gives, what a refund takes, and the code of the page. The page, its script and test/market-items.test.ts use the same lines.
 * Values that matter stand between ** marks: `Marked` in frame.tsx.
 */

export const PACK = 100;
export const BEGIN = 40; // Gems left when the page opens.
export type Step = "bought" | "refunded";

/** What the store's refund takes of the gems, and what is missing. A balance never goes below 0. */
export const refund = (left: number) => ({ taken: Math.min(PACK, left), short: Math.max(0, PACK - left) });

export function saysOf(step: Step, left: number): { big: string; small: string } {
  const spent = PACK - left;
  if (step === "bought")
    return {
      big: left ? `${left} gems and a crown` : "No gems, and a crown",
      small: `The player bought the crown pack and ${spent === 0 ? "hasn't spent any gems yet" : left ? `has spent ${spent} of its ${PACK} gems` : `has spent all ${PACK} gems`}.`,
    };
  const { taken, short } = refund(left);
  return {
    big: taken === PACK ? `The refund takes all ${PACK} gems` : taken ? `The refund takes ${taken} gems` : "There are no gems left to take",
    small: `${!short ? "Nothing was spent, so nothing is missing." : taken ? `The other ${short} were already spent. The balance stops at zero, and the webhook tells you that ${short} are missing.` : `All ${PACK} were already spent. The balance stays at zero, and the webhook tells you that ${PACK} are missing.`} The crown goes too, because it only came from this purchase.`,
  };
}

const GAVE = `[\n    { "currency": "gems", "amount": ${PACK} },\n    { "item": "crown", "amount": 1 }\n  ]`;
export const COUNTED = `{
  "counted": true, "again": false,
  "product": "crown_pack",
  "gave": ${GAVE},
  "ends_at": null, "test": false, **"finish": true**
}`;
export const REFUNDED_AT = "2027-01-06T21:14:00.000Z";
const webhook = (left: number) => {
  const { short } = refund(left);
  return `{
  "type": "purchase.refunded",
  "created_at": "${REFUNDED_AT}",
  "data": {
    "player": "u_1001", "product": "crown_pack",
    "store": "apple",
    "gave": ${GAVE.replaceAll("\n", "\n  ")},
    **"short": ${short ? `[{ "currency": "gems"**, **"amount": ${short} }]` : "[]"}**,
    "test": false
  }
}`;
};
export const codeOf = (step: Step, left: number) =>
  step === "bought" ? { what: "Response to POST /v1/players/u_1001/purchases", code: COUNTED } : { what: "The webhook purchase.refunded", code: webhook(left) };

export const SETUP = `{
  "currencies": [
    { "key": "coins", "title": "Coins" },
    { "key": "gems", "title": "Gems" }
  ],
  "items": [
    { "key": "crown", "title": "Crown", **"slots": ["head"]**,
      "price": { "currency": "coins", "amount": 500 } },
    { "key": "potion", "title": "Potion", **"stack": true**, **"most": 20**,
      "price": { "currency": "coins", "amount": 50 } }
  ],
  "products": [
    {
      "key": "crown_pack", "title": "Crown pack", "kind": "once",
      "apple": "com.example.crownpack", "google": "crown_pack",
      **"gives"**: [
        { "currency": "gems", "amount": ${PACK} },
        { "item": "crown", "amount": 1 }
      ]
    }
  ],
  "item_use": { "from": "server", **"show": true** },
  "purchases": {
    "apple": ["com.example.game"], "google": "com.example.game",
    "from": "server"
  }
}`;

export const BUY = `{ "item": "crown", "amount": 1, **"price": { "currency": "coins"**, **"amount": 500 }** }`;
export const BUY_KEY = "shop-81";
export const NOW_COSTS = 600;

/** One purchase of each store, as a game or a server sends it. */
export const FROM_APPLE = `{ "store": "apple", "signed": "eyJhbGciOiJFUzI1NiIs..." }`;
export const FROM_GOOGLE = `{ "store": "google", "product": "crown_pack", "token": "kpfmbn..." }`;

export const SHARED = "LAUNCH2027";
export const SINGLE = "K7QM-4TXR-9WHC"; // Made up, in the form of worker/letters.ts.
export const BATCH = `{
  "title": "Launch week",
  **"code": "${SHARED}"**, **"most": 5000**,
  "gives": [
    { "currency": "coins", "amount": 200 },
    { "item": "potion", "amount": 3 }
  ],
  "from": "signed_in",
  "starts": "2027-01-04T00:00:00Z",
  "ends": "2027-01-11T00:00:00Z"
}`;
