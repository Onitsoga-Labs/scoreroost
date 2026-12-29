import { type FormEvent, Fragment, type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { OutsideKeyInfo, PurchaseShown, PurchasesOfApp, PurchasesOfPlayer, Rewards, SavedRewards } from "../worker/contract";
import { PURCHASES } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { Rules } from "./boards";
import { useRows } from "./motion";
import { idsIn } from "./message-draft";
import { Turn } from "./player-settings";
import { CheckFirst } from "./privacy";
import { useNames } from "./reward-kit";
import { Gone, SaveRow, keyOf, usePost } from "./shared";
import "./settings.css";
import "./items.css";
import { Ask, Button, Check, Code, Empty, Field, Go, Icon, Id, Loaded, Num, Page, Part, Pick, Sign, State, Suggest, Trouble, Views, When, Wrong, count, putIn, takeOut, wrongNumber } from "./ui";
import { SaveRow as Unsaved, useUnsaved } from "./unsaved";
import { APP_VIEWS } from "./views";

/*
 * Purchases at Apple and Google: what each product gives, the last ones that counted, and what the two stores need.
 * No page shows a price, a store's number or a token, because the app keeps none.
 */

type Product = Rewards["products"][number];
type Settings = NonNullable<Rewards["purchases"]>;
type Kind = Product["kind"];

const STORE = { apple: "Apple", google: "Google" } as const;
const KIND: Record<Kind, string> = { once: "Can be bought again", permanent: "Bought once", subscription: "Subscription" };
const WRONG: Record<string, string> = {
  refused: "Google refuses this key. Make a new one in Google Cloud, remove this one and add the new one.",
  no_access: "Google doesn't let this key see your purchases. In the Play Console, check the rights of its service account.",
  no_confirm: "Google doesn't let this key confirm purchases, so it gives the money back after 3 days. In the Play Console, let its service account manage orders and subscriptions.",
  unreachable: "Google didn't answer the last time. Your copy tries again by itself.",
};

type Gifts = PurchaseShown["short"];
const gift = (one: Gifts[number]) => ("item" in one ? one.item : "currency" in one ? one.currency : one.goal);
/** "100 Gems, 1 Hat": by their titles, or by their keys without the setup. */
const Gives = ({ of, setup }: { of: Gifts; setup?: Rewards }) => (
  <span className="long">
    {of.map((one, i) => {
      const thing = setup && ("item" in one ? setup.items : setup.currencies).find(({ key }) => key === gift(one));
      return <span key={`${"item" in one} ${gift(one)}`}>{i > 0 && ", "}<b>{"amount" in one && count(one.amount)}</b> {thing?.title ?? <span className="mono">{gift(one)}</span>}</span>;
    })}
  </span>
);

const why = (app: ReturnType<typeof useApp>["app"], what: string) => (app.may.manage ? "This app takes no change now." : `An owner or an admin of ${app.workspace.name} can ${what}.`);

/* ---- The page. ---- */

export function Purchases() {
  const { app, at } = useApp();
  // The settings are not read again by a clock: that would take away what somebody types in them.
  const setup = useData<Rewards>(`${at}/setup`);
  const last = useData<PurchasesOfApp>(`${at}/purchases`, 30_000);
  const change = app.may.manage && app.status === "live";
  const on = !!setup.data?.purchases;
  const base = `/app/${app.id}/purchases`;
  const reload = async () => void (await Promise.all([setup.reload(), last.reload()]));
  const more = change && on && setup.data!.products.length > 0 && setup.data!.products.length < PURCHASES.products;
  return (
    <Page title="Purchases" about="Your game sells through Apple or Google. ScoreRoost checks each purchase with the store and gives the player what you set here." action={more && <Go to={`${base}/+new`} icon="plus">New product</Go>}>
      <Loaded from={setup} height="24rem">
        {(setup) => {
          const products = () => <Products setup={setup} change={change && !!setup.purchases} />;
          const settings = () => <Setting setup={setup} last={last} reload={reload} />;
          // Gone once this app has a purchase that was no test.
          const untried = !last.data?.last.some((one) => !one.test) && (
            <div className="note">
              <Icon name="flask" />
              <p>ScoreRoost has never been tested with a real purchase at Apple or Google. Buy each product once as a test before you sell it. <a href="/docs/purchases#try">How to test</a></p>
            </div>
          );
          return setup.purchases ? (
            <div className="stack wide">
              {untried}
              <Views
                label="Purchases"
                base={base}
                views={APP_VIEWS.purchases}
                of={{ "+products": setup.products.length || undefined }}
                show={{
                  "": () => (
                    <Loaded from={last} height="12rem">
                      {(last) => (
                        <div className="stack wide">
                          <Left setup={setup} last={last} />
                          <Last last={last} setup={setup} />
                        </div>
                      )}
                    </Loaded>
                  ),
                  "+products": products,
                  "+settings": settings,
                }}
              />
            </div>
          ) : (
            <div className="stack wide">
              <Empty sign="purchase" title="Purchases are off">
                <p className="quiet">With purchases on, a player buys gems, a hat or a season pass from the store in your game, and ScoreRoost gives it to them.{change && " Start by turning purchases on below, then add your game's ID at Apple or Google."}</p>
                {!change && <p className="quiet">{why(app, "turn them on")}</p>}
              </Empty>
              {settings()}
              {setup.products.length > 0 && (
                <>
                  {untried}
                  {products()}
                  <Loaded from={last} height="12rem">{(last) => <Last last={last} setup={setup} />}</Loaded>
                </>
              )}
            </div>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** What still stands between this app and its first purchase, each with the way there. */
export function leftToDo(setup: Rewards, last: PurchasesOfApp, app: string): { says: string; to: string; go: string }[] {
  const settings = setup.purchases;
  if (!settings) return [];
  const sold = setup.products.filter(({ off }) => !off);
  const { apple, google } = settings;
  const key = last.google_key;
  const stores = `/app/${app}/purchases/+settings`;
  return [
    ...(!setup.products.length ? [{ says: "You have no product yet, so there is nothing to buy.", to: `/app/${app}/purchases/+products`, go: "Add a product" }] : []),
    ...(!apple.length && google === null ? [{ says: "Name your game at a store. Until then, no purchase is taken.", to: stores, go: "Add its ID" }] : []),
    ...(!apple.length && google !== null && sold.some(({ apple }) => apple) ? [{ says: "You sell a product at Apple, and no bundle ID is saved.", to: stores, go: "Add the bundle ID" }] : []),
    ...(google === null && apple.length && sold.some(({ google }) => google) ? [{ says: "You sell a product at Google, and no package name is saved.", to: stores, go: "Add the package name" }] : []),
    ...(google !== null && !key ? [{ says: "Add Google's key. Until then, purchases at Google wait, and Google gives the money back after 3 days.", to: stores, go: "Add the key" }] : []),
    ...(google !== null && key && key.package !== google ? [{ says: `Google's key is for ${key.package}, and your game is ${google}.`, to: stores, go: "See the key" }] : []),
    ...(google !== null && key?.package === google && key.wrong ? [{ says: WRONG[key.wrong] ?? WRONG.unreachable!, to: stores, go: "See the key" }] : []),
    ...(apple.length && !last.apple_address ? [{ says: "Apple reports refunds to an address with a public key in it, and this app has no public key.", to: `/app/${app}/keys/public`, go: "Make a public key" }] : []),
  ];
}

function Left({ setup, last }: { setup: Rewards; last: PurchasesOfApp }) {
  const { app } = useApp();
  const left = leftToDo(setup, last, app.id);
  if (!left.length) return null;
  return (
    <Part sign="warning" title="What's left to do">
      <ul className="holds">
        {left.map(({ says, to, go }) => (
          <li key={says}>
            <div className="stack tight"><p className="long">{says}</p></div>
            {app.may.manage && <Go to={to}>{go}</Go>}
          </li>
        ))}
      </ul>
    </Part>
  );
}

/** A long id breaks after a dot, where the store's own pages have its parts. */
const Dotted = ({ children }: { children: string }) => <>{children.split(/(?<=\.)/).map((part, i) => <Fragment key={i}>{part}<wbr /></Fragment>)}</>;

function Products({ setup, change }: { setup: Rewards; change: boolean }) {
  const { app } = useApp();
  const rows = useRows<HTMLTableSectionElement>();
  const { products } = setup;
  if (!products.length)
    return (
      <Part sign="purchase" title="Products" alone>
        <Empty title="No product yet">
          <p className="quiet">A product joins what you sell in the store with what the player gets here.</p>
          {!setup.currencies.length && !setup.items.length ? (
            <>
              <p className="quiet">It gives a currency or an item, so make one of them first.</p>
              {change && <div className="row"><Go to={`/app/${app.id}/rewards/currencies/+new`} kind="main" icon="plus">New currency</Go><Go to={`/app/${app.id}/items/+new`} icon="plus">New item</Go></div>}
            </>
          ) : (
            change && <div><Go to={`/app/${app.id}/purchases/+new`} kind="main" icon="plus">New product</Go></div>
          )}
          {!change && <p className="quiet">{why(app, "add one")}</p>}
        </Empty>
      </Part>
    );
  return (
    <Part sign="purchase" title="Products" alone>
      <table className="table items">
        <caption className="sr">Products and what each one gives</caption>
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col">Gives</th>
            <th scope="col">ID in the store</th>
            {change && <th scope="col"><span className="sr">What you can do</span></th>}
          </tr>
        </thead>
        <tbody ref={rows}>
          {products.map((one) => (
            <tr key={one.key}>
              <td data-name="Product">
                <div className="stack tight">
                  <b className="long">{one.title}</b>
                  <span className="quiet small"><span className="mono">{one.key}</span> · {KIND[one.kind]}</span>
                  {one.off && <State is="none">off</State>}
                </div>
              </td>
              <td data-name="Gives"><Gives of={one.gives} setup={setup} /></td>
              <td data-name="ID in the store">
                <div className="stack tight">{(["apple", "google"] as const).map((store) => one[store] && <span key={store} className="long"><span className="quiet small">{STORE[store]}</span> <code className="long"><Dotted>{one[store]}</Dotted></code></span>)}</div>
              </td>
              {change && <td className="end"><Go to={`/app/${app.id}/purchases/${one.key}`} kind="plain">Change<span className="sr"> {one.title}</span></Go></td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="quiet small">
        {products.length} of {PURCHASES.products} products.{!change && ` ${!setup.purchases ? "Turn on purchases to change them." : why(app, "change them")}`}
      </p>
    </Part>
  );
}

function Last({ last, setup }: { last: PurchasesOfApp; setup: Rewards }) {
  const { bought, refunded } = last.today;
  return (
    <Part sign="clock" title="Last purchases" side={<span className="quiet">Today: {count(bought)} bought or renewed, {count(refunded)} refunded</span>}>
      {last.last.length ? (
        <>
          <Bought list={last.last} setup={setup} players />
          <p className="quiet small">The newest {PURCHASES.shown} at most. For all purchases of one player, open the player. The day ends at midnight UTC.</p>
        </>
      ) : (
        <Empty title="No purchase yet">
          <p className="quiet">One shows here as soon as Apple or Google confirms it.</p>
        </Empty>
      )}
    </Part>
  );
}

/** Purchases as rows. What a refund could not take back stands beside the refund. Without `setup` it reads the titles itself. */
function Bought({ list, setup: given, players }: { list: (PurchaseShown & { player?: string | null })[]; setup?: Rewards; players?: boolean }) {
  const { app, at } = useApp();
  const own = useData<Rewards>(given ? null : `${at}/setup`);
  const setup = given ?? own.data;
  const now = Date.now(); // The times of a purchase are by the clock of the store, also in a test app whose clock moved.
  return (
    <table className="table items">
      <caption className="sr">Purchases, the newest first</caption>
      <thead>
        <tr>
          <th scope="col">Product</th>
          {players && <th scope="col">Player</th>}
          <th scope="col">Store</th>
          <th scope="col">Bought</th>
          <th scope="col">State</th>
        </tr>
      </thead>
      <tbody>
        {list.map((one, i) => (
          <tr key={`${one.bought_at} ${one.product} ${one.player} ${i}`}>
            <td data-name="Product"><span className="long"><b>{setup?.products.find(({ key }) => key === one.product)?.title ?? <span className="mono">{one.product}</span>}</b>{one.quantity > 1 && ` × ${count(one.quantity)}`}</span></td>
            {players && <td data-name="Player">{one.player ? <Link className="whole mono long" to={`/app/${app.id}/players#${encodeURIComponent(one.player)}`}>{one.player}</Link> : <span className="quiet">deleted</span>}</td>}
            <td data-name="Store">{STORE[one.store]}</td>
            <td data-name="Bought"><When time={one.bought_at} /></td>
            <td data-name="State">
              <div className="stack tight">
                {one.refunded_at ? <span><State is="warn">refunded</State> <span className="quiet small"><When time={one.refunded_at} /></span></span> : one.ends_at && Date.parse(one.ends_at) <= now ? <State is="none">ended</State> : <State is="good">{one.ends_at ? "active" : "given"}</State>}
                {one.ends_at && !one.refunded_at && Date.parse(one.ends_at) > now && <span className="quiet small">until <span className="mono">{one.ends_at.slice(0, 10)}</span></span>}
                {one.short.length > 0 && <span className="small">Used up, so not taken back: <Gives of={one.short} setup={setup} /></span>}
                {one.test && <State is="none" icon="flask">test</State>}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** On the page of a player. An app that never sold anything does not ask. */
export const PurchasesOf = ({ player }: { player: string }) => (useApp().app.sells ? <OfPlayer player={player} /> : null);
function OfPlayer({ player }: { player: string }) {
  const { at } = useApp();
  const from = usePost(() => api<PurchasesOfPlayer>(`${at}/players/purchases`, { method: "POST", body: { player } }));
  if (from.problem) return <Part sign="purchase" title="Purchases"><Trouble problem={from.problem} retry={from.reload} /></Part>;
  if (!from.data?.purchases.length) return null;
  return (
    <Part sign="purchase" title="Purchases">
      <Bought list={from.data.purchases} />
      {from.data.purchases.length >= PURCHASES.listed && <p className="quiet small">The newest {PURCHASES.listed} at most.</p>}
    </Part>
  );
}

/* ---- On and off, and what the stores need. ---- */

type From = { data?: PurchasesOfApp; reload: () => Promise<void> };

function Setting({ setup, last, reload }: { setup: Rewards; last: From; reload: () => Promise<void> }) {
  const { app, at, reload: again } = useApp();
  const change = app.may.manage && app.status === "live";
  const now = setup.purchases;
  const [asked, setAsked] = useState(false);
  const save = useAct(async (on: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { purchases: on ? {} : null, check: false } });
    await reload();
    void again(); // The page of a player asks only an app that sells.
    setAsked(false);
  }, (_, on) => (on ? "Purchases are on. Name your game at a store next." : "Purchases are off."));
  return (
    <Part sign="appSettings" title="Settings" alone>
      {app.for_children && <p className="quiet">This app is made for children, so purchases stay off. <Link to={`/app/${app.id}/settings/privacy#children`}>Change the answer</Link></p>}
      <div className="turns">
        <Turn id="on" name="Purchases" needs="purchases" on={!!now} disabled={!change || save.busy} onChange={(on) => (on ? save.act(true) : setAsked(true))} about={<>Each purchase is checked with Apple or Google, given once, and taken back after a refund. <a href="/docs/purchases">How to build it</a></>}>
          {!app.for_children && <CheckFirst of="purchases" />}
          {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
        </Turn>
      </div>
      {(now || last.data?.google_key) && (
        <div className="stack stores">
          {now && (change ? <Stores key={JSON.stringify(now)} now={now} reload={reload} /> : <Facts now={now} />)}
          {now && now.apple.length > 0 && last.data && <Apple address={last.data.apple_address} test={now.test} />}
          {last.data && (now?.google || last.data.google_key) && <GoogleKey now={last.data.google_key} name={now?.google ?? null} reload={last.reload} change={change} />}
        </div>
      )}
      {asked && (
        <Ask sign="stop" title="Turn off purchases?" yes="Turn them off" busy={save.busy} problem={save.problem} onYes={() => save.act(false)} onNo={() => (setAsked(false), save.clear())}>
          <p>No new purchase counts from then on, even if the player has paid already. Google gives the money back after 3 days, and Apple doesn't by itself. So stop selling in your game first.</p>
          <p>Players keep what they bought, and refunds are still taken back. The products stay here. The bundle IDs, the package name and who may send a purchase are forgotten.</p>
        </Ask>
      )}
    </Part>
  );
}

const FROM: { value: Settings["from"]; label: string; about: string }[] = [
  { value: "server", label: "Your server", about: "The safest way, because your server knows who the player is." },
  { value: "signed_in", label: "The game, for players who signed in", about: "Guests have to sign in before they buy." },
  { value: "everyone", label: "The game, for every player", about: "Guests can buy too. What they bought is on the device until they sign in." },
];

/** For who may only read. */
const Facts = ({ now }: { now: Settings }) => (
  <dl className="facts small-facts">
    <div><dt>Bundle IDs at Apple</dt><dd className="long">{now.apple.join(", ") || "none"}</dd></div>
    <div><dt>Package name at Google</dt><dd className="long">{now.google ?? "none"}</dd></div>
    <div><dt>Who sends a purchase</dt><dd>{FROM.find(({ value }) => value === now.from)!.label}</dd></div>
    <div><dt>Test purchases</dt><dd>{now.test ? "count" : "don't count"}</dd></div>
  </dl>
);

function Stores({ now, reload }: { now: Settings; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const [apple, setApple] = useState(now.apple.join("\n"));
  const [google, setGoogle] = useState(now.google ?? "");
  const [from, setFrom] = useState(now.from);
  const [test, setTest] = useState(now.test);
  const [asked, setAsked] = useState(false);
  const bundles = idsIn(apple);
  const next: Settings = { apple: bundles, google: google.trim() || null, from, test };
  const wrong = bundles.length > PURCHASES.bundles ? `An app can have ${PURCHASES.bundles} bundle IDs.` : undefined;
  const same = JSON.stringify(next) === JSON.stringify({ apple: now.apple, google: now.google, from: now.from, test: now.test });
  // Only what the person changed goes back as they typed it. The rest is read again, so that a change of somebody else stays.
  const save = useAct(async () => {
    const fresh = (await api<Rewards>(`${at}/setup`)).purchases ?? now;
    const changed = (Object.keys(next) as (keyof Settings)[]).filter((name) => JSON.stringify(next[name]) !== JSON.stringify(now[name]));
    await api(`${at}/setup`, { method: "POST", body: { purchases: { ...fresh, ...Object.fromEntries(changed.map((name) => [name, next[name]])) }, check: false } });
    await reload();
    setAsked(false);
  }, "The settings for purchases are saved.");
  const undo = () => (setApple(now.apple.join("\n")), setGoogle(now.google ?? ""), setFrom(now.from), setTest(now.test), save.clear());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (wrong || same) return;
    // From then on a test purchase gives real things in the live app.
    if (test && !now.test && !app.test_of) setAsked(true);
    else void save.act();
  };
  return (
    <>
      <form className="stack wide" onSubmit={submit}>
        <Field label="Bundle IDs at Apple" hint="One on each line, such as com.example.game. Leave it empty if you don't sell there." className="mono" rows={2} value={apple} onChange={setApple} wrong={wrong} />
        <Field label="Package name at Google" hint="The application ID of your Android game, such as com.example.game." className="mono" autoComplete="off" spellCheck={false} value={google} onChange={setGoogle} />
        <Pick label="Who sends a purchase to ScoreRoost" value={from} onChange={setFrom} options={FROM} />
        {app.test_of ? (
          <p className="quiet">A test app takes test purchases only.</p>
        ) : (
          <fieldset className="field">
            <legend>Test purchases</legend>
            <Check label="Count them in this app too" about="Apple's reviewers and TestFlight buy without paying. Turn this on while they test, because their purchases then give for real." checked={test} onChange={setTest} />
          </fieldset>
        )}
        {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
        <Unsaved dirty={!same} {...save.button} disabled={!!wrong} onUndo={undo}>Save the settings</Unsaved>
      </form>
      {asked && (
        <Ask title="Count test purchases in the live app?" yes="Count them" busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          <p>Everyone who can buy as a tester then gets your products without paying. Turn it off again after the review.</p>
        </Ask>
      )}
    </>
  );
}

const Away = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>;

/** Apple needs no key: it signs each purchase. It only has to know where refunds go. */
function Apple({ address, test }: { address: string | null; test: boolean }) {
  const { app } = useApp();
  const where = app.test_of ? "paste it for the sandbox" : test ? "paste it for production and for the sandbox" : "paste it for production"; // Apple has one address of each, and the two apps share them.
  return (
    <section className="stack" aria-labelledby="apple-refunds">
      <h3 id="apple-refunds">Refunds at Apple</h3>
      {address ? (
        <>
          <p className="quiet">Apple tells your copy about a refund at this address. In App Store Connect, open your app, then App Information, and <Away to="https://developer.apple.com/help/app-store-connect/configure-in-app-purchase-settings/enter-server-urls-for-app-store-server-notifications">{where}</Away>. Choose version 2.</p>
          <p className="quiet">{app.test_of ? "Never paste this one for production. Real refunds have to reach your live app, so its address goes there." : test ? "This app takes test purchases now, so it needs the sandbox too. When you turn that off, paste the address of your test app for the sandbox." : "For the sandbox, paste the address of your test app. It is on the Purchases page of that app."}</p>
          <Code what="the address for Apple" wrap>{address}</Code>
          <p className="quiet small">It has the oldest live public key of this app in it. If you stop that key, paste the new address there, or refunds don't arrive.</p>
        </>
      ) : (
        <p className="quiet">Apple reports refunds to an address with a public key in it. <Link to={`/app/${app.id}/keys/public`}>Make a public key</Link>, then the address shows here.</p>
      )}
    </section>
  );
}

const keyWrong = (typed: string) => {
  if (!typed) return undefined;
  try {
    const file = JSON.parse(typed) as { type?: unknown } | null;
    if (file?.type === "service_account") return undefined;
  } catch {} // The words below say it. The error can hold a part of the key.
  return "This is not the whole file. Open the JSON file in a text editor, and copy all of it.";
};

/** Google answers only somebody with a key. It goes in here, and no page shows it again. */
function GoogleKey({ now, name, reload, change }: { now: PurchasesOfApp["google_key"]; name: string | null; reload: () => Promise<void>; change: boolean }) {
  const { app } = useApp();
  const at = `/api/studios/${encodeURIComponent(app.workspace.id)}/outside-keys`;
  const [file, setFile] = useState("");
  const [asked, setAsked] = useState(false);
  const typed = file.trim();
  const wrong = keyWrong(typed);
  useUnsaved(!!typed);
  const add = useAct(async () => {
    await api(at, { method: "POST", body: { kind: "google_purchases", app: app.id, package: name, file: typed } });
    setFile("");
    await reload();
  }, "The key is saved. Google hasn't been asked yet, so send a test purchase next.");
  const drop = useAct(async () => {
    // Its id is only for who may take it away.
    const { keys } = await api<{ keys: OutsideKeyInfo[] }>(at);
    const mine = keys.find((key) => key.kind === "google_purchases" && key.app === app.id);
    if (mine) await api(at, { method: "DELETE", body: { id: mine.id } });
    await reload();
    setAsked(false);
  }, "The key is removed.");
  const fits = now && (name === null || now.package === name);
  return (
    <section className="stack" aria-labelledby="google-key">
      <div className="row">
        <h3 id="google-key"><span className="signed"><Sign of="key" />Google's key</span></h3>
        {!now ? <State is="none">not set up</State> : !fits || now.wrong ? <State is="warn">needs a look</State> : <State is="good">saved</State>}
      </div>
      {now ? (
        <>
          <ul className="holds">
            <li>
              <div className="stack tight">
                <span>For <Id what="the package name">{now.package}</Id></span>
                {!fits && <p>Your game's package name is <span className="mono long">{name}</span>, so this key isn't used. Remove it, and add one for that game.</p>}
                {fits && now.wrong && <p>{WRONG[now.wrong] ?? WRONG.unreachable}</p>}
              </div>
              {app.may.clear && <Button kind="plain" icon="trash" onClick={() => setAsked(true)}>Remove<span className="sr"> Google's key</span></Button>}
            </li>
          </ul>
          <p className="quiet small">It is stored encrypted, and no page shows it. To replace it, remove it and add the new one.</p>
        </>
      ) : change && name ? (
        <form className="stack" autoComplete="off" onSubmit={(e) => (e.preventDefault(), typed && !wrong && void add.act())}>
          <Field label="Key file of the service account" hint="Open the JSON file in a text editor, copy all of it and paste it here. It is stored encrypted, and no page shows it again. Never put it in your game." type="password" autoComplete="new-password" className="mono" spellCheck={false} value={file} onChange={(to) => (setFile(to), add.clear())} wrong={wrong} />
          <details>
            <summary>Where to get it</summary>
            <ol className="steps">
              <li><p>In Google Cloud, <Away to="https://developers.google.com/android-publisher/getting_started">turn on the Google Play Developer API and make a service account</Away>.</p></li>
              <li><p>Make a key of type JSON for it. The browser saves a file.</p></li>
              <li><p>In the Play Console, invite the email address of the service account as a user. Let it see financial data, and manage orders and subscriptions. It needs both: one for refunds, one to confirm purchases.</p></li>
              <li><p>Paste the file here, then delete it from your computer.</p></li>
            </ol>
          </details>
          {add.problem && <Wrong>{add.problem.message}</Wrong>}
          <div><Button type="submit" kind="main" {...add.button} disabled={!typed || !!wrong}>Add the key</Button></div>
        </form>
      ) : (
        <p className="quiet">{why(app, "add it")}</p>
      )}
      {asked && (
        <Ask sign="delete" title="Remove Google's key?" yes="Remove the key" busy={drop.busy} problem={drop.problem} onYes={drop.act} onNo={() => (setAsked(false), drop.clear())}>
          <p>Until you add another one, no purchase at Google counts and no refund is taken back. Google gives the money back for a purchase that waits 3 days.</p>
          <p>You need the file to add this key again. In Google Cloud the key still works until you delete it there.</p>
        </Ask>
      )}
    </section>
  );
}

/* ---- The form of a product. ---- */

const None = (props: { title: string; text: string }) => <Gone {...props} to={`/app/${useApp().app.id}/purchases`} label="See the purchases" />;

export function EditProduct() {
  const { key } = useParams();
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  if (!app.may.manage) return <None title="Products" text={`Your role in ${app.workspace.name} does not allow you to change a product. Ask its owner or an admin.`} />;
  if (app.status !== "live") return <None title="Products" text="This app takes no change now." />;
  return (
    <Loaded from={setup} height="60vh">
      {(setup) => {
        const old = setup.products.find((one) => one.key === key);
        if (key && !old) return <None title="No product here" text="This app has none with that key." />;
        if (!setup.purchases) return <None title="Products" text="Purchases are off. Turn them on first." />;
        if (!key && setup.products.length >= PURCHASES.products) return <None title="Products" text={`An app can have ${PURCHASES.products} products. Change one that you sell no more.`} />;
        return <Form key={key ?? ""} old={old} setup={setup} />;
      }}
    </Loaded>
  );
}

type Line = { is: "currency" | "item"; key: string; amount: string };

function Form({ old, setup }: { old?: Product; setup: Rewards }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const names = useNames(setup.products, old, "Such as 100 gems.", "A purchase of it at the store still counts, so take it out of the store too.");
  const { currencies } = setup;
  const { items } = setup;
  const lone = items.filter(({ stack, holds }) => !stack && !holds); // A player has one of it, or none.
  const [kind, setKind] = useState<Kind>(old?.kind ?? "once");
  const [apple, setApple] = useState(old?.apple ?? "");
  const [google, setGoogle] = useState(old?.google ?? "");
  const things = kind === "once" ? items : lone;
  const blank = (used: Line[]): Line => {
    const free = kind === "once" ? currencies.find(({ key }) => !used.some((one) => one.is === "currency" && one.key === key)) : undefined;
    return free ? { is: "currency", key: free.key, amount: "" } : { is: "item", key: "", amount: "1" };
  };
  const [gives, setGives] = useState<Line[]>(() => old?.gives.map((one) => ({ is: "item" in one ? "item" as const : "currency" as const, key: gift(one), amount: String(one.amount) })) ?? [blank([])]);
  const put = (i: number, part: Partial<Line>) => setGives((all) => all.map((one, at) => (at === i ? { ...one, ...part } : one)));
  const toKind = (next: Kind) => {
    setKind(next);
    if (next === "once") return;
    // Only what can move to another player and end stays.
    setGives((all) => {
      const left = all.filter((one) => one.is === "item" && lone.some(({ key }) => key === one.key));
      return left.length ? left : [{ is: "item", key: "", amount: "1" }];
    });
  };
  const twice = new Set(gives.map(({ is, key }) => `${is} ${key}`)).size < gives.length;
  const known = gives.every(({ is, key }) => (is === "currency" ? currencies : things).some((one) => one.key === key));
  const fits = gives.length > 0 && known && !twice && gives.every(({ amount }) => !wrongNumber(amount, 1, 1e9));
  const [atApple, atGoogle] = [apple.trim(), google.trim()];
  const item =
    names.ok && !names.taken && fits && (atApple || atGoogle)
      ? { description: null, icon: null, banner: null, ...old, key: names.key, title: names.title, off: names.off, kind, apple: atApple || null, google: atGoogle || null, gives: gives.map(({ is, key, amount }) => ({ [is]: key, amount: Number(amount) })) }
      : null;
  // The server says what it does, so that this page and the engine cannot disagree.
  const { said, wrong } = useCheck<SavedRewards>(`${at}/setup`, item ? JSON.stringify({ products: [item], check: true }) : "");
  const reads = said?.products?.[0]?.reads;
  const refused = item ? wrong : undefined;
  const lacks = names.needs || (names.taken ? "Write another key." : !atApple && !atGoogle ? "Add the ID of the product at Apple or Google." : twice ? "Name each currency and each item once." : !fits ? "Say what it gives, and how much." : "One field is not right yet.");
  const back = `/app/${app.id}/purchases/+products`;
  const typedNow = JSON.stringify([names.title, names.key, names.off, kind, apple, google, gives.map(({ is, key, amount }) => [is, key, amount])]);
  const [began] = useState(typedNow);
  const dirty = typedNow !== began;
  useUnsaved(dirty && !old); // The row of a change says it itself.
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { products: [item], check: false } });
    go(back);
  }, `The product is ${old ? "saved" : "made"}.`);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (item && !refused) void save.act();
  };
  return (
    <Page logo={<Sign of="purchase" />} title={old ? `Change ${old.title}` : "New product"}>
      <form className="sheet" onSubmit={submit}>
        <div className="stack wide">
          {names.fields}
          <Pick
            label="What kind of product"
            hint={!lone.length && <>The last two can end or move to another player, so they give an item that a player has once. This app has no such item yet, so <Link to={`/app/${app.id}/items/+new`}>make one</Link> first.</>}
            value={kind}
            onChange={toKind}
            options={[
              { value: "once", label: KIND.once, about: "A consumable, such as 100 gems." },
              { value: "permanent", label: KIND.permanent, about: "A non-consumable, such as a hat. The player keeps it.", disabled: !lone.length && kind !== "permanent" },
              { value: "subscription", label: KIND.subscription, about: "It gives an item until the paid time ends.", disabled: !lone.length && kind !== "subscription" },
            ]}
          />
          <Field label="Product ID at Apple" hint="The same as in App Store Connect. Leave it empty if you don't sell it there." className="mono" autoComplete="off" spellCheck={false} value={apple} onChange={setApple} />
          <Field label="Product ID at Google" hint="The same as in the Play Console." className="mono" autoComplete="off" spellCheck={false} value={google} onChange={setGoogle} />
          <fieldset className="field">
            <legend>What it gives</legend>
            {!currencies.length && !items.length && <p className="hint">A product gives a currency or an item. <Link to={`/app/${app.id}/rewards/currencies/+new`}>Make a currency</Link> or <Link to={`/app/${app.id}/items/+new`}>an item</Link> first.</p>}
            <div className="stack">
              {gives.map((one, i) => (
                <div key={keyOf(one)} className="gift group" role="group" aria-label={`Part ${i + 1} of what it gives`}>
                  {kind === "once" && currencies.length > 0 && items.length > 0 && <Pick label="What" hideLabel value={one.is} onChange={(is) => put(i, { is, key: is === "currency" ? currencies[0]!.key : "", amount: is === "item" ? "1" : "" })} options={[{ value: "currency", label: "A currency" }, { value: "item", label: "An item" }]} />}
                  {one.is === "currency" ? (
                    currencies.length > 0 && <Pick label="Currency" value={one.key} onChange={(key) => put(i, { key })} options={currencies.map(({ key, title, off }) => ({ value: key, label: off ? `${title} (off)` : title }))} />
                  ) : (
                    things.length > 0 && <Suggest label="Item" className="mono" choices={things.map(({ key, title }) => ({ value: key, about: title }))} value={one.key} onChange={(key) => put(i, { key: key.trim(), ...(lone.some((item) => item.key === key.trim()) && { amount: "1" }) })} wrong={one.key && !things.some(({ key }) => key === one.key) ? "This app has no such item." : undefined} />
                  )}
                  {(one.is === "currency" ? currencies.length > 0 : things.some(({ key, stack }) => key === one.key && stack)) && <Num label="How much" least={1} most={1e9} value={one.amount} onChange={(amount) => put(i, { amount })} />}
                  {gives.length > 1 && <Button kind="plain" icon="trash" aria-label={`Remove part ${i + 1} of what it gives`} onClick={(e) => takeOut(e.currentTarget, () => setGives((all) => all.filter((_, at) => at !== i)))} />}
                </div>
              ))}
              {gives.length < Math.min(PURCHASES.gives, (kind === "once" ? currencies.length : 0) + things.length) && <div><Button icon="plus" data-add="" onClick={() => putIn(() => setGives((all) => [...all, blank(all)]))}>Add something else</Button></div>}
            </div>
          </fieldset>
          {names.onOff}
        </div>
        <aside className="reads">
          <h2>What this product does</h2>
          <div aria-live="polite">{refused ? <Wrong>{refused}</Wrong> : item && reads ? <Rules reads={reads} /> : !item && <p className="quiet">{lacks}</p>}</div>
          {old && <p className="quiet small">A change counts for purchases from now on. Players keep what they bought before.</p>}
          {old ? (
            <>
              {save.problem && <Wrong>{save.problem.message}</Wrong>}
              <Unsaved dirty={dirty} {...save.button} disabled={!item || !!refused}>Save the product</Unsaved>
              <div><Go to={back} kind="plain">Cancel</Go></div>
            </>
          ) : (
            <SaveRow save={save} disabled={!item || !!refused} back={back}>Make the product</SaveRow>
          )}
        </aside>
      </form>
    </Page>
  );
}
