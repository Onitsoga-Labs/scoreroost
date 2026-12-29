import { type ReactNode, useState } from "react";
import { useLocation } from "react-router";
import type { SignInIds, SignInWays, SteamUses } from "../worker/contract";
import { MOST_SIGN_IN_IDS, MOST_STEAM_APP, PLAY_SECRET, SIGN_IN_ID, STEAM_KEY } from "../worker/sign-in-words";
import { api, useAct, useData } from "./api";
import { Need } from "./privacy";
import { idsIn } from "./message-draft";
import { Provider } from "./push-keys";
import { useApps } from "./shell";
import { useTakeOff } from "./steam";
import { Ask, Button, Field, Fold, Loaded, Part, State, Wrong, count } from "./ui";
import { SaveRow, useUnsaved } from "./unsaved";

/** The ids of the studio at Google, Apple, Play Games and Steam, so that players can sign in inside its games. */
export function SignInWith({ at }: { at: string }) {
  const { hash } = useLocation(); // A link can name the one to open.
  const from = useData<SignInWays>(`${at}/sign-in`);
  return (
    <Part sign="signIn" title="Players sign in with" alone>
      <p className="quiet">These IDs and keys belong to the studio, and every app in it can use them. Players then sign in inside your game with one of these, and their scores come along to a new phone. <a href="/docs/sign-in">How to build it</a></p>
      <Need of="sign_in" />
      <Loaded from={from} height="16rem">{(ids) => (
        <div className="providers">
          <Ids at={at} provider="google" ids={ids} onSaved={from.reload} open={hash === "#google"} />
          <Ids at={at} provider="apple" ids={ids} onSaved={from.reload} open={hash === "#apple"} />
          <PlayGames at={at} clients={ids.play_games} onSaved={from.reload} />
          <Steam at={at} apps={ids.steam} onSaved={from.reload} open={hash === "#steam"} />
        </div>
      )}</Loaded>
      <Fold title="How this works">
        <p className="quiet small">The IDs for Google and Apple are public, and every copy of your game holds them. An ID that you take away stops new sign-ins with it at once.</p>
        <p className="quiet small">An app can also have a <a href="/docs/player-accounts">sign-in page</a> with Google and Apple. Add their IDs for the web here, then choose them in the settings of the app, under “Player accounts”.</p>
      </Fold>
    </Part>
  );
}

/** How far a way in is set up, for its closed line. */
const Ready = ({ n, what }: { n: number; what: string }) => (n ? <State is="good">{count(n)} {what}{n === 1 ? "" : "s"}</State> : <State is="none">not set up</State>);

type Maker = keyof SignInIds;
const NAME = { google: "Google", apple: "Apple" };
const HINT = {
  google: "One on each line, such as 1234567890-abc123def456.apps.googleusercontent.com.",
  apple: "One on each line. For an iOS game it is the bundle ID, such as com.example.game. Game Center uses the same one. For a website it is the Services ID.",
};
const Away = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>;
const STEPS: Record<Maker, ReactNode[]> = {
  google: [
    <>Open <Away to="https://console.developers.google.com/auth/clients">Clients in the Google Cloud console</Away>, and pick a project of your own.</>,
    <>Google asks once how your game is named. Fill in the <Away to="https://console.developers.google.com/auth/branding">Branding page</Away>.</>,
    <>Press “Create client”. For a web game and for Android, choose “Web application”. For iOS, choose “iOS”. An Android game also needs a client of type “Android” in the same project.</>,
    <>For a web game, add its address under “Authorized JavaScript origins”.</>,
    <>Copy the client ID to this page. The client secret stays with you.</>,
  ],
  apple: [
    <>Open <Away to="https://developer.apple.com/account/resources/identifiers/list">Identifiers in your Apple developer account</Away>. You need a paid membership.</>,
    <>Open the App ID of your game, turn on “Sign in with Apple”, “Game Center” or both, and save. Its bundle ID goes on this page.</>,
    <>For a web game, <Away to="https://developer.apple.com/help/account/identifiers/register-a-services-id/">register a Services ID</Away> as well.</>,
    <><Away to="https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/">Configure it for the web</Away> with the domain and the return address of your game. The Services ID goes on this page too.</>,
  ],
};

