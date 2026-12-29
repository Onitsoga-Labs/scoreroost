import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { PlayerAccounts as Accounts, Rewards } from "../worker/contract";
import { PRODUCTS } from "../worker/guard-words";
import { plain } from "../worker/listing-words";
import { LOOKS } from "../worker/looks";
import { PLAY_WORDS } from "../worker/play-words";
import { MAIL_SAYS, MOST_RETURNS, OWN_WORDS, SIGNED_IN_DAYS, SIGN_IN_ID, mayReturn } from "../worker/sign-in-words";
import { api, useAct, useCheck, useData } from "./api";
import { useApp } from "./app";
import { useRows } from "./motion";
import { linesOf } from "./blocked-names";
import { Turn } from "./player-settings";
import { Color, HEX, hexIn } from "./share";
import type { Thing } from "./signs";
import { Ask, Button, Check, Code, Drawn, Field, Fold, Loaded, Num, Part, Pick, Sign, Stage, State, Suggest, Wrong, count, focusIt, moved, takeOut, useWayTo, wrongNumber } from "./ui";
import { SaveRow, useUnsaved } from "./unsaved";

/* How players sign in to this app: codes by email, and the sign-in page of the copy. Both are the part `sign_in` of the setup. */

type Way = "apple" | "email" | "google";
type Words = Record<string, string>;
type SignIn = Rewards["sign_in"];
const WAYS: Way[] = ["apple", "email", "google"]; // By the alphabet, so that we recommend none.
const WAY: Record<Way, { name: string; sign: Thing; about: string }> = {
  apple: { name: "Apple", sign: "apple", about: "Needs a Services ID from Apple." },
  email: { name: "Email", sign: "email", about: "A code by email. It needs the switch above." },
  google: { name: "Google", sign: "google", about: "Needs a client ID for the web from Google." },
};
const ID = { apple: "Services ID from Apple", google: "Web client ID from Google" };

/** Why a player cannot be sent back to this address, or nothing when they can. `mayReturn` decides, and this only finds the words for it. */
export function wrongReturn(text: string) {
  if (text.length > 300) return "is longer than 300 characters.";
  if (mayReturn(text)) return;
  if (/\s/.test(text)) return "has a space in it.";
  if (/^(javascript|data|file|blob|intent|about|vbscript):/i.test(text)) return "can't open your game. Use https or your app's own scheme.";
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) return "needs its beginning, such as https:// or com.example.game:/.";
  if (text.includes("#")) return "has a #. Leave out that part.";
  if (/[^\x21-\x7e]/.test(text) || /(\/\/|\.)xn--/i.test(text)) return "has letters outside a to z. Use an address without them.";
  if (!URL.canParse(text)) return "isn't a whole address.";
  const url = new URL(text);
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?]*@/i.test(text)) return "has a user name in it. Leave out the part before the @.";
  if ([...url.searchParams.keys()].some((name) => /^(code|state)$/i.test(name))) return "uses code or state after the ?. The page adds these two itself.";
  if (url.protocol === "http:") return url.hostname !== "127.0.0.1" ? "starts with http. Only a game on a computer can use that, as http://127.0.0.1/signed-in." : url.port ? "has a port. Leave it out: your game can use any free one." : `isn't written the usual way. Write ${url.href}`;
  if (url.protocol === "https:") {
    if (!url.hostname.includes(".")) return "needs a full domain, such as game.example.";
    if (url.hostname.endsWith(".")) return "has a dot after the domain. Leave it out.";
    return url.href !== text && mayReturn(url.href) ? `isn't written the usual way. Write ${url.href}` : "has a character that can't be used here.";
  }
  if (!url.protocol.includes(".")) return "needs a dot in its scheme, such as com.example.game:/signed-in. Another app could take a short one.";
  if (/^[^:]*[A-Z]/.test(text)) return "has capital letters in its scheme. Use small ones.";
  return "needs one slash and a path after the scheme, such as com.example.game:/signed-in.";
}
/** The first thing that is wrong with the list, with its line. */
export function wrongReturns(text: string) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const at = lines.findIndex((line) => wrongReturn(line));
  if (at >= 0) return `${lines.length > 1 ? `Line ${at + 1}` : "This address"} ${wrongReturn(lines[at]!)}`;
  if (linesOf(text).length > MOST_RETURNS) return `Up to ${MOST_RETURNS} addresses fit.`;
}

