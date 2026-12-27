import type { ReactNode } from "react";
import type { GiftLine, Rewards } from "../worker/contract";
import { iconIn, iconPath } from "../worker/looks";
import { ITEMS } from "../worker/numbers";
import { Token } from "./badge";
import "./items.css";
import { keyOf } from "./shared";
import { Button, Num, Pick, State, Suggest, Wrong, count, putIn, takeOut, wrongNumber } from "./ui";

/* Things that somebody gets: from an achievement, a rule, a prize, a message, a gift code or a bundle. Every form picks them here. */

export type Goods = Pick<Rewards, "currencies" | "goals" | "items">;
export type GiftKind = "currency" | "item" | "goal";
export type GiftDraft = { kind: GiftKind; key: string; amount: string };
export const draftsOf = (gives: GiftLine[]): GiftDraft[] =>
  gives.map((one) => ("goal" in one ? { kind: "goal", key: one.goal, amount: "1" } : "item" in one ? { kind: "item", key: one.item, amount: String(one.amount) } : { kind: "currency", key: one.currency, amount: String(one.amount) }));

const listOf = ({ currencies, items, goals }: Goods, kind: GiftKind): { key: string; title: string; off?: boolean; icon: string | null; holds?: GiftLine[] }[] => (kind === "currency" ? currencies : kind === "item" ? items : goals);
export const titleOf = (goods: Goods, kind: GiftKind, key: string) => listOf(goods, kind).find((one) => one.key === key)?.title ?? key;
/** "100 Coins, 5 Healing potion". */
export const giftWords = (goods: Goods, gives: GiftLine[]) =>
  gives.map((one) => ("goal" in one ? titleOf(goods, "goal", one.goal) : "item" in one ? `${count(one.amount)} ${titleOf(goods, "item", one.item)}` : `${count(one.amount)} ${titleOf(goods, "currency", one.currency)}`)).join(", ");

const MOST_OF = { currency: 1e9, item: ITEMS.each, goal: 1 } as const;
/** What can be given here now: nothing that is off, and a bundle only where one may stand. */
const givable = (goods: Goods, kind: GiftKind, bundles?: boolean) => listOf(goods, kind).filter(({ off, holds }) => !off && (bundles || !holds));
/** The kinds that this app has something of. */
export const kindsIn = (goods: Goods, kinds: GiftKind[], bundles?: boolean) => kinds.filter((kind) => givable(goods, kind, bundles).length);

/** What the drafts say, or null while one is not right. */
export function readGifts(goods: Goods, drafts: GiftDraft[]): GiftLine[] | null {
  if (!drafts.length || drafts.some((one, i) => wrongGift(goods, drafts, i) || !one.key || (one.kind !== "goal" && (!one.amount.trim() || wrongNumber(one.amount, 1, MOST_OF[one.kind]))))) return null;
  return drafts.map(({ kind, key, amount }) => (kind === "goal" ? { goal: key } : ({ [kind]: key, amount: Number(amount) } as GiftLine)));
}
const NAMES = { currency: "currency", item: "item", goal: "achievement or quest" } as const;
const LABEL = { currency: "Currency", item: "Item", goal: "Achievement" } as const;
function wrongGift(goods: Goods, drafts: GiftDraft[], at: number) {
  const { kind, key } = drafts[at]!;
  return key && drafts.findIndex((one) => one.kind === kind && one.key === key) < at ? "It's in this list already." : unknown(goods, drafts[at]!);
}
const unknown = (goods: Goods, { kind, key }: GiftDraft) => (key && !listOf(goods, kind).some((one) => one.key === key) ? `This app has no ${NAMES[kind]} with that key.` : undefined);

type Choice = { goods: Goods; kinds: GiftKind[]; bundles?: boolean };
/** One thing: what it is, which one and how many, with its picture below. `most`: of it at once, where that is less than usual. `children`: a button at the end of the line. */
export function OneGift({ goods, kinds, bundles, value, most = Infinity, wrong = unknown(goods, value), onChange, children }: Choice & { value: GiftDraft; most?: number; wrong?: string; onChange: (part: Partial<GiftDraft>) => void; children?: ReactNode }) {
  const { kind, key, amount } = value;
  const can = kindsIn(goods, kinds, bundles);
  const shown = kinds.filter((one) => can.includes(one) || one === kind); // What stands here already stays, also when the app has no other one of its kind.
  const one = listOf(goods, kind).find((one) => one.key === key);
  return (
    <>
      {shown.length > 1 && <Pick label="What" hideLabel value={kind} onChange={(kind) => onChange({ kind, key: "" })} options={shown.map((value) => ({ value, label: LABEL[value] }))} />}
      <Suggest label={`Which ${NAMES[kind]}`} className="mono" value={key} onChange={(key) => onChange({ key: key.trim() })} maxLength={32} choices={givable(goods, kind, bundles).map(({ key, title }) => ({ value: key, about: title }))} wrong={wrong} />
      {kind !== "goal" && <Num label="How many" least={1} most={Math.min(most, MOST_OF[kind])} value={amount} onChange={(amount) => onChange({ amount })} />}
      {children}
      {one && (
        <div className="row beside picked">
          <Token icon={kind === "item" ? iconIn(one.icon!) : iconPath(one.icon, kind)} levels={0} level={one.off ? 0 : 1} size={40} />
          <div>
            <b className="long">{one.title}</b> {one.off && <State is="none">off, so nobody gets it</State>}
            {one.holds && <p className="quiet small long">A bundle with {giftWords(goods, one.holds)}</p>}
          </div>
        </div>
      )}
    </>
  );
}

/** `kinds`: what can be given here. `bundles`: whether an item can be one. `most`: lines. `refused`: why nothing can be given now, when something stands here. */
export function Gifts({ label, hint, goods, kinds, bundles, most = ITEMS.held, refused, drafts, onChange }: Choice & { label: string; hint: ReactNode; most?: number; refused?: string; drafts: GiftDraft[]; onChange: (drafts: GiftDraft[]) => void }) {
  const can = kindsIn(goods, kinds, bundles);
  const change = (at: number, part: Partial<GiftDraft>) => onChange(drafts.map((one, i) => (i === at ? { ...one, ...part } : one)));
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      {refused ? <Wrong>{refused}</Wrong> : <p className="hint">{can.length || drafts.length ? hint : "Nothing to give yet. Make a currency or an item first."}</p>}
      <div className="stack">
        {drafts.map((one, i) => (
          <div key={keyOf(one)} className="gift group" role="group" aria-label={`Thing ${i + 1}`}>
            <OneGift goods={goods} kinds={kinds} bundles={bundles} value={one} wrong={wrongGift(goods, drafts, i)} onChange={(part) => change(i, part)}>
              <Button kind="plain" icon="trash" aria-label={`Remove ${one.key ? titleOf(goods, one.kind, one.key) : `line ${i + 1}`}`} onClick={(e) => takeOut(e.currentTarget, () => onChange(drafts.filter((_, at) => at !== i)))} />
            </OneGift>
          </div>
        ))}
        {!refused && drafts.length < most && can.length > 0 && (
          <div>
            <Button icon="plus" data-add="" onClick={() => putIn(() => onChange([...drafts, { kind: can[0]!, key: "", amount: "1" }]))}>
              Add something
            </Button>
          </div>
        )}
      </div>
    </fieldset>
  );
}