const wrongIn = (provider: Maker, text: string) => {
  const ids = idsIn(text);
  if (ids.length > MOST_SIGN_IN_IDS) return `A studio can have ${MOST_SIGN_IN_IDS} ids of ${NAME[provider]} at most.`;
  return ids.every((id) => SIGN_IN_ID[provider].form.test(id)) ? undefined : SIGN_IN_ID[provider].says;
};

function Ids({ at, provider, ids, onSaved, open }: { at: string; provider: Maker; ids: SignInWays; onSaved: () => Promise<void>; open: boolean }) {
  // What this form began with, and not what is saved now: so the server sees when somebody else changed it meanwhile.
  const [was, setWas] = useState(ids[provider]);
  const [text, setText] = useState(() => ids[provider].join("\n"));
  const typed = idsIn(text);
  const [wrong, same] = [wrongIn(provider, text), typed.join() === was.join()];
  const save = useAct(async () => {
    const other = { google: ids.google, apple: ids.apple }; // The call takes both, and the other stays as it is.
    const now = await api<SignInIds>(`${at}/sign-in`, { method: "PUT", body: { ...other, [provider]: typed, was: { ...other, [provider]: was } } });
    setWas(now[provider]);
    await onSaved();
    return typed.length;
  }, (left) => (left ? `The ${NAME[provider]} IDs are saved.` : `No ${NAME[provider]} ID is left, so new sign-ins with ${NAME[provider]} stop now.`));
  const name = provider === "google" ? "Google" : "Apple and Game Center";
  return (
    <Provider title={name} open={open} state={<Ready n={ids[provider].length} what="ID" />}>
      <form className="stack" aria-label={name} onSubmit={(e) => (e.preventDefault(), !wrong && !same && save.act())}>
        <Field label={`${provider === "google" ? "Client IDs" : "Bundle IDs and Services IDs"} of ${NAME[provider]}`} hint={HINT[provider]} className="mono" rows={3} value={text} onChange={setText} wrong={wrong} />
        <details>
          <summary>Where to find it</summary>
          <ol className="steps">{STEPS[provider].map((step, i) => <li key={i}><p>{step}</p></li>)}</ol>
        </details>
        {!wrong && was.some((id) => !typed.includes(id)) && <p className="small"><State is="warn">New sign-ins with an ID that you took away stop at once.</State></p>}
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <SaveRow dirty={!same} {...save.button} disabled={!!wrong} onUndo={() => (setText(was.join("\n")), save.clear())}>Save the {NAME[provider]} IDs</SaveRow>
      </form>
    </Provider>
  );
}

