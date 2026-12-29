import { type ReactNode, useState } from "react";
import type { OutsideKeyInfo } from "../worker/contract";
import { SIGN_IN_ID } from "../worker/sign-in-words";
import { api, useAct, useData } from "./api";
import { Ask, Button, Field, Fold, Id, Loaded, Part, State, Wrong, count } from "./ui";
import { useUnsaved } from "./unsaved";

/* The keys of a studio with which its apps ring on phones. A key goes in and is never shown again. */

/** Why Apple or Google refused a key, in words. Also on the page of an app. */
export function keyWrong(channel: "apns" | "fcm" | "web", reason: string) {
  if (channel === "web") return `A browser's maker refuses the key of your copy, with ${reason}.`;
  if (channel === "fcm") return "Google refuses this key. In the Firebase console, check that the Cloud Messaging API is on. If it is, make a new key, remove this one and add the new one.";
  if (reason === "TooManyProviderTokenUpdates") return "Apple saw too many sign-ins with this key. Your copy waits 20 minutes and tries again. Does anything else use it?";
  return "Apple refuses this key. Check its key ID and the team ID. If both are right, make a new key, remove this one and add the new one.";
}

const Away = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>;
const FILE = { type: "password", autoComplete: "new-password", className: "mono", spellCheck: false };
const KEPT = "We store it encrypted and never show it again. Never put it in your game.";
const TEN = /^[A-Z0-9]{10}$/;
const MOST_BUNDLES = 20;
export const bundlesIn = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];

const wrongApple = (key: string) => (key && !/^-----BEGIN [A-Z ]+-----[\s\S]+-----END [A-Z ]+-----$/.test(key) ? "This is not the whole file. Open the .p8 file in a text editor, and copy all of it." : undefined);
const wrongTen = (id: string) => (id && !TEN.test(id) ? "It has 10 capital letters and numbers." : undefined);
function wrongFile(typed: string) {
  if (!typed) return undefined;
  try {
    const file = JSON.parse(typed) as { type?: unknown } | null;
    if (file?.type === "service_account") return undefined;
  } catch {} // The words below say it. The error can hold a part of the key.
  return "This is not the whole file. Open the JSON file in a text editor, and copy all of it.";
}

type Props = { at: string; may: { manage: boolean } };

/** One maker that a studio is set up with, here or for sign-in: its name and how far it is on one line, which opens. */
export const Provider = ({ title, state, open, children }: { title: string; state: ReactNode; open?: boolean; children: ReactNode }) => (
  <div className="provider">
    <Fold title={title} side={state} open={open}>{children}</Fold>
  </div>
);

const SAVED = "The key is saved. Ring your own device next, on the page Push of your app.";

export function PushKeys({ at, may }: Props) {
  const path = `${at}/outside-keys`;
  const from = useData<{ keys: OutsideKeyInfo[] }>(path);
  const [asked, setAsked] = useState<OutsideKeyInfo>();
  const drop = useAct(async ({ id }: OutsideKeyInfo) => {
    await api(path, { method: "DELETE", body: { id } });
    await from.reload();
    setAsked(undefined);
  }, (_, { kind }) => `The ${kind === "apns" ? "Apple" : "Firebase"} key is removed. Nothing rings through it now.`);
  const add = async (body: object) => {
    await api(path, { method: "POST", body });
    await from.reload();
  };
  return (
    <Part sign="push" title="Push keys" alone>
      <p className="quiet">Your apps need these keys to ring on phones, and browsers need none. Then turn push on in each app, on its page Push. <a href="/docs/push">How to build it</a></p>
      <Loaded from={from} height="8rem">{({ keys }) => (
        <div className="providers">
          <Keys name="Apple" kind="apns" keys={keys} onRemove={setAsked}>{may.manage && <AppleForm add={add} />}</Keys>
          <Keys name="Firebase" kind="fcm" keys={keys} onRemove={setAsked}>{may.manage && <FirebaseForm add={add} />}</Keys>
        </div>
      )}</Loaded>
      {asked && (
        <Ask sign="delete" title={`Remove this key for ${asked.kind === "apns" ? "Apple" : "Firebase"}?`} yes="Remove the key" busy={drop.busy} problem={drop.problem} onYes={() => drop.act(asked)} onNo={() => (setAsked(undefined), drop.clear())}>
          <p>Nothing rings through <span className="mono long">{asked.ids.key_id ?? asked.ids.project}</span> any more, in any app of this studio. Players and their devices stay. To add the key again, you need its file.</p>
        </Ask>
      )}
    </Part>
  );
}