/** An email address or an https page. The server looks closer. */
const wrongContact = (text: string) => (!text.trim() || (text.trim().length <= 254 && /^([^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/[^\s/]+\.[^\s/]+\S*)$/i.test(text.trim())) ? undefined : "Write an email address, or the https address of a page.");
export const wrongSentence = (text: string) => (!text.trim() ? "Write the sentence, or remove it to use ours." : text.trim().length > OWN_WORDS ? `Up to ${OWN_WORDS} characters fit.` : plain(text.trim()) ? undefined : "Use one line of plain words, without an email address, a web address or a phone number.");

/** What the form holds, as text. */
export type Draft = { contact: string; order: Way[]; on: Way[]; apple: string; google: string; returns: string; look: Look; words: Words };
type Look = { look: "dark" | "light" | "auto"; font: "ours" | "system" | "serif" | "mono"; bg: string; text: string; accent: string; radius: string; logo: boolean };
const START: Look = { look: "dark", font: "ours", bg: "", text: "", accent: "", radius: "6", logo: true };

export function draftOf(now: SignIn): Draft {
  const { ways = [], apple, google, returns = [], look, words }: NonNullable<NonNullable<SignIn>["page"]> = now?.page ?? now?.delete_with ?? {};
  return {
    contact: now?.contact ?? "",
    order: [...ways, ...WAYS.filter((way) => !ways.includes(way))],
    on: [...ways],
    apple: apple ?? "",
    google: google ?? "",
    returns: returns.join("\n"),
    look: { ...START, ...look, radius: String(look?.radius ?? START.radius) },
    words: { ...words } as Words,
  };
}
const filled = (words: Words) => Object.fromEntries(Object.entries(words).map(([name, text]) => [name, text.trim()]));
const orNull = <T extends object>(value: T) => (Object.keys(value).length ? value : null);
/** The whole page, as the setup takes it. What is empty is taken away, because a field that is left out would stay. */
export function pageOf({ order, on, apple, google, returns, look, words }: Draft) {
  const colors = Object.fromEntries((["bg", "text", "accent"] as const).filter((name) => HEX.test(hexIn(look[name]))).map((name) => [name, hexIn(look[name]).toLowerCase()]));
  return {
    ways: order.filter((way) => on.includes(way)),
    apple: apple.trim() || null,
    google: google.trim() || null,
    returns: linesOf(returns),
    look: orNull({
      ...colors,
      ...(look.look !== START.look && { look: look.look }),
      ...(look.font !== START.font && { font: look.font }),
      ...(!wrongNumber(look.radius, 0, 24) && Number(look.radius) !== Number(START.radius) && { radius: Number(look.radius) }),
      ...(!look.logo && { logo: false }),
    }),
    words: orNull(filled(words)),
  };
}
/** An address of a page as the server stores it, or it would look changed after each save. */
const asStored = (text: string) => (/^https:/i.test(text) && URL.canParse(text) ? new URL(text).href : text);
const sentOf = (draft: Draft) => ({ contact: asStored(draft.contact.trim()) || null, page: pageOf(draft) });
const wrongId = (way: "apple" | "google", text: string, ids: string[]) => (!text.trim() || ids.includes(text.trim()) ? undefined : SIGN_IN_ID[way].form.test(text.trim()) ? "This ID isn't in the studio's settings. Add it there first." : SIGN_IN_ID[way].says);
/** Nothing of this can be saved. A field that is only empty is no mistake: it stands in the list of what is missing. */
const wrongIn = (draft: Draft, clients: Accounts["clients"]) =>
  !!(wrongContact(draft.contact) || wrongReturns(draft.returns) || (["apple", "google"] as const).some((way) => draft.on.includes(way) && wrongId(way, draft[way], clients[way]))) ||
  (["bg", "text", "accent"] as const).some((name) => draft.look[name].trim() && !HEX.test(hexIn(draft.look[name]))) ||
  !!wrongNumber(draft.look.radius, 0, 24) ||
  Object.values(draft.words).some(wrongSentence);

/** The notice and the answer about children are on the privacy view of the same app. */
const noticeIn = (app: string) => `/app/${app}/settings/privacy#notice`;
/** A page beside this one, in a tab of its own, so that what is typed here stays. */
const Aside = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} target="_blank">{children}<span className="sr">, in a new tab</span></Link>;
type Missing = { what: string; met: boolean; to?: string; field?: string; needed: boolean };
/** What the page needs, in the order in which a developer fills it in. `needed`: the server keeps the page off without it. The others leave a gap in a page that is on. */
export function missingOf(draft: Draft, { setup, accounts, app }: { setup: Pick<Rewards, "privacy_url" | "sign_in">; accounts: Pick<Accounts, "mail" | "addresses">; app: { id: string; test: boolean } }): Missing[] {
  const has = (way: Way) => draft.on.includes(way);
  return [
    { what: "The address of your privacy notice", met: !!setup.privacy_url, to: noticeIn(app.id), needed: true },
    { what: "A contact for players", met: !!draft.contact.trim() && !wrongContact(draft.contact), field: "account-contact", needed: true },
    ...(["apple", "google"] as const).filter(has).map((way) => ({ what: way === "google" ? "The web client ID from Google" : `The ${ID[way]}`, met: !!draft[way].trim(), field: `account-${way}`, needed: true })),
    { what: "A public key, which gives the page its address", met: !!accounts.addresses.page, to: `/app/${app.id}/keys/public`, needed: false },
    ...(has("email") ? [{ what: "Code by email, turned on", met: !!setup.sign_in?.email, to: "#email-codes", needed: false }] : []),
    ...(has("email") && setup.sign_in?.email && !app.test ? [{ what: "A copy that can send codes for this studio", met: accounts.mail === "ready", to: "#email-codes", needed: false }] : []),
  ];
}

