import { type ReactNode, useEffect, useId, useState } from "react";
import type { WordingState } from "../worker/contract";
import { WORDING } from "../worker/numbers";
import { useAct } from "./api";
import { Ask, Button, Field, State, Wrong, count, useTell, wrongNumber } from "./ui";
import "./settings.css";

/*
 * What one AI check asks its model, as a form: in the settings of an app (src/checks.tsx), and on the desk for uploads (src/ops/system.tsx).
 * Our own words come from the server with each answer. Never import them here: the files of the browser are public.
 */

export type WordingName = "names" | "messages" | "texts" | "pictures" | "uploads";
type Values = Record<string, string | number>;

/** What each kind is called, in the form and in the result of a try: "Counts as …". */
export const KIND: Record<string, string> = {
  ok: "fine",
  sexual: "sexual",
  gore: "gore",
  hate: "hate",
  insult: "an insult",
  staff: "pretending to be your team",
  advert: "an ad",
  rude: "an insult or a threat",
  spam: "spam",
  orders: "orders to an AI",
};
const ASKED: Record<string, string> = { question: "What the model is asked", question_there: "What it's asked about the player's country", orders: "What it's asked about orders to an AI" };
const FROM: Record<string, string> = { mark_from: "Mark it from", refuse_from: "Refuse from" };
const labelOf = (part: WordingName, field: string) => ASKED[field] ?? FROM[field] ?? (field === "unsure_from" ? (part === "names" ? "Show it to me from" : "Say “unsure” from") : `Counts as ${KIND[field]}`);
const HINTS: Record<string, string> = {
  "uploads hate": "On its own, this never refuses an upload.",
  "texts orders": "On its own, this makes a text unsure and never refuses it.",
};
const ABOUT = { names: "name", messages: "message", texts: "text", pictures: "picture", uploads: "picture" } as const;

const asText = (value: string | number) => (typeof value === "number" ? String(Math.round(value * 100)) : value);
const draftOf = (words: Values) => Object.fromEntries(Object.entries(words).map(([field, value]) => [field, asText(value)]));
const valueOf = (text: string, ours: string | number) => (typeof ours === "number" ? Number(text) / 100 : text.trim());
/** The fields that are not ours, as the server takes them, or null when all are ours. */
export function ownOf(draft: Record<string, string>, ours: Values) {
  const own = Object.entries(ours).flatMap(([field, value]) => (valueOf(draft[field]!, value) === value ? [] : [[field, valueOf(draft[field]!, value)] as const]));
  return own.length ? Object.fromEntries(own) : null;
}
/** What is wrong with each field. The server looks for more, such as an email address. */
export function wrongWording(draft: Record<string, string>, ours: Values) {
  const wrong: Record<string, string | undefined> = {};
  for (const [field, value] of Object.entries(ours)) {
    const text = draft[field]!;
    const most = field in ASKED ? WORDING.question : WORDING.meaning;
    const long = [...text.trim()].length;
    wrong[field] = typeof value === "number" ? wrongNumber(text, WORDING.least * 100, WORDING.most * 100) : !long ? "Write something, or use ours." : long > most ? `This has ${count(long)} characters. Use ${most} or fewer.` : undefined;
  }
  if ("unsure_from" in ours && !wrong.unsure_from && !wrong.refuse_from && Number(draft.unsure_from) > Number(draft.refuse_from)) wrong.unsure_from = `This can't be higher than “${FROM.refuse_from}”, which is ${draft.refuse_from}%.`;
  return wrong;
}

type Props = {
  part: WordingName;
  /** The name of the part in a sentence, such as "names". */
  what: string;
  now: Pick<WordingState, "times"> & { words: object; ours: object };
  /** Whether this person can change it now. If not, it is there to read. */
  open: boolean;
  /** What to say while the check is off. */
  off?: string;
  /** Fields that do nothing now, so they are not shown. */
  without?: string[];
  send: (words: Record<string, string | number> | null) => Promise<void>;
  trial?: (words: Record<string, string | number> | null, fits: boolean) => ReactNode;
};

