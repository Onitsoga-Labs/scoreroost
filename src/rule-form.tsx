import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { MOST } from "../worker/app-object/day";
import type { RuleLine, Rewards } from "../worker/contract";
import { ITEMS, MOST_COMPARED } from "../worker/numbers";
import { useApp } from "./app";
import { OneGift, kindsIn } from "./gift-picker";
import { Need } from "./privacy";
import { More, Sheet, toRule, useNames, wrongName } from "./reward-kit";
import { useOtherApps } from "./studio";
import { NAME, OPS, SIGNS, type Compare, type Op, type Row, type Then, type When, actionsOf, fitsThen, fromCondition, fromEffect, isGroup, isWhole, namesIn, toCondition, toEffect, wrongSide } from "./setup-form";
import { keyOf } from "./shared";
import { Button, Check, type Choice, Field, Icon, Pick, State, Suggest, When as Time, count, putIn, takeOut } from "./ui";

/* A rule, made in a form that reads as a sentence: when an action arrives, if the conditions hold, then do this. */

const MOST_DONE = 5;
const AMOUNT: Choice[] = [{ value: "amount", about: "the amount of the action" }];
const compare = (): Compare => ({ left: "", op: ">=", right: "" });

export const complete = (row: Row, names: Choice[]): boolean =>
  isGroup(row) ? row.rows.every((one) => complete(one, names)) : [row.left, row.right].every((side) => !!side.trim() && !wrongSide(side, names));
/** A side of it is not written yet. */
export const unwritten = (row: Row): boolean => (isGroup(row) ? row.rows.some(unwritten) : !row.left.trim() || !row.right.trim());

/** How often a rule on trial would have run. */
export const Tried = ({ tried }: { tried: RuleLine["tried"] }) => {
  const { app } = useApp();
  return (
    <p className="small">
      {tried ? (
        <>
          It would have run {count(tried.times)} {tried.times === 1 ? "time" : "times"}, the last one <Time time={tried.last_at} ahead={app.ahead} />.
        </>
      ) : (
        "It would have run 0 times so far."
      )}
    </p>
  );
};