type Works = { setup: Rewards; accounts: Accounts; live: boolean; onSaved: () => Promise<void> };

export function PlayerAccounts({ setup, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const from = useData<Accounts>(`${at}/player-accounts`);
  useWayTo("email-codes", "sign-in-page"); // From what the page still needs.
  const onSaved = async () => void (await Promise.all([reload(), from.reload()]));
  const again = useRef(onSaved);
  again.current = onSaved;
  // What was missing may be there when the person comes back from the other tab.
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && void again.current();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  return (
    <Part sign="signIn" title="Player accounts" alone>
      <p className="quiet">Two ways for players to sign in to this app, and you can use both. Their progress then comes along to another device. <a href="/docs/player-accounts">How player accounts work</a></p>
      {!app.for_children && <p className="quiet">Sign-in inside your game with Google, Apple, Game Center, Play Games or Steam needs neither. You set it up once for all apps of the studio, under <Aside to={`/app/s/${encodeURIComponent(app.workspace.id)}/settings/sign-in`}>“Players sign in with”</Aside>.</p>}
      {app.for_children && <p className="quiet">This app is made for children, so codes by email and the sign-in page stay off. <Link to={`/app/${app.id}/settings/privacy#children`}>Change the answer</Link></p>}
      {app.test_of && <p className="quiet">This is a test app. Its page asks for a made-up name, and no email is sent.</p>}
      <Loaded from={from} height="20rem">{(accounts) => (
        <div className="turns">
          <EmailCodes setup={setup} accounts={accounts} live={app.status === "live"} onSaved={onSaved} />
          <SignInPage setup={setup} accounts={accounts} live={app.status === "live"} onSaved={onSaved} />
        </div>
      )}</Loaded>
    </Part>
  );
}

/* ---- Codes by email ---- */

const MAILS = PRODUCTS.mails;
const WHY_NO_MAIL = {
  no_sender: <>This copy has no address that sends codes. Whoever runs it can set one on the owner's desk, in the settings. <a href="/docs/player-accounts#email">Set up codes by email</a></>,
  no_yes: "The owner of this copy hasn't allowed your studio to send codes to players yet. Ask them to turn on “Player mail” for it on their desk.",
};

function EmailCodes({ setup: { privacy_url, sign_in }, accounts: { mail, mails }, live, onSaved }: Works) {
  const { app, at } = useApp();
  const [asked, setAsked] = useState<boolean>(); // What the switch should become.
  const [unseen, setUnseen] = useState(false);
  const on = !!sign_in?.email;
  const test = !!app.test_of;
  const save = useAct(async (email: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { sign_in: { email }, check: false } });
    await onSaved();
    setAsked(undefined);
  }, (_, email) => (email ? "Players can sign in with a code by email." : "Codes by email are off."));
  const no = !test && mail !== "ready" ? WHY_NO_MAIL[mail] : !privacy_url ? <>Players must be able to read who asks for their address. <Link to={noticeIn(app.id)}>Add your privacy notice first</Link></> : undefined;
  return (
    <Turn id="email-codes" needs="email_codes" name="Code by email" on={on} disabled={!live || (!on && !!no)} onChange={(to) => (setUnseen(false), setAsked(to))} about="A player types their email address and gets a code that works once. Your copy doesn't store the address.">
      {no && !app.for_children && (on ? <div><State is="warn">No codes are sent now</State><p className="quiet">{no}</p></div> : <p><Sign of="warning" /> {no}</p>)}
      {!test && (
        <Fold title="How many emails, and what they cost" icon="envelope-simple">
          <p className="quiet small">This copy can send up to {count(mails.a_month)} of these emails a month, and up to {count(mails.a_day)} on a busy day, for all its apps together.</p>
          <p className="quiet small">Half is kept for players who have had an account for a day or longer. Anyone can use up the other half, and new players then have to wait. Somebody with several accounts can use up the kept half too.</p>
          <p className="quiet small">Cloudflare includes {count(MAILS.paid)} emails a month in its paid plan and charges ${MAILS.price} for each {count(MAILS.unit)} after that. <a href="/docs/cost">What a copy costs</a></p>
        </Fold>
      )}
      {on && <MailWords now={(sign_in?.mail ?? {}) as Words} live={live} onSaved={onSaved} />}
      {asked && (
        <Ask sign="email" title="Turn on codes by email?" yes="Turn it on" calm disabled={!test && !unseen} busy={save.busy} problem={save.problem} onYes={() => save.act(true)} onNo={() => (setAsked(undefined), save.clear())}>
          <p>Anyone who can read a player's email can sign in as that player. Tell players to change an address before they give it up.</p>
          {!test && <Check label="The email preview at Cloudflare is off" about="It starts on, and keeps whole emails with their address and code for about 7 days. You find it at Email Sending, in the settings of your domain." checked={unseen} onChange={setUnseen} />}
        </Ask>
      )}
      {asked === false && (
        <Ask sign="email" title="Turn off codes by email?" yes="Turn it off" busy={save.busy} problem={save.problem} onYes={() => save.act(false)} onNo={() => (setAsked(undefined), save.clear())}>
          <p>Nobody can sign in with their email address any more. Players who did stay signed in for up to {SIGNED_IN_DAYS} days. After that, those with no other way to sign in can't get into their account.</p>
          <p>No account is deleted, and players can still ask for a code to delete theirs. Turn it on again, and the same address opens the same account.</p>
        </Ask>
      )}
    </Turn>
  );
}