function Keys({ name, kind, keys, onRemove, children }: { name: string; kind: "apns" | "fcm"; keys: OutsideKeyInfo[]; onRemove: (key: OutsideKeyInfo) => void; children: ReactNode }) {
  const mine = keys.filter((key) => key.kind === kind);
  const bad = mine.some(({ wrong }) => wrong);
  return (
    <Provider title={name} open={bad} state={!mine.length ? <State is="none">not set up</State> : bad ? <State is="warn">needs a look</State> : <State is="good">{count(mine.length)} {mine.length === 1 ? "key" : "keys"}</State>}>
      <p className="quiet">{kind === "apns" ? "For apps on iPhone, iPad and Mac. ScoreRoost has never tried it with Apple. If your test fails, use Firebase for iPhones too." : "For apps on Android. It can also ring an iPhone, if your app has Firebase in it."}</p>
      {mine.length > 0 && (
        <ul className="holds">
          {mine.map((key) => (
            <li key={key.id}>
              <div className="stack tight">
                <span>{kind === "apns" ? "Key" : "Project"} <Id what={kind === "apns" ? "the key ID" : "the project ID"}>{(key.ids.key_id ?? key.ids.project)!}</Id></span>
                <span className="quiet small long">{kind === "apns" ? `Team ${key.ids.team}, for ${key.ids.bundles?.join(", ")}` : key.ids.email}</span>
                {key.wrong && <p>{keyWrong(kind, key.wrong)}</p>}
              </div>
              <Button kind="plain" icon="trash" onClick={() => onRemove(key)}>Remove<span className="sr"> {key.ids.key_id ?? key.ids.project}</span></Button>
            </li>
          ))}
        </ul>
      )}
      {children}
    </Provider>
  );
}

function AppleForm({ add }: { add: (body: object) => Promise<void> }) {
  const [typed, setTyped] = useState({ key_id: "", team: "", bundles: "", key: "" });
  const [key_id, team, key, bundles] = [typed.key_id.trim(), typed.team.trim(), typed.key.trim(), bundlesIn(typed.bundles)];
  const wrong = {
    key_id: wrongTen(key_id),
    team: wrongTen(team),
    bundles: bundles.length > MOST_BUNDLES ? `One key can have ${MOST_BUNDLES} bundle IDs.` : bundles.every((id) => SIGN_IN_ID.apple.form.test(id)) ? undefined : SIGN_IN_ID.apple.says,
    key: wrongApple(key),
  };
  const ready = key_id && team && key && bundles.length > 0 && !Object.values(wrong).some(Boolean);
  useUnsaved(Object.values(typed).some((one) => one.trim()));
  const save = useAct(async () => {
    await add({ kind: "apns", key_id, team, bundles, key });
    setTyped({ key_id: "", team: "", bundles: "", key: "" });
  }, SAVED);
  const field = (name: keyof typeof typed) => ({ value: typed[name], wrong: wrong[name], onChange: (to: string) => (setTyped((now) => ({ ...now, [name]: to })), save.clear()) });
  return (
    <form className="stack" aria-label="Apple" autoComplete="off" onSubmit={(e) => (e.preventDefault(), ready && void save.act())}>
      <Field label="Key ID" className="mono" autoComplete="off" spellCheck={false} maxLength={10} {...field("key_id")} />
      <Field label="Team ID" hint="It is in your Apple developer account, under Membership details." className="mono" autoComplete="off" spellCheck={false} maxLength={10} {...field("team")} />
      <Field label="Bundle IDs of your apps" hint="One on each line, such as com.example.game." className="mono" rows={2} {...field("bundles")} />
      <Field label="Key file (.p8)" hint={`Open it in a text editor, copy all of it and paste it here. ${KEPT}`} {...FILE} {...field("key")} />
      <details>
        <summary>Where to get it</summary>
        <ol className="steps">
          <li><p>Open <Away to="https://developer.apple.com/account/resources/authkeys/list">Keys in your Apple developer account</Away>. You need a paid membership.</p></li>
          <li><p>Make a new key, and turn on “Apple Push Notifications service (APNs)” for it. Let it work for sandbox and production.</p></li>
          <li><p>Download the .p8 file. Apple gives it to you once, so keep it in a safe place.</p></li>
          <li><p>In Identifiers, open the App ID of your game, and turn on “Push Notifications” there.</p></li>
        </ol>
      </details>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <div><Button type="submit" kind="main" {...save.button} disabled={!ready}>Add Apple's key</Button></div>
    </form>
  );
}

function FirebaseForm({ add }: { add: (body: object) => Promise<void> }) {
  const [file, setFile] = useState("");
  const typed = file.trim();
  const wrong = wrongFile(typed);
  useUnsaved(!!typed);
  const save = useAct(async () => {
    await add({ kind: "fcm", file: typed });
    setFile("");
  }, SAVED);
  return (
    <form className="stack" aria-label="Firebase" autoComplete="off" onSubmit={(e) => (e.preventDefault(), typed && !wrong && void save.act())}>
      <Field label="Key file of the service account (.json)" hint={`Open it in a text editor, copy all of it and paste it here. ${KEPT}`} {...FILE} value={file} onChange={(to) => (setFile(to), save.clear())} wrong={wrong} />
      <details>
        <summary>Where to get it</summary>
        <ol className="steps">
          <li><p>Open your project in the <Away to="https://console.firebase.google.com/">Firebase console</Away>, or make one.</p></li>
          <li><p>In the project settings, open “Service accounts” and press “Generate new private key”. The browser saves a JSON file.</p></li>
          <li><p>Paste the file here, then delete it from your computer.</p></li>
        </ol>
      </details>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <div><Button type="submit" kind="main" {...save.button} disabled={!typed || !!wrong}>Add Firebase's key</Button></div>
    </form>
  );
}