export function RuleForm({ old, data }: { old?: RuleLine; data: Rewards }) {
  const { app } = useApp();
  const names = useNames(data.rules, old, "Only you and your server see it.");
  // Null: a condition that came over the API, deeper than this form shows.
  const [shape] = useState(() => fromCondition(old?.when ?? null));
  const [when, setWhen] = useState<When>(shape ?? { any: false, rows: [] });
  const [on, setOn] = useState(old?.on ?? "");
  const [once, setOnce] = useState(old?.once ?? "always");
  const [trial, setTrial] = useState(old?.trial ?? false);
  const fresh = (): Then => ({ kind: data.counters.length ? "add" : "act", counter: data.counters[0]?.key ?? "", by: "1", action: "", tell: "" });
  const [then, setThen] = useState<Then[]>(() => old?.do.map(fromEffect) ?? [fresh()]);

  const sides = namesIn(data);
  const actions: Choice[] = actionsOf(data).map((value) => ({ value }));
  const fits = names.ok && NAME.test(on) && when.rows.every((row) => complete(row, sides)) && then.every((one) => fitsThen(one, data.counters));
  const item = !shape
    ? { ...toRule(old!), off: names.off } // Only on and off: the rest stays as it came.
    : fits
      ? { key: names.key, title: names.title, off: names.off, on, when: toCondition(when), once, do: then.map(toEffect), trial }
      : null;

  const needs =
    names.needs || (!on && "Add the action that a player does.") || (when.rows.some(unwritten) && "Write both sides of the condition.") || (!then.every((one) => fitsThen(one, data.counters)) && "Say what the rule does, under Then.");

  if (!shape)
    return (
      <Sheet kind="rules" old={old} item={item} taken={false} under replay={data}>
        <p className="quiet">The condition of this rule came over the API, and goes deeper than this form. You can turn the rule off and on here. To change it, save it again over the API.</p>
        {names.onOff}
      </Sheet>
    );

  return (
    <Sheet kind="rules" old={old} item={item} taken={names.taken} needs={needs} under replay={data}>
      {names.fields}
      <fieldset className="field">
        <legend><Icon name="pulse" /> When</legend>
        <Suggest label="A player does this action" hint="Your own word for something a player does, such as puzzle. Your code sends exactly this word." className="mono" value={on} onChange={setOn} choices={actions} maxLength={32} wrong={wrongName(on)} />
      </fieldset>
      <fieldset className="field">
        <legend>If</legend>
        <Conditions when={when} onChange={setWhen} names={sides} hint={<>{!when.rows.length && "Without a condition the rule runs each time. "}A side of a condition is a whole number or a name, such as counter.energy.</>} />
      </fieldset>
      <fieldset className="field">
        <legend><Icon name="lightning" /> Then</legend>
        {!data.counters.length && (
          <p className="hint">
            To change a number such as energy or lives, <Link to={`/app/${app.id}/rewards/counters/+new`}>make a counter</Link> first.
          </p>
        )}
        <div className="said">
          {then.map((one, i) => (
            <div key={keyOf(one)} className="stack" role="group" aria-label={`Effect ${i + 1}`}>
              <Effect value={one} data={data} actions={actions} onChange={(part) => setThen((all) => all.map((old, at) => (at === i ? { ...old, ...part } : old)))} />
              {then.length > 1 && (
                <div>
                  <Button kind="plain" icon="trash" aria-label={`Remove effect ${i + 1}`} onClick={(e) => takeOut(e.currentTarget, () => setThen((all) => all.filter((_, at) => at !== i)))}>
                    Remove
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
        {then.length < MOST_DONE && (
          <div>
            <Button icon="plus" data-add="" onClick={() => putIn(() => setThen((all) => [...all, fresh()]))}>
              Add an effect
            </Button>
          </div>
        )}
      </fieldset>
      <Pick
        label="How often for each player"
        value={once}
        onChange={setOnce}
        options={[
          { value: "always", label: "Each time" },
          { value: "day", label: "Once a day" },
          { value: "week", label: "Once a week" },
          { value: "ever", label: "Once ever" },
        ]}
      />
      <More has={old ? "a trial, on or off" : "a trial"} open={old?.trial || undefined}>
        <fieldset className="field">
          <legend>Trial</legend>
          <Check label="Try it first" about="The rule is checked and does nothing. We count how often it would have run." checked={trial} onChange={setTrial} />
          {old?.trial && <Tried tried={old.tried} />}
        </fieldset>
        {names.onOff}
      </More>
    </Sheet>
  );
}

/** One comparison. `join` is the word before it. */
function Comparison({ value, onChange, onRemove, names, join, of }: { value: Compare; onChange: (value: Compare) => void; onRemove: (from: HTMLElement) => void; names: Choice[]; join: string; of: string }) {
  const side = (key: "left" | "right", label: string) => (
    <Suggest label={label} placeholder={key === "left" ? (names.find(({ value }) => value !== "amount")?.value ?? "counter.energy") : "10"} className="mono" value={value[key]} onChange={(text) => onChange({ ...value, [key]: text })} choices={names} maxLength={40} wrong={wrongSide(value[key], names)} />
  );
  return (
    <div className="compare" role="group" aria-label={`Condition ${of}`}>
      {join && <p className="quiet small" aria-hidden="true">{join}</p>}
      {side("left", "Compare")}
      <Pick label="How the two compare" hideLabel value={value.op} onChange={(op: Op) => onChange({ ...value, op })} options={Object.entries(OPS).map(([op, says]) => ({ value: op as Op, label: SIGNS[op as Op], says }))} />
      {side("right", "With")}
      <Button kind="plain" icon="trash" aria-label={`Remove condition ${of}`} onClick={(e) => onRemove(e.currentTarget)} />
    </div>
  );
}

const Joined = ({ any, onChange }: { any: boolean; onChange: (any: boolean) => void }) => (
  <Pick label="How many must hold" hideLabel value={any ? "any" : "all"} onChange={(value) => onChange(value === "any")} options={[{ value: "all", label: "All of these" }, { value: "any", label: "Any of these" }]} />
);

/** Comparisons, and groups of comparisons: two levels. Also for a player segment: src/segments.tsx. */
export function Conditions({ when, onChange, names, hint }: { when: When; onChange: (when: When) => void; names: Choice[]; hint: ReactNode }) {
  const { rows, any } = when;
  const compared = rows.reduce((sum, row) => sum + (isGroup(row) ? row.rows.length : 1), 0);
  const put = (i: number, row: Row | null) => onChange({ any, rows: row ? rows.map((old, at) => (at === i ? row : old)) : rows.filter((_, at) => at !== i) });
  const TOP = '[data-add="condition"]'; // Not the "Add to the group" of a group.
  const drop = (from: HTMLElement, i: number) => takeOut(from, () => put(i, null), TOP);
  const add = (row: Row) => putIn(() => onChange({ any, rows: [...rows, row] }));
  const join = (i: number, any: boolean) => (i ? (any ? "Or" : "And") : "");
  return (
    <>
      <p className="hint">{hint}</p>
      {rows.length > 1 && <Joined any={any} onChange={(any) => onChange({ any, rows })} />}
      <div className="said">
        {rows.map((row, i) =>
          isGroup(row) ? (
            <div key={keyOf(row)} className="stack nested" role="group" aria-label={`Group ${i + 1}`}>
              <p className="quiet small">{join(i, any) ? `${join(i, any)} a group:` : "A group:"}</p>
              <Joined any={row.any} onChange={(any) => put(i, { ...row, any })} />
              {row.rows.map((one, n) => (
                <Comparison
                  key={keyOf(one)}
                  value={one}
                  names={names}
                  join={join(n, row.any)}
                  of={`${i + 1}.${n + 1}`}
                  onChange={(value) => put(i, { ...row, rows: row.rows.map((old, at) => (at === n ? value : old)) })}
                  // A group without a comparison means nothing, so the last one takes it along.
                  onRemove={(from) => (row.rows.length > 1 ? takeOut(from, () => put(i, { ...row, rows: row.rows.filter((_, at) => at !== n) })) : drop(from, i))}
                />
              ))}
              <div className="row">
                {compared < MOST_COMPARED && (
                  <Button icon="plus" data-add="" aria-label={`Add a condition to group ${i + 1}`} onClick={() => putIn(() => put(i, { ...row, rows: [...row.rows, compare()] }))}>
                    Add to the group
                  </Button>
                )}
                <Button kind="plain" icon="trash" aria-label={`Remove group ${i + 1}`} onClick={(e) => drop(e.currentTarget, i)}>
                  Remove the group
                </Button>
              </div>
            </div>
          ) : (
            <Comparison key={keyOf(row)} value={row} names={names} join={join(i, any)} of={String(i + 1)} onChange={(value) => put(i, value)} onRemove={(from) => drop(from, i)} />
          ),
        )}
      </div>
      {compared < MOST_COMPARED && (
        <div className="row">
          <Button icon="plus" data-add="condition" onClick={() => add(compare())}>
            Add a condition
          </Button>
          <Button kind="plain" icon="plus" onClick={() => add({ any: !any, rows: [compare()] })}>
            Add a group
          </Button>
        </div>
      )}
    </>
  );
}

function Effect({ value, onChange, data, actions }: { value: Then; onChange: (part: Partial<Then>) => void; data: Rewards; actions: Choice[] }) {
  const { kind, counter, by, action, tell, app, currency, item = "", message } = value;
  const texts = data.messages || message ? data.templates.filter(({ on, key }) => on === "rule" || key === message) : [];
  const none = !data.counters.length;
  const off = data.counters.find((one) => one.key === counter)?.off;
  const amount = (label: string, hint: ReactNode, least: number, most: number) => (
    <Suggest label={label} hint={hint} className="mono" value={by} onChange={(by) => onChange({ by })} choices={AMOUNT} maxLength={17} wrong={by.trim() && by.trim() !== "amount" && !isWhole(by, least, most) ? "Write a whole number, or amount." : undefined} />
  );
  return (
    <>
      <Pick
        label="What it does"
        value={kind}
        onChange={(kind) => onChange({ kind, ...(!counter && { counter: data.counters[0]?.key ?? "" }), ...(!currency && { currency: data.currencies[0]?.key }), ...(!message && { message: texts[0]?.key }) })}
        options={[
          { value: "add", label: "Add to a counter", disabled: none },
          { value: "set", label: "Set a counter", disabled: none },
          { value: "points", label: "Give or take points", disabled: !data.currencies.length },
          { value: "item", label: "Give an item", disabled: !kindsIn(data, ["item"], true).length && kind !== "item" },
          { value: "act", label: "Count an action" },
          { value: "message", label: "Send the player a message", disabled: !texts.length },
          { value: "tell", label: "Tell your server" },
        ]}
      />
      {(kind === "add" || kind === "set") && !none && (
        <>
          <Pick label="Which counter" value={counter} onChange={(counter) => onChange({ counter })} options={data.counters.map((one) => ({ value: one.key, label: one.title }))} />
          {off && <State is="warn">This counter is off, so nothing changes it.</State>}
          {kind === "add" ? (
            amount("How much", Number(by) < 0 ? <>It takes {count(-Number(by))} away, as far as the lowest number.</> : <>A number below 0 takes away. Write <code>amount</code> for the amount of the action.</>, -MOST, MOST)
          ) : (
            <Field label="To this number" className="mono" inputMode="numeric" value={by} onChange={(by) => onChange({ by })} autoComplete="off" wrong={by.trim() && !isWhole(by) ? "Write a whole number." : undefined} />
          )}
        </>
      )}
      {kind === "points" && (
        <>
          <Pick label="Which currency" value={currency ?? ""} onChange={(currency) => onChange({ currency })} options={data.currencies.map((one) => ({ value: one.key, label: one.title }))} />
          <Field label="How many points" hint={Number(by) < 0 ? <>It takes {count(-Number(by))} points, as far as 0.</> : "Below 0 takes points away, as far as 0."} className="mono" inputMode="text" value={by} onChange={(by) => onChange({ by })} autoComplete="off" wrong={by.trim() && !(isWhole(by, -1e6, 1e6) && Number(by)) ? "Write a whole number that is not 0." : undefined} />
        </>
      )}
      {kind === "item" && (
        <div className="gift">
          <OneGift goods={data} kinds={["item"]} bundles most={ITEMS.a_rule} value={{ kind: "item", key: item, amount: by }} onChange={({ key, amount }) => onChange({ ...(key !== undefined && { item: key }), ...(amount !== undefined && { by: amount }) })} />
        </div>
      )}
      {kind === "act" && (
        <>
          <Suggest label="Which action" hint="Streaks, currencies, achievements, quests and leagues count it. It starts no rule." className="mono" value={action} onChange={(action) => onChange({ action })} choices={actions} maxLength={32} wrong={wrongName(action)} />
          {amount("With an amount of", <>1 or more. Write <code>amount</code> for the amount of the first action.</>, 1, 1e9)}
          <Where app={app} onChange={(app) => onChange({ app })} />
        </>
      )}
      {kind === "message" && <Pick label="Which text" hint="Texts for a rule are on the page Messages." value={message ?? ""} onChange={(message) => onChange({ message })} options={texts.map(({ key }) => ({ value: key, label: key }))} />}
      {kind === "tell" && (
        <Field label="What to tell" hint="A short code, such as bonus. Your server gets it with the webhook rule.tell." className="mono" value={tell} onChange={(tell) => onChange({ tell })} maxLength={32} autoComplete="off" spellCheck={false} wrong={wrongName(tell)} />
      )}
    </>
  );
}

/** Which app counts the action: this one, or by its name another one of the studio. Only who may manage the app chooses another. */
function Where({ app, onChange }: { app?: string; onChange: (app: string | undefined) => void }) {
  const { may } = useApp().app;
  const { others, ready } = useOtherApps();
  if (!may.manage || (!others.length && app === undefined)) return null;
  const there = others.find((one) => one.id === app);
  const gone = ready && app !== undefined && !there;
  return (
    <>
      <Pick
        label="Where it counts"
        value={app ?? ""}
        onChange={(id) => onChange(id || undefined)}
        options={[{ value: "", label: "This app" }, ...others.map(({ id, name }) => ({ value: id, label: name })), ...(gone ? [{ value: app!, label: "An app that is gone" }] : [])]}
      />
      {there && (
        <p className="quiet small">
          Only for a player who said yes in both apps, with the same id in both. {there.name} takes it only when its settings let this app send actions.
        </p>
      )}
      {there && <Need of="studio" />}
      {gone && <State is="warn">That app is not in this studio any more, so nothing arrives.</State>}
    </>
  );
}