function MailWords({ now, live, onSaved }: { now: Words; live: boolean; onSaved: () => Promise<void> }) {
  const { at } = useApp();
  const [words, setWords] = useState(now);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { sign_in: { mail: orNull(filled(words)) }, check: false } });
    await onSaved();
    setWords(filled(words));
  }, "The words of the email are saved.");
  const same = JSON.stringify(filled(words)) === JSON.stringify(now);
  return (
    <details className="more">
      <summary>Own words in the email</summary>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), !same && !Object.values(words).some(wrongSentence) && save.act())}>
        <p className="quiet">The code, how long it works, the warning and the address of this copy always stay in the email, in English. The email for a deletion keeps our words.</p>
        <OwnWords ours={MAIL_SAYS} words={words} onChange={setWords} disabled={!live || save.busy} />
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <SaveRow dirty={!same} {...save.button} disabled={!live || Object.values(words).some(wrongSentence)} onUndo={() => (save.clear(), setWords(now))}>Save the words</SaveRow>
      </form>
    </details>
  );
}

/** Only the sentences that the developer changes have a field. The others are ours, and one is picked by what it says. */
function OwnWords({ ours, words, onChange, disabled }: { ours: Record<string, string>; words: Words; onChange: (words: Words) => void; disabled: boolean }) {
  const [find, setFind] = useState("");
  const names = Object.keys(ours);
  const left = names.filter((name) => !(name in words));
  const pick = (text: string) => {
    const name = left.find((one) => ours[one] === text);
    if (!name) return setFind(text);
    setFind("");
    onChange({ ...words, [name]: ours[name]! });
  };
  return (
    <>
      {names.filter((name) => name in words).map((name) => (
        <div key={name} className="own-words">
          <Field label={ours[name]!} value={words[name]!} onChange={(text) => onChange({ ...words, [name]: text })} wrong={wrongSentence(words[name]!)} maxLength={OWN_WORDS} autoComplete="off" disabled={disabled} />
          <Button icon="trash" disabled={disabled} aria-label={`Use our words again: ${ours[name]}`} title="Use our words again" onClick={(e) => takeOut(e.currentTarget, () => onChange(Object.fromEntries(Object.entries(words).filter(([one]) => one !== name))))} />
        </div>
      ))}
      {left.length > 0 && <Suggest label="A sentence to change" hint={`Type a word of it, then pick it. ${names.some((name) => ours[name]!.includes("{game}")) ? "Where it says {game}, the name of your app is filled in." : ""}`} value={find} onChange={pick} choices={left.map((name) => ({ value: ours[name]! }))} disabled={disabled} data-add />}
    </>
  );
}