/** Closed at first, so that the switches stay what people see. What is typed stays when it is closed again. */
export function WordingOf({ part, what, now, open: can, off, without = [], send, trial }: Props) {
  const [ours, words] = [now.ours as Values, now.words as Values];
  const tell = useTell();
  const form = useId();
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const [draft, setDraft] = useState(() => draftOf(words));
  const kept = JSON.stringify(words);
  useEffect(() => setDraft(draftOf(words)), [kept]);
  const save = useAct(async () => {
    const own = ownOf(draft, ours);
    await send(own);
    setDraft(draftOf({ ...ours, ...own })); // As the server keeps it, without the spaces at the ends.
    tell(!own ? `Our wording for ${what} is back.` : off ? "The wording is saved. It counts once the check is on." : `The wording is saved, and counts for new ${what}.`);
  });
  const back = useAct(async () => {
    if (ownOf(draftOf(words), ours)) await send(null);
    setDraft(draftOf(ours));
    setAsked(false);
    save.clear();
    tell(`Our wording for ${what} is back.`);
  });
  const fields = Object.keys(ours).filter((field) => !without.includes(field));
  const differs = (field: string, from = draft) => valueOf(from[field]!, ours[field]!) !== ours[field];
  const changed = fields.some((field) => differs(field, draftOf(words)));
  const same = JSON.stringify(ownOf(draft, ours)) === JSON.stringify(ownOf(draftOf(words), ours));
  const wrong = wrongWording(draft, ours);
  const fits = !Object.values(wrong).some(Boolean);
  const set = (field: string, text: string) => (save.clear(), setDraft((old) => ({ ...old, [field]: text })));
  const one = (field: string) => {
    const label = labelOf(part, field);
    const number = typeof ours[field] === "number";
    return (
      <div className="wording-field" key={field}>
        <Field
          label={number ? `${label}, in percent` : label}
          hint={HINTS[`${part} ${field}`]}
          value={draft[field]!}
          onChange={(text) => set(field, number ? text : text.replace(/\s*\n\s*/g, " "))}
          wrong={wrong[field]}
          {...(number ? { className: "mono", inputMode: "numeric" as const, autoComplete: "off" } : { rows: 1 })}
        />
        {differs(field) && (
          <div className="wording-ours small">
            <p><State is="none" icon="pencil-simple">Changed</State> <span className="quiet">Ours: {asText(ours[field]!)}{number && "%"}</span></p>
            <Button
              kind="plain"
              aria-label={`Use ours: ${label}`}
              onClick={(e) => {
                e.currentTarget.closest(".wording-field")?.querySelector<HTMLElement>(".input")?.focus(); // The button goes away.
                set(field, asText(ours[field]!));
              }}
            >
              Use ours
            </Button>
          </div>
        )}
      </div>
    );
  };
  const numbers = fields.filter((field) => typeof ours[field] === "number");
  const kinds = fields.filter((field) => typeof ours[field] === "string" && !(field in ASKED));
  const top = draft.refuse_from ?? draft.mark_from;
  const issue = (save.problem?.issues as { field: string }[] | undefined)?.[0]?.field.split(".").at(-1);
  return (
    <details className="wording" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span>{can ? "Change" : "See"} the wording for {what}</span>
        {can && !same ? <State is="warn">Not saved</State> : changed ? <State is="none" icon="pencil-simple">Changed</State> : <State is="none" icon="check">Ours</State>}
      </summary>
      {open && (
        <div className="stack wide">
          {(off || can || now.times > 1) && <div className="stack tight">
            {off && <p>{off}</p>}
            {can && <p className="quiet">Ask about the {ABOUT[part]}, never about the person behind it. New words count for what is checked from then on. <a href="/docs/checks#not-ask">What not to ask</a></p>}
            {now.times > 1 && <p className="quiet small">With the saved wording, a check costs about {now.times} times as much as with ours.</p>}
          </div>}
          {can ? (
            <>
              <form id={form} className="stack wide" onSubmit={(e) => (e.preventDefault(), fits && !same && void save.act())}>
                <div className="stack">{fields.filter((field) => field in ASKED).map(one)}</div>
                <div className="stack">
                  <h4>What each result means</h4>
                  {kinds.map(one)}
                </div>
                <div className="stack">
                  <div className="stack tight">
                    <h4>How sure the model must be</h4>
                    <p className="quiet small">A lower number catches more bad {what}, and more good ones too.{Number(top) === 100 && ` At 100%, your wording ${part === "messages" ? "marks" : "refuses"} almost nothing.`}</p>
                  </div>
                  <div className="wording-numbers">{numbers.map(one)}</div>
                </div>
              </form>
              {trial?.(ownOf(draft, ours), fits)}
              <div className="stack tight">
                <div className="row">
                  <Button type="submit" form={form} kind="main" {...save.button} disabled={!fits || (same && !save.busy)}>Save the wording</Button>
                  {fields.some((field) => differs(field) || differs(field, draftOf(words))) && <Button kind="plain" icon="arrows-clockwise" disabled={save.busy} onClick={() => setAsked(true)}>Go back to our wording</Button>}
                </div>
                {save.problem && <Wrong>{issue && issue in ours ? `${labelOf(part, issue)}: ` : ""}{save.problem.message}</Wrong>}
              </div>
            </>
          ) : (
            <dl className="asks wording-read">
              {fields.map((field) => (
                <div key={field}>
                  <dt>{labelOf(part, field)}</dt>
                  <dd>
                    {asText(words[field]!)}{typeof ours[field] === "number" && "%"}
                    {differs(field, draftOf(words)) && <p className="small"><State is="none" icon="pencil-simple">Changed</State> <span className="quiet">Ours: {asText(ours[field]!)}{typeof ours[field] === "number" && "%"}</span></p>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
      {asked && (
        <Ask title={`Go back to our wording for ${what}?`} yes="Use our wording" busy={back.busy} problem={back.problem} onYes={back.act} onNo={() => (setAsked(false), back.clear())}>
          <p>Your own words and numbers for {what} are deleted. You can't undo it.</p>
        </Ask>
      )}
    </details>
  );
}
