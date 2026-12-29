import { type FormEvent, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import type { ConfigLine, Rewards, SavedRewards, SegmentLine } from "../worker/contract";
import { CONFIG_LIMITS, MOST_SEGMENTS } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { Rules } from "./boards";
import { PublicCall } from "./keys";
import { useRows } from "./motion";
import { wrongName } from "./reward-kit";
import { type Draft, type ValueKind, draftOf, kindOfValue, readDraft } from "./setup-form";
import { Gone, SaveRow, arrive, keyOf } from "./shared";
import "./live.css";
import { SIGN } from "./signs";
import { useUnsaved } from "./unsaved";
import { Ask, Button, Code, Empty, Field, Fold, Go, Icon, Loaded, Page, Pick, Sign, When, Wrong, count, putIn, takeOut } from "./ui";

/* Live config: named values that a game reads when it starts. worker/app-object/config.ts keeps them. */

const FIND_FROM = 10; // A shorter list is read faster than a word is typed.
const KINDS: Record<ValueKind, string> = { flag: "On or off", number: "Number", text: "Text", json: "JSON" };
const LONG = 80;

const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const bytes = (values: ConfigLine[]) => values.reduce((sum, { value, for: by }) => sum + size(value) + (by ?? []).reduce((more, one) => more + size(one.value), 0), 0);

/** Who can read it stands beside the list and beside the form. */
const Open = () => (
  <div className="note">
    <Icon name="eye" />
    <p>Everyone can read these values, because the public key is in your game. Never put a secret, a password or a player's id or name in one.</p>
  </div>
);

/** A value as the game gets it. A long one opens. */
function Value({ of }: { of: { key: string; value: unknown } }) {
  const text = JSON.stringify(of.value);
  if (text.length <= LONG) return <code className="long">{text}</code>;
  return (
    <details>
      <summary><code className="long">{text.slice(0, LONG)}…</code></summary>
      <Code what={`the value of ${of.key}`} wrap>{JSON.stringify(of.value, null, 2)}</Code>
    </details>
  );
}

/** Who gets another value, the first match first. */
const ForSegments = ({ of, segments }: { of: ConfigLine; segments: SegmentLine[] }) =>
  of.for && (
    <ul className="config-for" aria-label="For player segments">
      {of.for.map(({ segment, value }) => (
        <li key={segment}><span className="quiet small long">{segments.find(({ key }) => key === segment)?.title ?? segment}</span> <Value of={{ key: `${of.key} for ${segment}`, value }} /></li>
      ))}
    </ul>
  );

/** The guide for agents has the same code, in worker/guide.ts. */
const sample = (values: ConfigLine[]) => (url: string) => {
  const one = values.find(({ value }) => typeof value !== "object" && JSON.stringify(value).length < 40);
  const [key, value] = one ? [one.key, one.value] : ["double_xp", false];
  return `const DEFAULTS = { ${JSON.stringify(key)}: ${JSON.stringify(value)} };

async function loadConfig() {
  try {
    const res = await fetch("${url}", { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(String(res.status));
    return { ...DEFAULTS, ...(await res.json()).values };
  } catch {
    return DEFAULTS; // Offline, or no response in 3 seconds.
  }
}`;
};

export function Config() {
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`, 30_000);
  const change = app.may.manage && app.status === "live";
  const values = setup.data?.config;
  return (
    <Page
      title="Live config"
      about="Named values that your game reads when it starts. Change one here, and players get it without a new build."
      action={
        !!values?.length && (
          <div className="row">
            <Go to="+tests" icon={SIGN.test}>A/B tests</Go>
            {change && values.length < CONFIG_LIMITS.values && <Go to="+new" icon="plus">New value</Go>}
          </div>
        )
      }
    >
      <Loaded from={setup} height="24rem">
        {({ config, segments }) => (
          <>
            {config.length ? (
              <>
                <Open />
                <List values={config} segments={segments} change={change} reload={setup.reload} />
              </>
            ) : (
              <Empty sign="config" title="No value yet">
                <p className="quiet">Use one for what you may want to change after your game is out, such as <code>double_xp</code> for a weekend or <code>enemy_speed</code>.</p>
                {change ? (
                  <>
                    <p className="quiet">Everyone can read the values, so they are no place for a secret.</p>
                    <div><Go to="+new" kind="main" icon="plus">New value</Go></div>
                  </>
                ) : (
                  <p className="quiet">{app.may.manage ? "This app takes no change now." : `An owner or an admin of ${app.workspace.name} can add one.`}</p>
                )}
              </Empty>
            )}
            {config.length > 0 && (
              <Fold title="How your game reads them">
                <p className="quiet">Build the defaults into your game, because a player can be offline when it starts. They stand in the first line of this code. A change can take up to half a minute to show.</p>
                <PublicCall end="config" lines={sample(config)} />
                <p className="quiet">This code gets the values for everyone. To get the ones for a player segment or an A/B test, add <code>/mine</code> to the address and send a player token. <a href="/docs/no-server#config">Values for some players</a></p>
              </Fold>
            )}
          </>
        )}
      </Loaded>
    </Page>
  );
}

function List({ values, segments, change, reload }: { values: ConfigLine[]; segments: SegmentLine[]; change: boolean; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const place = useLocation();
  const rows = useRows<HTMLTableSectionElement>();
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<ConfigLine>();
  const typed = text.trim().toLowerCase();
  const shown = values.filter(({ key, note }) => !typed || `${key} ${note ?? ""}`.toLowerCase().includes(typed));
  const remove = useAct(async ({ key }: ConfigLine) => {
    await api(`${at}/setup`, { method: "POST", body: { config: [{ key, value: null }], check: false } });
    await reload();
    setAsked(undefined);
  }, (_, { key }) => `The value ${key} is removed.`);
  return (
    <div className="stack">
      {(values.length > FIND_FROM || text) && <div className="sift"><Field label="Find a value" hideLabel placeholder="Key or note" type="search" autoComplete="off" spellCheck={false} value={text} onChange={setText} /></div>}
      <p className="sr" role="status">{typed && `${shown.length} of ${values.length} values fit`}</p>
      {shown.length ? (
        <table className="table config">
          <caption className="sr">Values of live config</caption>
          <thead>
            <tr>
              <th scope="col">Key</th>
              <th scope="col">Value</th>
              <th scope="col">Changed</th>
              {change && <th scope="col"><span className="sr">What you can do</span></th>}
            </tr>
          </thead>
          <tbody ref={rows}>
            {shown.map((one) => {
              const named = place.hash === `#config-${one.key}`;
              return (
                <tr key={one.key} id={`config-${one.key}`} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined}>
                  <td data-name="Key">
                    <div>
                      <b className="mono long">{one.key}</b>
                      {one.note && <p className="quiet small long">{one.note}</p>}
                    </div>
                  </td>
                  <td data-name="Value"><div className="stack tight"><Value of={one} /><ForSegments of={one} segments={segments} /></div></td>
                  <td data-name="Changed" className="quiet"><When time={one.changed_at} ahead={app.ahead} /></td>
                  {change && (
                    <td className="end">
                      <div className="row">
                        <Go to={one.key} kind="plain">Change<span className="sr"> {one.key}</span></Go>
                        <Button kind="danger" icon="trash" aria-label={`Remove ${one.key}`} onClick={() => setAsked(one)} />
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <Empty title="No value fits">
          <p className="quiet">We looked at the keys and the notes.</p>
          <div><Button onClick={() => (document.querySelector<HTMLElement>(".sift input[type=search]")?.focus(), setText(""))}>Show them all</Button></div>
        </Empty>
      )}
      <p className="quiet small">
        {count(values.length)} of {CONFIG_LIMITS.values} values, {(bytes(values) / 1024).toFixed(1)} of {CONFIG_LIMITS.together / 1024} KB. Notes are for your studio only, and your game never gets them.
        {values.length >= CONFIG_LIMITS.values && change && " For a new value, remove one first."}
        {!change && ` ${app.may.manage ? "This app takes no change now." : `An owner or an admin of ${app.workspace.name} can change them.`}`}
      </p>
      {asked && (
        <Ask sign="delete" title={`Remove ${asked.key}?`} yes="Remove the value" busy={remove.busy} problem={remove.problem} onYes={() => remove.act(asked)} onNo={() => (setAsked(undefined), remove.clear())}>
          <p>Games that read it use their own default from then on. A game without a default for it may fail.</p>
          <Value of={asked} />
        </Ask>
      )}
    </div>
  );
}

