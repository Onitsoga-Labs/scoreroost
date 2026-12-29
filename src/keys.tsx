import { useLayoutEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import type { AppInfo, KeyLine, KeyUses, PublicKeyLine, SigningKeyLine, SigningKeys as Signing } from "../worker/contract";
import { MOST_KEYS, MOST_PUBLIC_KEYS, SIGNING_KEYS } from "../worker/numbers";
import { Sample, SendAction, troubleOf, useApp, useFirst } from "./app";
import { api, useAct, useData } from "./api";
import { Shell, keyLine } from "./first";
import { KeyHint, START, makeKey, newKey } from "./make-key";
import type { Thing } from "./signs";
import "./live.css";
import { Webhooks } from "./webhooks";
import type { SecretKind } from "../worker/which-key";
import { Ask, Button, Code, Empty, Field, Fold, Fresh, Go, Icon, Id, Loaded, Page, Part, Pick, Signed, State, Views, When, Wrong, count, focusIt, useNextLine } from "./ui";
import { APP_VIEWS } from "./views";

/** What a secret key opens, in the order of the choice. worker/which-key.ts has each call. */
const OPENS: { value: SecretKind; sign: Thing; label: string; about: string }[] = [
  { value: "full", sign: "key", label: "Everything", about: "Sends, reads, changes the setup and deletes. For a server that you trust with the whole app." },
  { value: "send", sign: "sendKey", label: "Sending only", about: "Events, feedback from players, player tokens and score cards. It can change or remove a player's public name, and it sees that player's progress. It can't list players, change the setup or delete a player." },
  { value: "read", sign: "readKey", label: "Reading only", about: "Boards, players and their progress, saves and messages. It can't change anything." },
];
const opens = (kind: SecretKind) => OPENS.find(({ value }) => value === kind)!;
/** What a key is for, with its sign, in a list of keys. */
export const KeyFor = ({ kind }: { kind: SecretKind }) => <Signed of={opens(kind).sign}>{opens(kind).label}</Signed>;
/** What stands after the # of the address: the first 12 characters of a secret key, or a whole one that must go from there at once. */
export function keyIn(hash: string) {
  const text = hash.replace(/^#/, "");
  return text.startsWith("sr_sk_") ? { prefix: text.slice(0, START), whole: text.length > START } : undefined;
}

/** What the webhooks do not get through, for the views that are not theirs. */
export function hookTrouble(hooks: AppInfo["hooks"]) {
  const { failing, stopped } = troubleOf(hooks);
  const webhooks = (n: number) => `${n} ${n === 1 ? "webhook" : "webhooks"}`;
  const text = [failing.length && `${webhooks(failing.length)} ${failing.length === 1 ? "does" : "do"} not arrive`, stopped.length && `${webhooks(stopped.length)} turned off by us`].filter(Boolean).join(", ");
  return text ? { text, is: stopped.length ? "bad" : "warn" } : undefined;
}

/** A secret key that was just made. `old_stops` comes with a rotation: when the old one stops, or null when it has stopped. */
type Made = { name: string; key: string; kind: SecretKind; old_stops?: number | null };

export function Keys() {
  const { app } = useApp();
  const { pathname } = useLocation();
  const base = `/app/${app.id}/keys`;
  // Null once the person has it. Until then it is only here, over all views, so no look at another one loses it.
  const [made, setMade] = useState<Made | null>();
  const trouble = !pathname.endsWith("/webhooks") && hookTrouble(app.hooks);
  return (
    <Page title="Keys and webhooks" about={app.may.manage ? undefined : `An owner or an admin of ${app.workspace.name} can make, change and stop keys and webhooks.`}>
      {made && <NewKey made={made} onDone={() => setMade(null)} />}
      {trouble && (
        <div className={`note ${trouble.is}`}>
          <Icon name="warning-circle" />
          <p>{trouble.text}. <Link to={`${base}/webhooks`} state={{ view: true }}>See the webhooks</Link></p>
        </div>
      )}
      <Views label="Keys and webhooks" base={base} views={APP_VIEWS.keys} show={{
        "": () => <SecretKeys made={made} onMade={setMade} />,
        public: () => <PublicKeys />,
        signing: () => <SigningKeys />,
        webhooks: () => <Webhooks />,
      }} />
    </Page>
  );
}

const COUNTED = { reads: "Reads", lists: "Lists", writes: "Writes", deletions: "Deletions", refused: "Refused" } as const;
const FEW = 30;
/** What each secret key did, so that somebody whose key leaked can say what it opened. Read only when it is opened. */
function KeyUse() {
  const { app, at } = useApp();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const use = useData<KeyUses>(open ? `${at}/keys/use` : null);
  const nameOf = (start: string) => app.keys.find(({ prefix }) => prefix === start)?.name;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>What each key did</summary>
      {open && (
        <Loaded from={use} height="8rem">
          {({ days }) =>
            days.length ? (
              <div className="stack">
                <p className="quiet small">Calls by day in UTC, for 90 days. If a key leaked, this says what it was used for. Refused calls are those that the key isn't for.</p>
                <table className="table">
                  <thead>
                    <tr><th scope="col">Day</th><th scope="col">Key</th>{Object.values(COUNTED).map((word) => <th key={word} scope="col" className="n">{word}</th>)}</tr>
                  </thead>
                  <tbody>
                    {(all ? days : days.slice(0, FEW)).map((line) => (
                      <tr key={`${line.day} ${line.key}`}>
                        <td data-name="Day" className="mono">{line.day}</td>
                        <td data-name="Key">{nameOf(line.key) ? <span className="long">{nameOf(line.key)}</span> : <code>{line.key}</code>}</td>
                        {(Object.keys(COUNTED) as (keyof typeof COUNTED)[]).map((kind) => <td key={kind} data-name={COUNTED[kind]} className="n">{count(line[kind])}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!all && days.length > FEW && <div><Button onClick={() => setAll(true)}>Show {count(days.length - FEW)} more</Button></div>}
              </div>
            ) : (
              <p className="quiet">No secret key made a call in the last 90 days.</p>
            )
          }
        </Loaded>
      )}
    </details>
  );
}

/** A new key at work: a line that sets it, and one call that it may make. */
export function TryKey({ value, kind }: { value: string; kind: SecretKind }) {
  const first = useFirst();
  const [windows, setWindows] = useState(false);
  const url = `${location.origin}/v1/boards`;
  return (
    <>
      <h3>Try it in a terminal</h3>
      <Shell windows={windows} onChange={setWindows} />
      <Code what="the line with the key" wrap>{keyLine(value, windows)}</Code>
      <p className="quiet small">A terminal can keep this line in its history.</p>
      {kind === "read" ? (
        <>
          <p>This call lists the app's boards.</p>
          <Code what="the call">{windows ? `Invoke-RestMethod ${url} \`\n  -Headers @{ Authorization = "Bearer $env:SCOREROOST_KEY" }` : `curl ${url} \\\n  -H "Authorization: Bearer $SCOREROOST_KEY"`}</Code>
        </>
      ) : first.board || first.action ? (
        <>
          <p>This call sends one event, and it counts.</p>
          {first.board ? <Sample board={first.board} windows={windows} /> : <SendAction action={first.action!} windows={windows} />}
        </>
      ) : null}
    </>
  );
}

/** The new secret, shown once. */
function NewKey({ made, onDone }: { made: Made; onDone: () => void }) {
  return (
    <Fresh sign="key" title={made.old_stops !== undefined ? `Copy the new “${made.name}” now` : `Copy “${made.name}” now`} onDone={onDone}>
      {made.old_stops !== undefined && <p><b>{made.old_stops ? <>The old one stops <When time={made.old_stops} />.</> : "The old one is refused from now on."}</b></p>}
      {made.kind !== "full" && <p><b>{made.kind === "send" ? "This key only sends." : "This key only reads."}</b> {opens(made.kind).about}</p>}
      <p>We keep its first 12 characters and a hash, so nobody can show it again. Put it where your server keeps its secrets.</p>
      <Code what="the key" wrap>{made.key}</Code>
      <TryKey value={made.key} kind={made.kind} />
    </Fresh>
  );
}

const MOST_NAME = 60;
function SecretKeys({ made, onMade }: { made?: Made | null; onMade: (made: Made) => void }) {
  const { app, at, reload } = useApp();
  const { manage, clear } = app.may;
  const [name, setName] = useState("");
  const [kind, setKind] = useState<SecretKind>("full");
  const [asked, setAsked] = useState<KeyLine>();
  const [turn, setTurn] = useState<{ old: KeyLine; next: Awaited<ReturnType<typeof makeKey>> }>(); // The new key is made once, so that a second try after a lost answer sends the same one.
  const [stops, setStops] = useState<"now" | "day">("now");
  const make = useAct(async () => {
    const made = await newKey(at, name.trim(), kind);
    onMade(made);
    setName("");
    setKind("full");
    reload();
    return made;
  }, ({ name }) => `The secret key “${name}” is made.`);
  const stop = useAct(async ({ name, prefix }: KeyLine) => {
    await api(`${at}/keys/revoke`, { method: "POST", body: { name, prefix } });
    await reload();
    setAsked(undefined);
  }, (_, { name, revoked }) => (revoked ? `The old “${name}” is stopped.` : `“${name}” is stopped. Servers that use it are refused.`));
  const rotate = useAct(async ({ old: { name, prefix, kind }, next }: NonNullable<typeof turn>) => {
    const { old_stops } = await api<{ old_stops: number | null }>(`${at}/keys/rotate`, { method: "POST", body: { name, prefix, new_prefix: next.prefix, hash: next.hash, overlap: stops === "day" } });
    setTurn(undefined);
    onMade({ name, key: next.key, kind, old_stops });
    reload();
    return old_stops;
  }, (stops, { old }) => `“${old.name}” has a new secret. ${stops ? "The old one works for 24 more hours." : "The old one is refused."}`);
  const place = ({ name }: KeyLine) => app.keys.findIndex((key) => key.name === name); // A rotated key stays where it was, and its old one comes after it.
  const live = app.keys.filter(({ works }) => works).sort((a, b) => place(a) - place(b) || b.created - a.created);
  const old = app.keys.filter(({ works }) => !works);
  const unsure = rotate.problem?.code === "offline" || rotate.problem?.code === "internal" || rotate.problem?.code === "busy"; // No answer came, so the key may have changed.
  const taken = live.some((key) => key.name === name.trim());
  return (
    <Part alone sign="key" title="Secret keys">
      <p className="quiet">Your game's server signs in with a secret key. No server? Use a <Link to={`/app/${app.id}/keys/public`} state={{ view: true }}>public key</Link> in the game, and never a secret key, because anyone can read it there. Use one for each place, so that you can stop one without the others. An app can have up to {MOST_KEYS}.</p>
      <Pointed onStop={clear ? setAsked : undefined} />
      {live.length ? (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">For</th>
              <th scope="col">Starts with</th>
              <th scope="col">State</th>
              <th scope="col">Made</th>
              <th scope="col">Last used</th>
              {clear && <th scope="col"><span className="sr">Rotate or stop</span></th>}
            </tr>
          </thead>
          <tbody>
            {live.map((key) => (
              <tr key={`${key.prefix} ${key.name}`}>
                <td data-name="Name"><div><b className="long">{key.name}</b>{key.made_by && <p className="quiet small">Made by <span className="long">{key.made_by}</span></p>}<KeyHint of={key} /></div></td>
                <td data-name="For"><KeyFor kind={key.kind} /></td>
                <td data-name="Starts with"><code>{key.prefix}</code></td>
                <td data-name="State">{key.revoked ? <State is="warn">old, stops <When time={key.revoked} /></State> : <State is="good">works</State>}</td>
                <td data-name="Made"><When time={key.created} /></td>
                <td data-name="Last used"><When time={key.last_used} /></td>
                {clear && (
                  <td className="end">
                    <div className="row">
                      {manage && !key.revoked && <Button icon="arrows-clockwise" aria-label={`Rotate ${key.name}`} disabled={!!made || make.busy} onClick={async () => (rotate.clear(), setStops("now"), setTurn({ old: key, next: await makeKey() }))}>Rotate</Button>}
                      <Button kind="danger" icon="prohibit" aria-label={`Stop ${key.revoked ? "the old " : ""}${key.name}`} onClick={() => setAsked(key)}>Stop</Button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty title={old.length ? "No secret key works" : "No secret key yet"}>
          <p className="quiet">Without one, no server can send a result to this app.</p>
        </Empty>
      )}
      {manage && !made && (
        <Fold icon="key" title="New secret key" open={!live.length || made === null}>
          <form className="stack" onSubmit={(e) => (e.preventDefault(), name.trim() && !taken && make.act())}>
            <Field label="Name of a new secret key" hint="Say where it is used, such as “live server”." value={name} onChange={setName} maxLength={MOST_NAME} autoComplete="off" autoFocus={made === null} wrong={taken ? "A live key has that name. For a new secret under the same name, rotate it." : undefined} />
            <Pick label="What it is for" hint="You can't change this later. Choose the least that the server needs, so a leaked key opens less." value={kind} onChange={setKind} options={OPENS} />
            {make.problem && <Wrong>{make.problem.message}</Wrong>}
            <div><Button type="submit" kind="main" icon="key" {...make.button} disabled={!name.trim() || taken}>Make a secret key</Button></div>
          </form>
        </Fold>
      )}
      {old.length > 0 && (
        <Fold title={`${old.length} stopped ${old.length === 1 ? "key" : "keys"}`}>
          <ul className="holds">
            {old.map((key) => (
              <li key={`${key.prefix} ${key.name}`}>
                <div className="stack tight">
                  <div className="row"><h3 className="long">{key.name}</h3><span className="quiet small"><KeyFor kind={key.kind} /></span></div>
                  <p className="quiet small"><code>{key.prefix}</code>, made <When time={key.created} />{key.made_by && ` by ${key.made_by}`}, last used <When time={key.last_used} />, stopped <When time={key.revoked} /></p>
                </div>
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {app.keys.length > 0 && <KeyUse />}
      {!turn && rotate.problem && <Wrong>{rotate.problem.message}{unsure && " The key may have changed. If its row is new, rotate it again, because nobody has its secret."}</Wrong>}
      <div className="note">
        <Icon name="key" />
        <p>A key for everything can read, change and delete all of this app. If any secret key shows up in a chat, a log or a commit, rotate it, and let the old one stop right away.</p>
      </div>
      {turn && (
        <Ask sign="again" title={`Rotate “${turn.old.name}”?`} yes="Rotate the key" calm={stops === "day"} busy={rotate.busy} problem={rotate.problem} onYes={() => rotate.act(turn)} onNo={() => (setTurn(undefined), rotate.problem && reload(), rotate.clear())}>
          <p>It keeps its name and what it is for ({opens(turn.old.kind).label.toLowerCase()}). It gets a new secret, which you see once. The old one was last used: <When time={turn.old.last_used} />.</p>
          <Pick label="The old one stops" value={stops} onChange={setStops} options={[
            { value: "now", label: "Right away", about: "A server that still has it is refused until it gets the new one." },
            { value: "day", label: "In 24 hours", about: "Both work until then, so your game goes on while you change the server." },
          ]} />
          {unsure && <p><b>It may have gone through.</b> Try again before you leave, or the new secret is lost.</p>}
        </Ask>
      )}
      {asked && (
        <Ask sign="stop" title={asked.revoked ? `Stop the old “${asked.name}” now?` : `Stop “${asked.name}”?`} yes="Stop the key" busy={stop.busy} problem={stop.problem} onYes={() => stop.act(asked)} onNo={() => (setAsked(undefined), stop.clear())}>
          <p>Every server that uses it is refused from its next request on. A stopped key cannot start again.{asked.revoked && " The new one goes on."}</p>
          <p className="quiet">It starts with <code>{asked.prefix}</code>. Last used: <When time={asked.last_used} />.</p>
        </Ask>
      )}
    </Part>
  );
}

/** The key that the address names by its first 12 characters, such as one that a scan of a commit found. A whole key never stays in an address. */
function Pointed({ onStop }: { onStop?: (key: KeyLine) => void }) {
  const { app } = useApp();
  const { hash, pathname, search } = useLocation();
  const go = useNavigate();
  const [leaked, setLeaked] = useState<string>();
  const inIt = keyIn(hash);
  useLayoutEffect(() => {
    if (!inIt) return;
    setLeaked(inIt.whole ? inIt.prefix : undefined);
    if (inIt.whole) go(pathname + search, { replace: true });
  }, [hash]);
  const prefix = inIt?.prefix ?? leaked;
  if (!prefix) return null;
  const key = app.keys.find((one) => one.prefix === prefix);
  return (
    <section className={`pointed ${leaked ? "bad" : ""}`} aria-label={`The key that starts with ${prefix}`} tabIndex={-1} ref={focusIt} key={prefix}>
      {leaked && <p><b>That address held a whole secret key.</b> We took it out, and your browser may still have it in its history. {key?.works ? "Stop this key and make a new one." : ""}</p>}
      {key ? (
        <div className="row apart">
          <div className="stack tight">
            <div className="row"><h3 className="long">{key.name}</h3><span className="quiet"><KeyFor kind={key.kind} /></span></div>
            <p className="quiet"><code>{key.prefix}</code>, made <When time={key.created} />, last used <When time={key.last_used} /></p>
          </div>
          {!key.works ? <State is="none">stopped <When time={key.revoked} /></State> : onStop ? <Button kind="danger sure" onClick={() => onStop(key)}>Stop this key</Button> : <p className="quiet">An owner or an admin of {app.workspace.name} can stop it.</p>}
        </div>
      ) : (
        <p>No key of this app starts with <code>{prefix}</code>. It may belong to another app.</p>
      )}
    </section>
  );
}

/** The address of a public read, with a public key of this app in it. */
export function PublicCall({ end, lines }: { end: "config" | "counters" | "crashes"; lines?: (url: string) => string }) {
  const { app, at } = useApp();
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  return (
    <Loaded from={keys} height="5rem">
      {({ keys }) => {
        const key = keys.find(({ revoked }) => revoked === null)?.key;
        const url = `${location.origin}/v1/public/${key ?? "PUBLIC_KEY"}/${end}`;
        return (
          <div className="stack tight">
            <Code what={lines ? "the code" : "the address"} wrap>{lines ? lines(url) : url}</Code>
            {key ? (
              <p className="quiet small">A web page can call it if its address is on the list of the public key. <Link to={`/app/${app.id}/keys/public`}>See the public keys</Link></p>
            ) : (
              <p className="small">This app has no public key yet. <Link to={`/app/${app.id}/keys/public`}>{app.may.manage ? "Make a public key" : "See the keys"}</Link></p>
            )}
          </div>
        );
      }}
    </Loaded>
  );
}

const MOST_SITES = 10;
/** One website on each line. A slash at the end is what the address bar gives, so it is taken off. */
const sitesIn = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean).map((site) => site.replace(/^(https?:\/\/[^/]+)\/$/i, "$1").toLowerCase()))];
const wrongSites = (text: string) => (sitesIn(text).length > MOST_SITES ? `A key can have ${MOST_SITES} websites at most.` : undefined);
const Sites = ({ value, onChange, wrong }: { value: string; onChange: (text: string) => void; wrong?: string }) => (
  <Field label="Websites that may use it" hint="One on each line, such as https://game.example. For your own computer, http://localhost:5173 works too. With no website here, no web page can use the key. Phone games and servers still can." className="mono" rows={3} value={value} onChange={onChange} wrong={wrong ?? wrongSites(value)} />
);

function PublicKeys() {
  const { app, at } = useApp();
  const { manage, clear } = app.may;
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  const [name, setName] = useState("");
  const [sites, setSites] = useState("");
  const [asked, setAsked] = useState<{ key: PublicKeyLine; change: boolean }>();
  const [changed, setChanged] = useState("");
  const make = useAct(async () => {
    await api(`${at}/public-keys`, { method: "POST", body: { name: name.trim(), origins: sitesIn(sites) } });
    setName("");
    setSites("");
    await keys.reload();
  }, "The public key is made. You can copy it from the list.");
  const change = useAct(async ({ key }: PublicKeyLine) => {
    await api(`${at}/public-keys`, { method: "PATCH", body: { key, origins: sitesIn(changed) } });
    await keys.reload();
    setAsked(undefined);
  }, (_, { name }) => `The websites of “${name}” are saved.`);
  const stop = useAct(async ({ key }: PublicKeyLine) => {
    await api(`${at}/public-keys/revoke`, { method: "POST", body: { key } });
    await keys.reload();
    setAsked(undefined);
  }, (_, { name }) => `“${name}” is stopped. Games with it are refused.`);
  const close = () => (setAsked(undefined), change.clear(), stop.clear());
  return (
    <Part alone sign="key" title="Public keys">
      <p className="quiet">A web page or a phone game reads your public boards with a public key. It is no secret, so it can stand in your code. An app can have up to {MOST_PUBLIC_KEYS} public keys.</p>
      {!app.boards.some((board) => board.public) && <p className="quiet">No board of this app is public yet, so your game can't read one with a public key. <Link to={`/app/${app.id}/boards`}>Choose a board</Link></p>}
      <Loaded from={keys} height="8rem">
        {({ keys }) => {
          const [live, old] = [keys.filter(({ revoked }) => revoked === null), keys.filter(({ revoked }) => revoked !== null)];
          const lines = (some: PublicKeyLine[]) => (
            <ul className="holds">
              {some.map((line) => (
                <li key={line.key}>
                  <div className="stack tight">
                    <div className="row">
                      <h3>{line.name}</h3>
                      {line.revoked === null ? <State is="good">works</State> : <State is="none">stopped</State>}
                      <span className="quiet small">made <When time={line.created} /></span>
                    </div>
                    {line.revoked === null ? <Id what={`the public key ${line.name}`}>{line.key}</Id> : <code className="long quiet">{line.key}</code>}
                    <p className="quiet small long">{line.origins.length ? <>Websites: <span className="mono">{line.origins.join(", ")}</span></> : "No website. Phone games and servers can use it."}</p>
                  </div>
                  {clear && line.revoked === null && (
                    <div className="row">
                      {manage && <Button aria-label={`Change the websites of ${line.name}`} onClick={() => (setChanged(line.origins.join("\n")), setAsked({ key: line, change: true }))}>Change websites</Button>}
                      <Button kind="danger" icon="prohibit" aria-label={`Stop ${line.name}`} onClick={() => setAsked({ key: line, change: false })}>Stop</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          );
          return (
            <>
              {live.length ? (
                lines(live)
              ) : (
                <Empty title={old.length ? "No public key works" : "No public key yet"}>
                  <p className="quiet">You need one only when a game reads a board, or sends scores, without your server between.</p>
                </Empty>
              )}
              {old.length > 0 && <Fold title={`${old.length} stopped public ${old.length === 1 ? "key" : "keys"}`}>{lines(old)}</Fold>}
            </>
          );
        }}
      </Loaded>
      {manage && (
        <Fold icon="key" title="New public key" open={!!keys.data && !keys.data.keys.some(({ revoked }) => revoked === null)}>
          <form className="stack" onSubmit={(e) => (e.preventDefault(), name.trim() && !wrongSites(sites) && make.act())}>
            <Field label="Name of a new public key" hint="Say where it is used, such as “website”." value={name} onChange={setName} maxLength={60} autoComplete="off" />
            <Sites value={sites} onChange={setSites} />
            {make.problem && <Wrong>{make.problem.message}</Wrong>}
            <div>
              <Button type="submit" icon="key" {...make.button} disabled={!name.trim() || !!wrongSites(sites)}>Make a public key</Button>
            </div>
          </form>
        </Fold>
      )}
      <Fold title="What else a public key does">
        <p className="quiet">To show a player their own place, your server makes a player token for them with a secret key.</p>
        <p className="quiet">A public key can also send scores and actions, but only for boards, streaks and achievements that you mark for it. Players can fake those.</p>
        <p className="quiet">Your game can also let players sign in with Google, Apple, Game Center, Google Play Games or Steam. {manage ? <Link to={`/app/s/${encodeURIComponent(app.workspace.id)}/settings/sign-in`}>Add the ids in the studio settings</Link> : "An owner or an admin adds the ids in the studio settings."}</p>
        <p className="quiet">With <Link to={`/app/${app.id}/settings/players#online`}>online status</Link> on, your game also connects with a public key, and anyone who has the key can read how many players are online.</p>
      </Fold>
      {asked?.change && (
        <Ask title={`Websites of “${asked.key.name}”`} calm yes="Save the websites" disabled={!!wrongSites(changed)} busy={change.busy} problem={change.problem} onYes={() => change.act(asked.key)} onNo={close}>
          <Sites value={changed} onChange={setChanged} />
          <p className="quiet small">If online status is on, players who are online with this key go offline until their game connects again.</p>
        </Ask>
      )}
      {asked && !asked.change && (
        <Ask sign="stop" title={`Stop “${asked.key.name}”?`} yes="Stop the key" busy={stop.busy} problem={stop.problem} onYes={() => stop.act(asked.key)} onNo={close}>
          <p>Every game and website that uses it can no longer read your boards or send scores. Players who are online with it go offline. A stopped key cannot start again.</p>
        </Ask>
      )}
    </Part>
  );
}

/** The keys that a game signs its scores with. The list has numbers only. A key is asked for by itself, and is only in this part of the page until it is hidden. */
export function SigningKeys() {
  const { app, at } = useApp();
  const { manage, clear } = app.may;
  const live = app.status === "live";
  const keys = useData<Signing>(`${at}/signing-keys`);
  const [shown, setShown] = useState<Record<number, string>>({});
  const [on, setOn] = useState<number>(); // The version that the last "Show" was about.
  const [asked, setAsked] = useState<SigningKeyLine>();
  const post = <T,>(path: string, body: object) => api<T>(`${at}/signing-keys${path}`, { method: "POST", body });
  const hide = (version: number) => setShown(({ [version]: _, ...rest }) => rest);
  const make = useAct(async () => {
    next.from(keys.data!.keys.length); // The last key that fits takes this button away, and the keyboard goes to its line.
    const { version } = await post<SigningKeyLine>("", {});
    await keys.reload();
    return version;
  }, (version) => `Signing key ${version} is made.${version > 1 ? " The older ones still work." : ""}`);
  const show = useAct(async (version: number) => {
    setOn(version);
    const { key } = await post<{ key: string }>("/show", { version });
    setShown((all) => ({ ...all, [version]: key }));
  }, null);
  const end = useAct(async ({ version }: SigningKeyLine) => {
    next.from(keys.data!.keys.findIndex((one) => one.version === version));
    await post("/end", { version });
    hide(version);
    await keys.reload();
    setAsked(undefined);
  }, (_, { version }) => `Signing key ${version} is ended.`);
  const next = useNextLine("signing-keys", make.busy || end.busy);
  const open = app.boards.filter(({ unchecked, archived }) => unchecked && !archived);
  const signed = open.filter((board) => board.signed);
  // Most apps have no use for it.
  const idle = !open.length && keys.data?.keys.length === 0;
  return (
    <Part alone id="signing-keys" sign="signingKey" title="Signing keys">
      {idle ? (
        <Empty sign="signingKey" title="Nothing to sign yet">
          <p className="quiet">A game that sends its own scores can sign them, so that a request somebody edited is refused. First mark a board for that, in its settings.</p>
          <Go to={`/app/${app.id}/boards`}>Choose a board</Go>
        </Empty>
      ) : (
        <>
          <p className="quiet">Your game signs its scores with a signing key, so a request that somebody edited is refused. The key is built into the game, so somebody who takes the game apart can still find it. <a href="/docs/no-server#signed">How to sign a score</a></p>
          <p className="quiet">{signed.length ? <>These boards need a signature: {signed.map(({ key, title }, i) => <span key={key}>{i > 0 && ", "}<Link to={`/app/${app.id}/boards/${key}`}>{title}</Link></span>)}.</> : "No board needs a signature yet. You turn it on in the settings of a board, under “Who sends the scores”."}</p>
          <Loaded from={keys} height="6rem">
            {({ keys }) => (
              <>
                {keys.length ? (
                  <ul className="holds" ref={next.list}>
                    {keys.map((line) => {
                      const { version, made } = line;
                      const key = shown[version];
                      return (
                        <li key={version}>
                          <div className="stack tight">
                            <div className="row"><h3>Signing key {version}</h3><span className="quiet small">made <When time={made} /></span></div>
                          </div>
                          {clear && (
                            <div className="row">
                              {key ? (
                                <Button onClick={() => hide(version)}>Hide<span className="sr"> signing key {version}</span></Button>
                              ) : (
                                <Button icon="eye" busy={show.busy && on === version} failed={!!show.problem && on === version} disabled={show.busy && on !== version} onClick={() => show.act(version)}>Show<span className="sr"> signing key {version}</span></Button>
                              )}
                              <Button kind="danger" icon="prohibit" onClick={() => (end.clear(), setAsked(line))}>End<span className="sr"> signing key {version}</span></Button>
                            </div>
                          )}
                          {key && <Code what={`signing key ${version}`} wrap>{key}</Code>}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="quiet">No signing key yet. The first board that needs a signature makes one, or you make it here and build it into your game first.</p>
                )}
                {show.problem && <Wrong>{show.problem.message}</Wrong>}
                {!clear && <p className="quiet small">An owner or an admin of {app.workspace.name} can see the keys.</p>}
                {manage && live && (
                  keys.length >= SIGNING_KEYS ? (
                    <p className="quiet small">{SIGNING_KEYS} signing keys can work at once. End one to make another.</p>
                  ) : (
                    <>
                      <div><Button icon="key" {...make.button} onClick={() => make.act()}>Make a signing key</Button></div>
                      {keys.length > 0 && <Fold title="How to replace a key"><p className="quiet small">A new key ends no old one. Build the new one into your next release, and end the old one when few players still have the old build.</p></Fold>}
                    </>
                  )
                )}
                {make.problem && <Wrong>{make.problem.message}</Wrong>}
              </>
            )}
          </Loaded>
          {asked && (
            <Ask sign="stop" title={`End signing key ${asked.version}?`} yes="End the key" busy={end.busy} problem={end.problem} onYes={() => end.act(asked)} onNo={() => setAsked(undefined)}>
              <p>{signed.length ? "Every build of your game that signs with it can't send scores to boards that need a signature any more." : "No board needs a signature now. If you turn it on later, builds that sign with this key can't send scores there."} An ended key can't come back.</p>
              <p className="quiet">It was made <When time={asked.made} />.</p>
            </Ask>
          )}
        </>
      )}
    </Part>
  );
}