/* ---- The sign-in page ---- */

const NOT_YET = (wrong: boolean) => (wrong ? "Correct the marked fields first." : "Add what is missing first.");

function SignInPage({ setup, accounts, live, onSaved }: Works) {
  const { app, at } = useApp();
  const on = !!setup.sign_in?.page;
  const saved = draftOf(setup.sign_in);
  const [draft, setDraft] = useState(saved);
  const [open, setOpen] = useState(on);
  const [asked, setAsked] = useState<boolean>();
  const list = useRef<HTMLDivElement>(null);
  const change = (more: Partial<Draft>) => setDraft((old) => ({ ...old, ...more }));
  const missing = missingOf(draft, { setup, accounts, app: { id: app.id, test: !!app.test_of } });
  const wrong = wrongIn(draft, accounts.clients);
  const whole = !wrong && missing.every(({ met, needed }) => met || !needed);
  const same = JSON.stringify(sentOf(draft)) === JSON.stringify(sentOf(saved));
  useUnsaved(!on && !same); // While the page is on, its `SaveRow` says it.

  const save = useAct(async (_turn: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { sign_in: sentOf(draft), check: false } });
    await onSaved();
    setAsked(undefined);
  }, (_, turn) => (turn ? "The sign-in page is on." : "The sign-in page is saved."));
  const end = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { sign_in: { page: null }, check: false } });
    await onSaved();
    setDraft({ ...draftOf({}), contact: draft.contact, apple: draft.apple, google: draft.google });
    setAsked(undefined);
  }, "The sign-in page is off.");
  /** With something missing, the switch leads to what is missing: it could only be refused. */
  const turn = (to: boolean) => {
    if (!to || whole) return setAsked(to);
    setOpen(true);
    requestAnimationFrame(() => focusIt(list.current));
  };
  return (
    <Turn id="sign-in-page" needs="sign_in_page" name="Sign-in page" on={on} disabled={!live} onChange={turn} about="A page of this copy where players sign in, choose a nickname and delete their account. Your game opens it, and it sends them back.">
      {on && <WhereItIs accounts={accounts} setup={setup} />}
      {!app.for_children && (
        <details className="more" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>{on ? "Change the page" : "Set it up"}</summary>
          {open && (
            <form className="stack wide" onSubmit={(e) => (e.preventDefault(), on && whole && !same && save.act(false))}>
              {/* First, so that the switch leads here, and each line ticks while the form fills. */}
              <div ref={list} tabIndex={-1} role="group" aria-label="What the page needs">
                <h4>What the page needs</h4>
                <ul className="ticks">
                  {missing.map(({ what, met, to, field }) => (
                    <li key={what} data-is={met ? "done" : undefined}>
                      <span className="tick" aria-hidden="true"><Drawn /></span>
                      <span>
                        {met ? what : field ? <a href={`#${field}`} onClick={(e) => (e.preventDefault(), focusIt(document.getElementById(field)?.querySelector("input") ?? null))}>{what}</a> : to!.startsWith("#") ? <Link to={to!}>{what}</Link> : <Aside to={to!}>{what}</Aside>}
                        <span className="sr">{met ? ", done" : ", missing"}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <PageForm draft={draft} change={change} setup={setup} accounts={accounts} disabled={!live || save.busy} />
              {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
              {on ? (
                <>
                  {!whole && <p className="quiet small">{NOT_YET(wrong)}</p>}
                  <SaveRow dirty={!same} {...save.button} disabled={!live || !whole} onUndo={() => (save.clear(), setDraft(saved))}>Save the page</SaveRow>
                </>
              ) : (
                <div className="row">
                  <Button kind="main" disabled={!live || !whole} onClick={() => setAsked(true)}>Turn on the page</Button>
                  {!whole && <p className="quiet small">{NOT_YET(wrong)} Nothing is saved until the page is on.</p>}
                </div>
              )}
            </form>
          )}
        </details>
      )}
      {asked && (
        <Ask sign="signInPage" title="Turn on the sign-in page?" yes="Turn it on" calm busy={save.busy} problem={save.problem} onYes={() => save.act(true)} onNo={() => (setAsked(undefined), save.clear())}>
          <p>Anyone with its address can open it. It shows your contact, your privacy notice and the ways that you picked.</p>
          {!accounts.addresses.page && <p>It gets its address with the first public key of this app.</p>}
        </Ask>
      )}
      {asked === false && (
        <Ask sign="signInPage" title="Turn off the sign-in page?" yes="Turn it off" busy={end.busy} problem={end.problem} onYes={end.act} onNo={() => (setAsked(undefined), end.clear())}>
          <p>Players can't sign in or get back into your game through it. No account is deleted.</p>
          <p>Its ways, return addresses, look and words are deleted, so you set it up again if you turn it on later.</p>
          <p>The page where players delete their account stays open. It keeps the IDs for Google and Apple.</p>
        </Ask>
      )}
    </Turn>
  );
}

/** Where the page that is on has its address, and one try for each way. */
function WhereItIs({ accounts: { ways, addresses, mail }, setup: { sign_in } }: { accounts: Accounts; setup: Rewards }) {
  const { app } = useApp();
  const { page, delete: gone } = addresses;
  if (!page) return <p><Sign of="warning" /> The page has no address yet. <Aside to={`/app/${app.id}/keys/public`}>Make a public key</Aside></p>;
  const why = (way: Way) => (app.test_of ? undefined : way === "email" ? (!sign_in?.email ? "Code by email is off" : mail !== "ready" ? "No codes are sent now" : undefined) : ways[way] !== "ready" ? "Its ID isn't in the studio's settings" : undefined);
  return (
    <>
      <div className="field"><b>The page</b><Code what="the address of the page" wrap>{page}</Code></div>
      <div className="field"><b>Where players delete their account</b><p className="hint">Google Play asks for this address. Your game needs its own delete button too.</p><Code what="the address where players delete their account" wrap>{gone!}</Code></div>
      <div className="field">
        <b>Try each way</b>
        <p className="hint">{app.test_of ? "This test app asks for a made-up name instead." : "A try signs you in for real, and can make a player in this app."} The page opens in a new tab.</p>
        <ul className="tries">
          {(sign_in!.page!.ways ?? []).map((way) => (
            <li key={way}>
              <span><Sign of={WAY[way].sign} /> {WAY[way].name}</span>
              {why(way) ? <State is="warn">{why(way)}</State> : <a href={page} target="_blank" rel="noopener">Try it<span className="sr">: {WAY[way].name}, in a new tab</span></a>}
            </li>
          ))}
          <li>
            <span><Sign of="moveCode" /> Code from the game</span>
            <a href={page} target="_blank" rel="noopener">Try it<span className="sr">: a code from the game, in a new tab</span></a>
          </li>
        </ul>
      </div>
    </>
  );
}

function PageForm({ draft, change, setup, accounts, disabled }: { draft: Draft; change: (more: Partial<Draft>) => void; setup: Rewards; accounts: Accounts; disabled: boolean }) {
  const { app } = useApp();
  const rows = useRows<HTMLUListElement>();
  const [said, setSaid] = useState("");
  const { order, on } = draft;
  const move = (i: number, by: 1 | -1, button: HTMLElement) => {
    change({ order: moved(order, i, by, button) });
    setSaid(`${WAY[order[i]!].name} is now ${i + by + 1} of ${order.length}.`);
  };
  return (
    <>
      <div id="account-contact">
        <Field label="How players reach you" hint="An email address or the https address of a page. Everyone who opens the page can see it." value={draft.contact} onChange={(contact) => change({ contact })} wrong={wrongContact(draft.contact)} maxLength={254} autoComplete="off" disabled={disabled} />
      </div>
      <p className="quiet">The page links to your privacy notice{setup.privacy_url && <>: <span className="long">{setup.privacy_url}</span></>}. <Aside to={noticeIn(app.id)}>{setup.privacy_url ? "Change its address" : "Add its address"}</Aside></p>

      <fieldset className="field">
        <legend>Ways to sign in</legend>
        <p className="hint">Pick any, in the order that players see. All get the same button. A code from the game always works.</p>
        <ul className="ways-in" ref={rows}>
          {order.map((way, i) => (
            <li key={way}>
              <div className="way-in">
                <Check label={WAY[way].name} about={WAY[way].about} checked={on.includes(way)} onChange={(yes) => change({ on: yes ? [...on, way] : on.filter((one) => one !== way) })} disabled={disabled} />
                <div className="row">
                  <Button icon="arrow-up" data-back aria-label={`Move ${WAY[way].name} up`} title="Up" disabled={disabled || !i} onClick={(e) => move(i, -1, e.currentTarget)} />
                  <Button icon="arrow-down" data-on aria-label={`Move ${WAY[way].name} down`} title="Down" disabled={disabled || i === order.length - 1} onClick={(e) => move(i, 1, e.currentTarget)} />
                </div>
              </div>
              {way !== "email" && on.includes(way) && (
                <div className="stack way-needs" id={`account-${way}`}>
                  <Suggest label={ID[way]} hint={accounts.clients[way].length ? "One of the IDs in the studio's settings." : undefined} className="mono" value={draft[way]} onChange={(id) => change({ [way]: id })} choices={accounts.clients[way].map((value) => ({ value }))} wrong={wrongId(way, draft[way], accounts.clients[way])} maxLength={155} disabled={disabled} />
                  <p className="quiet small">{accounts.clients[way].length ? "Is it not in the list?" : "Your studio has none yet."} <Aside to={`/app/s/${encodeURIComponent(app.workspace.id)}/settings/sign-in`}>Add an ID in the studio's settings</Aside></p>
                  <div className="field"><b>Return address for {WAY[way].name}</b><p className="hint">Paste it at {WAY[way].name}, letter by letter. <a href={`/docs/player-accounts#${way}`}>Set up {WAY[way].name}</a></p><Code what={`the return address for ${WAY[way].name}`} wrap>{accounts.addresses.back}</Code></div>
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="sr" role="status">{said}</p>
      </fieldset>

      <Field rows={3} label="Return addresses of your game" hint={<>The page sends players back only to these, up to {MOST_RETURNS}, one on each line, such as https://game.example/signed-in, com.example.game:/signed-in or http://127.0.0.1/signed-in. Without one, players type a code in your game.</>} className="mono" value={draft.returns} onChange={(returns) => change({ returns })} wrong={wrongReturns(draft.returns)} disabled={disabled} />

      <LookOf draft={draft} change={change} disabled={disabled} />

      <details className="more">
        <summary>More: own words on the page</summary>
        <div className="stack">
          <p className="quiet">Change any sentence, or write it in the language of your players. {"{developer}"} is the name of your studio.</p>
          <OwnWords ours={PLAY_WORDS} words={draft.words} onChange={(words) => change({ words })} disabled={disabled} />
        </div>
      </details>
    </>
  );
}

type Screen = "first" | "email" | "name";
function LookOf({ draft, change, disabled }: { draft: Draft; change: (more: Partial<Draft>) => void; disabled: boolean }) {
  const { at } = useApp();
  const { look } = draft;
  const [screen, setScreen] = useState<Screen>("first");
  const set = (more: Partial<Look>) => change({ look: { ...look, ...more } });
  const ours = (color: "bg" | "text" | "accent") => (look.look === "auto" ? [LOOKS.dark[color], LOOKS.light[color]] : [LOOKS[look.look][color]]);
  // A field that is not right yet stays out, so the picture never goes away while somebody types.
  const { contact, page } = sentOf(draft);
  const words = orNull(Object.fromEntries(Object.entries(page.words ?? {}).filter(([, text]) => !wrongSentence(text))));
  const { said, wrong } = useCheck<{ html: string }>(`${at}/player-accounts/preview`, JSON.stringify({ contact: wrongContact(draft.contact) ? null : contact, page: { ways: page.ways, look: page.look, words }, screen }));
  return (
    <fieldset className="field look-of">
      <legend>Look</legend>
      <div className="share">
        <Stage sign="viewer" title="As players see it" side={<Pick label="Which screen" hideLabel value={screen} onChange={setScreen} options={[{ value: "first", label: "Start" }, { value: "email", label: "Email" }, { value: "name", label: "Nickname" }]} />}>
          {wrong !== undefined ? <Wrong>{wrong || "The preview could not be loaded."}</Wrong> : <Preview html={said?.html} />}
        </Stage>
        <div className="stack">
          <Pick label="Light or dark" value={look.look} onChange={(value) => set({ look: value })} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "auto", label: "Auto" }]} />
          <Color label="Background" value={look.bg} ours={ours("bg")} onChange={(bg) => set({ bg })} />
          <Color label="Text" value={look.text} ours={ours("text")} onChange={(text) => set({ text })} />
          <Color label="Accent" value={look.accent} ours={ours("accent")} onChange={(accent) => set({ accent })} />
          <Pick label="Font" value={look.font} onChange={(font) => set({ font })} options={[{ value: "ours", label: "Ours" }, { value: "system", label: "System" }, { value: "serif", label: "Serif" }, { value: "mono", label: "Mono" }]} />
          <Num label="Corner radius, 0 to 24" least={0} most={24} value={look.radius} onChange={(radius) => set({ radius })} disabled={disabled} />
          <Check label="Show the logo of the app" checked={look.logo} onChange={(logo) => set({ logo })} disabled={disabled} />
        </div>
      </div>
    </fieldset>
  );
}

/** The page itself, from the server, without its script. Nobody can press anything in it, so the keyboard passes it by. */
function Preview({ html }: { html?: string }): ReactNode {
  const [tall, setTall] = useState(420);
  return (
    <div className="screen">
      {html === undefined ? <div className="loading" style={{ height: tall }} /> : (
        <iframe
          title="Preview of the sign-in page"
          srcDoc={html}
          sandbox="allow-same-origin" // No script runs in it. This is only for its height.
          tabIndex={-1}
          inert
          style={{ height: tall }}
          onLoad={(e) => {
            const body = e.currentTarget.contentDocument?.body;
            if (body) setTall(Math.min(720, Math.ceil([...body.children].reduce((sum, child) => sum + child.getBoundingClientRect().height, 0)) + 140));
          }}
        />
      )}
    </div>
  );
}