const None = (props: { title: string; text: string }) => <Gone {...props} to={`/app/${useApp().app.id}/config`} label="See the values" />;

export function EditValue() {
  const { key } = useParams();
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  if (!app.may.manage) return <None title="Live config" text={`Your role in ${app.workspace.name} does not allow you to change a value. Ask its owner or an admin.`} />;
  if (app.status !== "live") return <None title="Live config" text="This app takes no change now." />;
  return (
    <Loaded from={setup} height="60vh">
      {({ config, segments }) => {
        const old = config.find((one) => one.key === key);
        if (key && !old) return <None title="No value here" text="This app has none with that key. It may be removed." />;
        if (!key && config.length >= CONFIG_LIMITS.values) return <None title="Live config" text={`An app can have ${CONFIG_LIMITS.values} values. Remove one first.`} />;
        return <Form key={key ?? ""} old={old} values={config} segments={segments} />;
      }}
    </Loaded>
  );
}

const HINTS: Record<Exclude<ValueKind, "flag">, string> = {
  number: "Such as 3 or 1.25.",
  text: "What you write here is the whole text, without quotes around it.",
  json: "A list or an object, such as {\"easy\": 1, \"hard\": 2}.",
};

/** The field for a value of one type. */
export const ValueField = ({ label, hint = true, kind, draft, onChange }: { label: string; hint?: boolean; kind: ValueKind; draft: Draft; onChange: (draft: Draft) => void }) => {
  if (kind === "flag") return <Pick label={label} hint={hint && "Your game gets true or false."} value={draft.on ? "on" : "off"} onChange={(to) => onChange({ ...draft, on: to === "on" })} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} />;
  const read = readDraft(kind, draft);
  return <Field key={kind} label={label} hint={hint && HINTS[kind]} className="mono" autoComplete="off" {...(kind === "number" ? { inputMode: "text" as const } : { rows: kind === "json" ? 8 : 3 })} value={draft[kind]} onChange={(to) => onChange({ ...draft, [kind]: to })} wrong={"wrong" in read ? read.wrong : undefined} />;
};