/** Play Games needs a client secret beside the id. It goes in here, and no page shows it again. */
function PlayGames({ at, clients, onSaved }: { at: string; clients: string[]; onSaved: () => Promise<void> }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [client, typed] = [id.trim(), secret.trim()];
  const wrongId = client && !SIGN_IN_ID.google.form.test(client) ? SIGN_IN_ID.google.says : undefined;
  const wrongSecret = typed && !PLAY_SECRET.form.test(typed) ? PLAY_SECRET.says : undefined;
  const known = clients.includes(client);
  useUnsaved(!!(client || typed));
  const save = useAct(async () => {
    await api(`${at}/play-games`, { method: "PUT", body: { client_id: client, secret: typed } });
    setId("");
    setSecret("");
    await onSaved();
  }, () => (known ? "The new secret is saved." : "Players can sign in with Play Games."));
  const [asked, setAsked] = useState<string>(); // The client to remove.
  const drop = useAct(async (gone: string) => {
    await api(`${at}/play-games`, { method: "DELETE", body: { client_id: gone } });
    await onSaved();
    setAsked(undefined);
  }, "The client is removed. New sign-ins with it stop now.");
  const ready = client && typed && !wrongId && !wrongSecret;
  return (
    <Provider title="Google Play Games" state={<Ready n={clients.length} what="client" />}>
      <form className="stack" aria-label="Google Play Games" autoComplete="off" onSubmit={(e) => (e.preventDefault(), ready && save.act())}>
        {clients.length > 0 && (
          <ul className="holds">
            {clients.map((one) => (
              <li key={one}>
                <span className="mono">{one}</span>
                <Button kind="plain" aria-label={`Remove ${one}`} disabled={drop.busy} onClick={() => setAsked(one)}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        <Field label="Client ID of the game server" hint="To replace a secret, type its client ID again with the new one." className="mono" value={id} onChange={setId} wrong={wrongId} spellCheck={false} />
        <Field label="Client secret" hint="We store it encrypted and never show it again. Never put it in your game." type="password" autoComplete="new-password" className="mono" value={secret} onChange={setSecret} wrong={wrongSecret} />
        <details>
          <summary>Where to find it</summary>
          <ol className="steps">
            <li><p>Open your game in the <Away to="https://play.google.com/console">Play Console</Away>, and go to its Play Games Services configuration.</p></li>
            <li><p><Away to="https://developer.android.com/games/pgs/android/server-access">Add a credential of type “Game server”</Away>. It makes an OAuth client of type “Web application”.</p></li>
            <li><p>Copy the client ID and the client secret of that client from the Google Cloud console to this page.</p></li>
          </ol>
        </details>
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <div><Button type="submit" kind="main" {...save.button} disabled={!ready}>{known ? "Save the new secret" : "Add the client"}</Button></div>
      </form>
      {/* Beside the form and not in it, or the answer to the question would also send the form. */}
      {asked && (
        <Ask title="Remove this client?" yes="Remove the client" busy={drop.busy} problem={drop.problem} onYes={() => drop.act(asked)} onNo={() => (setAsked(undefined), drop.clear())}>
          <p>New sign-ins with <span className="mono">{asked}</span> stop at once. Players who are signed in stay so. To add it again, you need its secret.</p>
        </Ask>
      )}
    </Provider>
  );
}

const wrongKey = (typed: string) => (typed && !STEAM_KEY.form.test(typed) ? STEAM_KEY.says : undefined);
const KEY_FIELD = { type: "password", autoComplete: "new-password", className: "mono", spellCheck: false };

/** Steam needs a publisher key beside the App ID. The server asks Steam before it saves one, and no page shows it again. */
function Steam({ at, apps, onSaved, open }: { at: string; apps: number[]; onSaved: () => Promise<void>; open?: boolean }) {
  const [id, setId] = useState("");
  const [key, setKey] = useState("");
  const [next, setNext] = useState(""); // The new key, in the question.
  const [asked, setAsked] = useState<{ app: number; to: "replace" | "remove" }>();
  const [typed, typedKey, nextKey] = [id.trim(), key.trim(), next.trim()];
  const app = Number(typed);
  const wrongId =
    typed && (!/^\d+$/.test(typed) || app < 1 || app > MOST_STEAM_APP) ? "An App ID is a number, such as 480."
    : typed && apps.includes(app) ? "This app is in the list already. Press “Replace the key” there."
    : typed && apps.length >= MOST_SIGN_IN_IDS ? `A studio can have ${MOST_SIGN_IN_IDS} apps from Steam. Remove one first.`
    : undefined;
  const uses = useData<SteamUses>(`${at}/steam`);
  const all = useApps().data;
  /** The app of ours whose scores go to this Steam app. */
  const sender = (steamApp: number) => {
    const use = uses.data?.uses.find((one) => one.app_id === steamApp);
    return use && (all?.apps.find((one) => one.id === use.app)?.name ?? "An app");
  };
  const steam = useTakeOff(uses, asked?.to === "remove", () => !!sender(asked!.app));
  const send = (method: "PUT" | "DELETE", body: object) => api(`${at}/steam`, { method, body });
  useUnsaved(!!(typed || typedKey));
  const add = useAct(async () => {
    await send("PUT", { app_id: app, key: typedKey });
    setId("");
    setKey("");
    await onSaved();
  }, "Steam accepted the key. Players can sign in with Steam, and an app can now be connected in its settings.");
  const change = useAct(async ({ app, to }: NonNullable<typeof asked>) => {
    await (to === "replace" ? send("PUT", { app_id: app, key: nextKey }) : send("DELETE", { app_id: app, ...steam.sent }));
    await Promise.all([onSaved(), uses.reload()]);
    close();
  }, (_, { to }) => (to === "replace" ? "Steam accepted the new key." : `The app is removed. New sign-ins with it stop now.${steam.off ? " We're asking Steam to remove the scores." : ""}`));
  const close = () => (setAsked(undefined), setNext(""), steam.clear(), change.clear());
  const ready = typed && typedKey && !wrongId && !wrongKey(typedKey);
  return (
    <Provider title="Steam" open={open} state={<Ready n={apps.length} what="app" />}>
      {apps.length > 0 && (
        <ul className="holds">
          {apps.map((one) => (
            <li key={one}>
              <span>App ID <span className="mono">{one}</span>{uses.data && <span className="quiet small long"> · {sender(one) ? `gets the scores of ${sender(one)}` : "no app sends scores to it"}</span>}</span>
              <div className="row">
                <Button kind="plain" disabled={change.busy} onClick={() => setAsked({ app: one, to: "replace" })}>Replace the key<span className="sr"> of {one}</span></Button>
                <Button kind="plain" disabled={change.busy} onClick={() => setAsked({ app: one, to: "remove" })}>Remove<span className="sr"> {one}</span></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="quiet small">This key does two things. Players can sign in with Steam, and an app can send its scores there. The second is off until you connect the app under Settings, Steam.</p>
      {/* Beside the form and not in it, or the answer to the question would also send the form. */}
      <form className="stack" aria-label="Steam" autoComplete="off" onSubmit={(e) => (e.preventDefault(), ready && add.act())}>
        <Field label="App ID" hint="The number of your game on Steam." className="mono" inputMode="numeric" autoComplete="off" value={id} onChange={(to) => (setId(to), add.clear())} wrong={wrongId} />
        <Field label="Publisher key" hint="It can also change and empty your leaderboards on Steam, so give it as few permissions as you can. We store it encrypted and never show it again, and it never belongs in your game." {...KEY_FIELD} value={key} onChange={(to) => (setKey(to), add.clear())} wrong={wrongKey(typedKey)} />
        <details>
          <summary>How to make the key</summary>
          <ol className="steps">
            <li><p>Sign in to <Away to="https://partner.steamgames.com/">Steamworks</Away> as an administrator. Open Users &amp; Permissions, then Manage Groups, and make a new group with only this game in it.</p></li>
            <li><p><Away to="https://partner.steamgames.com/doc/webapi_overview/auth">Create the Web API key</Away> there, and tick only the permission for general API calls. Leave microtransactions, sales data and economy off.</p></li>
            <li><p>Leave the list of allowed IP addresses empty. ScoreRoost has no fixed address, so Steam would refuse its calls.</p></li>
            <li><p>Copy the App ID and the key to this page. ScoreRoost asks Steam if the key works for this app, and saves it only then.</p></li>
          </ol>
        </details>
        <p className="quiet small"><Away to="https://steamcommunity.com/dev/apiterms">Valve's terms</Away> don't let you give this key to anyone outside your company, so only add it if your company runs this copy of ScoreRoost. Before a release, <a href="/docs/sign-in#steam">test the sign-in</a> with a real Steam account.</p>
        {add.problem && <Wrong>{add.problem.message}</Wrong>}
        <div><Button type="submit" kind="main" {...add.button} disabled={!ready}>Add the app</Button></div>
      </form>
      {asked?.to === "replace" && (
        <Ask title="Replace the key?" yes="Save the new key" calm disabled={!nextKey || !!wrongKey(nextKey)} busy={change.busy} problem={change.problem} onYes={() => change.act(asked)} onNo={close}>
          <p>ScoreRoost asks Steam if the new key works for App ID <span className="mono">{asked.app}</span>. If it does, the old key is deleted here. If not, the old one stays.</p>
          <Field label="New publisher key" {...KEY_FIELD} value={next} onChange={(to) => (setNext(to), change.clear())} wrong={wrongKey(nextKey)} />
        </Ask>
      )}
      {asked?.to === "remove" && (
        <Ask title="Remove this app?" yes="Remove the app" disabled={!steam.ready} busy={change.busy} problem={change.problem} onYes={() => change.act(asked)} onNo={close}>
          <p>New sign-ins with App ID <span className="mono">{asked.app}</span> stop at once. Players who are signed in stay so. {steam.off ? "Its key is deleted here once the scores are off Steam" : "Its key is deleted here"}, and you need it to add the app again.{!sender(asked.app) && uses.data && " This changes nothing at Steam."}</p>
          {sender(asked.app) && <p><b className="long">{sender(asked.app)}</b> sends its scores there, and stops with this.</p>}
          {steam.question}
        </Ask>
      )}
    </Provider>
  );
}