type Other = { segment: string; draft: Draft };
/** Another value for the players of a segment. The order counts, so a line can go up. */
function Others({ list, kind, segments, onChange }: { list: Other[]; kind: ValueKind; segments: SegmentLine[]; onChange: (list: Other[]) => void }) {
  const { app } = useApp();
  const used = list.map(({ segment }) => segment);
  const free = segments.filter(({ key }) => !used.includes(key));
  const titleOf = (key: string) => segments.find((one) => one.key === key)?.title ?? key;
  const put = (i: number, part: Partial<Other>) => onChange(list.map((one, at) => (at === i ? { ...one, ...part } : one)));
  const up = (i: number) => onChange(list.map((one, at) => (at === i - 1 ? list[i]! : at === i ? list[i - 1]! : one)));
  /** The first line has no such button, so the keyboard would be lost. It goes on at the field of the line that moved. */
  const moveUp = (i: number, button: HTMLElement) => {
    const line = button.closest("[role=group]")!;
    flushSync(() => up(i));
    if (document.activeElement === document.body) line.querySelector<HTMLElement>("input:checked, input:not([type=radio]), textarea")?.focus();
  };
  return (
    <fieldset className="field">
      <legend>For player segments</legend>
      <p className="hint">
        {segments.length ? (
          <>Optional. Players in a segment can get another value. Your game reads these for its own player, <a href="/docs/no-server#config">as the docs show</a>. The call with the public key always gives the value above.{list.length > 1 && " A player who is in more than one gets the first that fits."}</>
        ) : (
          <>To give some players another value, <Link to={`/app/${app.id}/players/segments/+new`}>make a player segment</Link> first.</>
        )}
      </p>
      <div className="said">
        {list.map((one, i) => (
          <div key={keyOf(one)} className="stack" role="group" aria-label={`Value for ${titleOf(one.segment)}`}>
            <Pick label="Players in this segment" value={one.segment} onChange={(segment) => put(i, { segment })} options={segments.filter(({ key }) => key === one.segment || !used.includes(key)).map(({ key, title, off }) => ({ value: key, label: off ? `${title} (off)` : title }))} />
            <ValueField label="Get this value" hint={false} kind={kind} draft={one.draft} onChange={(draft) => put(i, { draft })} />
            <div className="row">
              {i > 0 && <Button icon="arrow-up" aria-label={`Move the value for ${titleOf(one.segment)} up`} onClick={(e) => moveUp(i, e.currentTarget)}>Move up</Button>}
              <Button kind="plain" icon="trash" aria-label={`Remove the value for ${titleOf(one.segment)}`} onClick={(e) => takeOut(e.currentTarget, () => onChange(list.filter((_, at) => at !== i)))}>Remove</Button>
            </div>
          </div>
        ))}
      </div>
      {free.length > 0 && list.length < MOST_SEGMENTS && <div><Button icon="plus" data-add="" onClick={() => putIn(() => onChange([...list, { segment: free[0]!.key, draft: draftOf() }]))}>Add a value for a segment</Button></div>}
    </fieldset>
  );
}

function Form({ old, values, segments }: { old?: ConfigLine; values: ConfigLine[]; segments: SegmentLine[] }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const [name, setName] = useState("");
  // Every value of the form is of one type. JSON holds any, for values that came over the API with several.
  const [was] = useState<ValueKind>(() => (!old ? "flag" : old.for?.some(({ value }) => kindOfValue(value) !== kindOfValue(old.value)) ? "json" : kindOfValue(old.value)));
  const [kind, setKind] = useState(was);
  const [draft, setDraft] = useState(() => draftOf(old?.value, was));
  const [others, setOthers] = useState<Other[]>(() => (old?.for ?? []).map(({ segment, value }) => ({ segment, draft: draftOf(value, was) })));
  const [note, setNote] = useState(old?.note ?? "");
  const key = old?.key ?? name.trim();
  const typed = JSON.stringify([name, kind, draft, others, note]);
  const [start] = useState(typed);
  useUnsaved(typed !== start);
  const taken = !old && values.some((one) => one.key === key);
  const read = readDraft(kind, draft);
  const readOthers = others.map(({ segment, draft }) => ({ segment, ...readDraft(kind, draft) }));
  const by = readOthers.flatMap((one) => ("value" in one ? [{ segment: one.segment, value: one.value }] : []));
  const wrongKey = taken ? "This app has a value with that key. Change that one, or write another key." : wrongName(key);
  const wrongNote = note.trim().length > CONFIG_LIMITS.note ? `A note can have ${CONFIG_LIMITS.note} characters.` : undefined;
  const item = key && !wrongKey && !wrongNote && "value" in read && by.length === others.length ? { key, value: read.value, note: note.trim() || null, for: by.length ? by : null } : null;
  const same = !!old && !!item && JSON.stringify(item.value) === JSON.stringify(old.value) && item.note === old.note && JSON.stringify(item.for) === JSON.stringify(old.for);
  // The server says what changes, so that this page and the engine cannot disagree.
  const { said, wrong } = useCheck<SavedRewards>(`${at}/setup`, item && !same ? JSON.stringify({ config: [item], check: true }) : "");
  const reads = said?.config?.[0]?.reads;
  const lacks = item ? "" : !key ? "Add a key." : !wrongKey && !wrongNote && [read, ...readOthers].some((one) => !("value" in one) && !one.wrong) ? "Write the value." : "One field is not right yet.";
  const refused = item && !same ? wrong : undefined;
  const back = `/app/${app.id}/config`;
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { config: [item], check: false } });
    go(`${back}#config-${key}`);
  }, () => (old ? (JSON.stringify([item!.value, item!.for]) === JSON.stringify([old.value, old.for]) ? `The note of ${key} is saved.` : `Games get the new value of ${key} from now on.`) : `The value ${key} is made. Your game can read it now.`));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (item && !same && !refused) save.act();
  };
  return (
    <Page logo={<Sign of="config" />} title={old ? `Change ${old.key}` : "New value"}>
      <form className="sheet" onSubmit={submit}>
        <div className="stack wide">
          <Open />
          {!old && <Field label="Key" hint="Your game finds the value by this name, such as double_xp. It cannot change later." className="mono" value={name} onChange={setName} maxLength={32} required autoComplete="off" spellCheck={false} wrong={wrongKey} />}
          <Pick label="Type" value={kind} onChange={setKind} options={(Object.keys(KINDS) as ValueKind[]).map((value) => ({ value, label: KINDS[value] }))} />
          <ValueField label="Value" kind={kind} draft={draft} onChange={setDraft} />
          <Others list={others} kind={kind} segments={segments} onChange={setOthers} />
          <Field label="Note" hint="Optional. For your studio only: your game never gets it." value={note} onChange={setNote} maxLength={CONFIG_LIMITS.note} autoComplete="off" wrong={wrongNote} />
        </div>
        <aside className="reads">
          <h2>What changes</h2>
          <div aria-live="polite">{refused ? <Wrong>{refused}</Wrong> : same ? <p className="quiet">Nothing yet.</p> : item && reads ? <Rules reads={reads} /> : <p className="quiet">{lacks}</p>}</div>
          <SaveRow save={save} disabled={!item || same || !!refused} back={back}>{old ? "Save the value" : "Make the value"}</SaveRow>
        </aside>
      </form>
    </Page>
  );
}
