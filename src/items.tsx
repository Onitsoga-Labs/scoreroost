import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import type { ItemLine, ItemLog, ItemOwners, ItemUse, ItemsPage, PlayerItems, Rewards, SavedItems } from "../worker/contract";
import { DEFAULT_ICONS, iconIn } from "../worker/looks";
import { ITEMS } from "../worker/numbers";
import { type Problem, api, useAct, useCheck, useData } from "./api";
import { Words, useApp } from "./app";
import { Token } from "./badge";
import { Moment, Rules, momentOf, written } from "./boards";
import { type GiftDraft, Gifts, type Goods, draftsOf, giftWords, readGifts, titleOf } from "./gift-picker";
import { useLooks } from "./looks";
import { useRows } from "./motion";
import { Turn } from "./player-settings";
import { Need } from "./privacy";
import { undoing, useUndone } from "./progress";
import { More, useDirty, useNames, wrongName } from "./reward-kit";
import { signed } from "./setup-form";
import { Gone, SaveRow, arrive, usePost } from "./shared";
import "./settings.css";
import "./items.css";
import { tell } from "./tell";
import { Ask, Button, Check, Empty, Field, Fold, Go, Loaded, Num, Page, Part, Pick, Sign, State, Suggest, Trouble, When, Wrong, addTo, count, putIn, takeOut, useWayTo, wrongNumber } from "./ui";
import { SaveRow as Unsaved } from "./unsaved";

/* What players can own: the items of an app, a form for an item and for a bundle, and what one player has. worker/app-object/items.ts keeps them. */

const FIND_FROM = 10; // A shorter list is read faster than a word is typed.

/* ---- The page ---- */

/** Whether this person may change items now. What games may use needs an owner or an admin: worker/pages.ts. */
const mayItems = ({ status, may }: ReturnType<typeof useApp>["app"], use: ItemUse) => status === "live" && may.boards && (may.manage || (use?.from ?? "server") === "server");
const whyNot = ({ status, may, workspace }: ReturnType<typeof useApp>["app"]) =>
  status !== "live" ? "This app takes no change now." : may.boards ? "The game can use items, so only an owner or an admin can change them." : `An owner, an admin or a member of ${workspace.name} can change items.`;

export function Items() {
  const { app, at } = useApp();
  const page = useData<ItemsPage>(`${at}/items`, 30_000);
  const setup = useData<Rewards>(`${at}/setup`);
  const owners = useData<ItemOwners>(page.data?.items_owned ? `${at}/items/owners` : null); // Once and not every 30 seconds: it reads all that players own.
  const may = !!page.data && mayItems(app, page.data.item_use);
  return (
    <Page
      title="Items"
      about={<>What players can own in your game, such as a hat or a potion. Prices here are in a currency of your game. To sell an item for real money, add it to a product under <Link to={`/app/${app.id}/purchases`}>Purchases</Link>.</>}
      action={may && page.data!.items.length > 0 && page.data!.items.length < ITEMS.items && <Go to="+new" icon="plus">New item</Go>}
    >
      <Loaded from={page} height="24rem">
        {({ items, items_owned, item_use }) => (
          <>
            {items.length ? (
              <List items={items} owned={items_owned} owners={owners.data?.owners} goods={{ currencies: setup.data?.currencies ?? [], goals: setup.data?.goals ?? [], items }} may={may} />
            ) : (
              <Empty sign="item" title="No items yet">
                <p className="quiet">A hat to wear, a potion to use up, or a pack of several. Players get one as a reward, from a gift code or from your server, or buy it with a currency of your game.</p>
                {may ? (
                  <>
                    <Need of="items" />
                    <div><Go to="+new" kind="main" icon="plus">New item</Go></div>
                  </>
                ) : (
                  <p className="quiet">{whyNot(app)}</p>
                )}
              </Empty>
            )}
            {items.length > 0 && (
              <Fold title="How players get items">
                <p className="quiet">As a <Link to={`/app/${app.id}/rewards`}>reward</Link> or a prize, from a <Link to={`/app/${app.id}/gift-codes`}>gift code</Link>, in a <Link to={`/app/${app.id}/messages`}>message</Link> or from your server. If you set a price, they can buy it with a currency of your game. For real money, add it to a product under <Link to={`/app/${app.id}/purchases`}>Purchases</Link>. <a href="/docs/items">How items work</a></p>
              </Fold>
            )}
            <InGame use={item_use} reload={page.reload} />
          </>
        )}
      </Loaded>
    </Page>
  );
}

/** The two settings of `item_use`: who can use items in the game, and whether others see what is worn. */
function InGame({ use, reload }: { use: ItemUse; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const now = use ?? { from: "server" as const, show: false };
  const [wanted, setWanted] = useState<typeof now>();
  const [asked, setAsked] = useState(false);
  const save = useAct(async (next: typeof now, _: string) => {
    setWanted(next); // The switch shows it at once, and goes back when the server says no.
    try {
      await api(`${at}/setup`, { method: "POST", body: { item_use: next.from === "server" && !next.show ? null : next, check: false } });
      await reload();
      setAsked(false);
    } finally {
      setWanted(undefined);
    }
  }, (_, __, said) => said);
  const { from, show } = wanted ?? now;
  useWayTo("use");
  const stuck = !app.may.manage || app.status !== "live";
  const FROM = { server: "Only your server uses items now.", signed_in: "Players who signed in can use items in the game.", everyone: "Every player can use items in the game." } as const;
  const turn = (to: typeof from) => save.act({ from: to, show }, FROM[to]);
  return (
    <Part sign="appSettings" title="In the game">
      <div className="turns">
        <Turn id="use" name="Let the game use items" on={from !== "server"} disabled={stuck || save.busy} onChange={(on) => turn(on ? "signed_in" : "server")} about={<>Players then buy, use and wear items with a call from the game itself. While it's off, your server does it for them. <a href="/docs/items#who">How it works</a></>}>
          {from !== "server" && (
            <Pick
              label="Which players"
              value={from}
              onChange={turn}
              options={[
                { value: "signed_in", label: "Those who signed in", about: "With Google, Apple or another sign-in of yours.", disabled: stuck || save.busy },
                { value: "everyone", label: "Everyone, guests too", about: "Anyone can make guests, so expect junk.", disabled: stuck || save.busy },
              ]}
            />
          )}
        </Turn>
        <Turn id="show" needs="worn_items" name="Show others what a player wears" on={show} disabled={stuck || save.busy} onChange={(on) => (on ? setAsked(true) : save.act({ from, show: false }, "Nobody else sees what a player wears."))} about="A player's line on boards, in leagues, among friends and in matches then says what they put on." />
      </div>
      {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      {!app.may.manage && <p className="quiet small">Only an owner or an admin of {app.workspace.name} can change this.</p>}
      {asked && (
        <Ask title="Show others what players wear?" yes="Show it" calm busy={save.busy} problem={save.problem} onYes={() => save.act({ from, show: true }, "Others see what a player wears.")} onNo={() => (setAsked(false), save.clear())}>
          <p>It shows for every player who wears something now, also on public boards. Say it in your privacy notice, and tell your players where others see it.</p>
        </Ask>
      )}
    </Part>
  );
}

/** What one is, in a word or two. */
const sortOf = (goods: Goods, { holds, stack, most, slots = [] }: ItemLine) => (
  <div>
    <span className="long">{holds ? `A bundle: ${giftWords(goods, holds)}` : stack ? `Several, up to ${count(most!)} for each player` : "One of a kind"}</span>
    {slots.length > 0 && <p className="quiet small long">where it's worn: {slots.map((slot, i) => <span key={slot}>{i > 0 && ", "}<code>{slot}</code></span>)}</p>}
  </div>
);

/** When it is for sale, by the clock of the app. */
function Sale({ item: { starts, ends } }: { item: ItemLine }) {
  const { app } = useApp();
  const now = Date.now() + (app.ahead ?? 0);
  if (ends && Date.parse(ends) <= now) return <span className="quiet small">sale ended <When time={ends} ahead={app.ahead} /></span>;
  if (starts && Date.parse(starts) > now) return <span className="quiet small">on sale <When time={starts} ahead={app.ahead} /></span>;
  return ends ? <span className="quiet small">sale ends <When time={ends} ahead={app.ahead} /></span> : null;
}

function List({ items, owned, owners, goods, may }: { items: ItemLine[]; owned: number; owners?: Record<string, number>; goods: Goods; may: boolean }) {
  const { app } = useApp();
  const place = useLocation();
  const rows = useRows<HTMLTableSectionElement>();
  const [text, setText] = useState("");
  const typed = text.trim().toLowerCase();
  const shown = items.filter(({ key, title, kind }) => !typed || `${title} ${key} ${kind ?? ""}`.toLowerCase().includes(typed));
  return (
    <div className="stack">
      {(items.length > FIND_FROM || text) && <Field label="Find an item" hideLabel placeholder="Title, key or kind" type="search" autoComplete="off" spellCheck={false} value={text} onChange={setText} />}
      <p className="sr" role="status">{typed && `${shown.length} of ${items.length} items fit`}</p>
      {shown.length ? (
        <table className="table items">
          <caption className="sr">Items</caption>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">What it is</th>
              {owners && <th scope="col" className="n">Players</th>}
              <th scope="col">Price</th>
              {may && <th scope="col"><span className="sr">What you can do</span></th>}
            </tr>
          </thead>
          {/* A long list moves without the motion: each row would be measured and moved on its own. */}
          <tbody ref={shown.length > 100 ? undefined : rows}>
            {shown.map((one) => {
              const named = place.hash === `#item-${one.key}`;
              return (
                <tr key={one.key} id={`item-${one.key}`} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined}>
                  <td data-name="Item">
                    <div className="row beside">
                      <Token icon={iconIn(one.icon)} levels={0} level={one.off ? 0 : 1} size={40} />
                      <div>
                        <b className="long">{one.title}</b>
                        <p className="quiet small"><code className="long">{one.key}</code>{one.kind && <>, <span className="long">{one.kind}</span></>}</p>
                        {(one.off || one.secret) && <p className="small">{one.off && <State is="none">off</State>} {one.secret && <State is="none" icon="eye-slash">secret</State>}</p>}
                      </div>
                    </div>
                  </td>
                  <td data-name="What it is">{sortOf(goods, one)}</td>
                  {owners && <td data-name="Players" className="n">{one.holds ? <span className="quiet">none</span> : count(owners[one.key] ?? 0)}</td>}
                  <td data-name="Price">
                    {one.price ? (
                      <div className="stack tight">
                        <span><b className="mono">{count(one.price.amount)}</b> <span className="long">{titleOf(goods, "currency", one.price.currency)}</span></span>
                        <Sale item={one} />
                      </div>
                    ) : (
                      <span className="quiet">not for sale</span>
                    )}
                  </td>
                  {may && <td className="end"><Go to={one.key} kind="plain">Change<span className="sr"> {one.title}</span></Go></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <Empty title="No item fits">
          <p className="quiet">We looked at the titles, the keys and the kinds.</p>
          <div><Button onClick={() => (document.querySelector<HTMLElement>("input[type=search]")?.focus(), setText(""))}>Show them all</Button></div>
        </Empty>
      )}
      <p className="quiet small">
        {count(items.length)} of {ITEMS.items} items. {owned ? `Players own ${owned >= 10_000 ? "10,000 or more" : count(owned)} in all, with each stack as one.` : "No player owns one yet."} An item can't be deleted, because players may own it. Turn it off instead.
        {!may && ` ${whyNot(app)}`}
      </p>
    </div>
  );
}

/* ---- The form ---- */

const None = (props: { title: string; text: string }) => <Gone {...props} to={`/app/${useApp().app.id}/items`} label="See the items" />;

export function EditItem() {
  const { key } = useParams();
  const { app, at } = useApp();
  const page = useData<ItemsPage>(`${at}/items`);
  const setup = useData<Rewards>(`${at}/setup`);
  if (!setup.data) return <Loaded from={setup} height="60vh">{() => null}</Loaded>;
  const { currencies, goals } = setup.data;
  return (
    <Loaded from={page} height="60vh">
      {({ items, item_use }) => {
        const old = items.find((one) => one.key === key);
        if (!mayItems(app, item_use)) return <None title="Items" text={whyNot(app)} />;
        if (key && !old) return <None title="No item here" text="This app has none with that key." />;
        if (!key && items.length >= ITEMS.items) return <None title="Items" text={`An app can have ${ITEMS.items} items. One that nobody has can be changed into another.`} />;
        return <Form key={key ?? ""} old={old} goods={{ currencies, goals, items }} use={item_use} />;
      }}
    </Loaded>
  );
}

/** A setup names an uploaded picture by its id, and the list has its address. Our usual drawing is no choice. */
const asSaved = (address: string | null) => {
  const icon = address && iconIn(address);
  return !icon || icon === DEFAULT_ICONS.item ? null : icon.replace(/^\/picture\//, "picture:");
};

const SORTS = {
  one: { label: "One of a kind", about: "A hat or a key. A player owns it or doesn't." },
  stack: { label: "Several", about: "Potions or tickets. A player can hold more than one." },
  bundle: { label: "A bundle", about: "Whoever gets it gets everything in it. Nobody owns the bundle itself." },
} as const;

function Form({ old, goods, use }: { old?: ItemLine; goods: Goods; use: ItemUse }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const { currencies, items } = goods;
  const names = useNames(items, old, "Players see it.", "Nobody can get, buy or wear it any more. Players keep what they have, and can use it up. A bundle that holds it is not sold.");
  const looks = useLooks("item", old && { description: old.description, icon: asSaved(old.icon), banner: asSaved(old.banner) }, { title: names.title, hint: "Optional. Say what it does in your game." });
  const [sort, setSort] = useState<keyof typeof SORTS>(old?.holds ? "bundle" : old?.stack ? "stack" : "one");
  const [most, setMost] = useState(old?.stack ? String(old.most) : "99");
  const [places, setPlaces] = useState(() => (old?.slots?.length ? old.slots : [""]).map((at, id) => ({ id, at })));
  const [holds, setHolds] = useState<GiftDraft[]>(() => draftsOf(old?.holds ?? []));
  const usable = currencies.filter(({ key, off }) => !off || key === old?.price?.currency);
  const [sells, setSells] = useState(!!old?.price);
  const [currency, setCurrency] = useState(old?.price?.currency ?? usable[0]?.key ?? "");
  const [amount, setAmount] = useState(old?.price ? String(old.price.amount) : "");
  const [starts, setStarts] = useState(written(old?.starts));
  const [ends, setEnds] = useState(written(old?.ends));
  const [kind, setKind] = useState(old?.kind ?? "");
  const [secret, setSecret] = useState(old?.secret ?? false);

  const slots = [...new Set(items.flatMap((one) => one.slots ?? []))];
  const worn = places.flatMap(({ at }) => at || []);
  const wrongPlace = (place: string, i: number) => wrongName(place) ?? (place && places.findIndex(({ at }) => at === place) < i ? "You named this place already." : undefined);
  const kinds = [...new Set(items.flatMap((one) => one.kind ?? []))];
  const [from, until] = [momentOf(starts), momentOf(ends)];
  const order = from && until && from >= until ? "The sale must end after it starts." : undefined;
  const gifts = readGifts(goods, holds);
  const fits = !wrongName(kind) && (sort === "bundle" ? !!gifts : !places.some(({ at }, i) => wrongPlace(at, i)) && (sort === "one" || (!!most.trim() && !wrongNumber(most, 1, 1e9))));
  const fitsSale = !sells || (!!currency && !!amount.trim() && !wrongNumber(amount, 1, 1e9) && (!starts.trim() || from) && (!ends.trim() || until) && !order);
  const item =
    names.ok && !names.taken && fits && fitsSale
      ? {
          key: names.key,
          title: names.title,
          off: names.off,
          ...looks.settings,
          kind: kind || null,
          ...(sort === "bundle" ? { holds: gifts } : { stack: sort === "stack", ...(sort === "stack" && { most: Number(most) }), slots: worn }),
          price: sells ? { currency, amount: Number(amount) } : null,
          starts: sells ? from : null,
          ends: sells ? until : null,
          secret,
        }
      : null;
  // The server says what it does, so that this page and the engine cannot disagree.
  const { said, wrong } = useCheck<SavedItems>(`${at}/setup`, item ? JSON.stringify({ items: [item], check: true }) : "");
  const reads = said?.items?.[0]?.reads;
  const refused = item ? wrong : undefined;
  const lacks =
    names.needs ||
    (names.taken && "Write another key.") ||
    (sort === "bundle" && !holds.length && "Add what is in the bundle.") ||
    (sells && !currency && "Make a currency for the price first.") ||
    (sells && !amount.trim() && "Write the price.") ||
    "One field is not right yet.";
  const back = `/app/${app.id}/items`;
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { items: [await looks.withPictures(item!)], check: false } });
    go(`${back}#item-${names.key}`);
  }, () => `${names.title} is ${old ? "saved" : "made"}.`);
  const { dirty, typed } = useDirty(!!old, item, looks.picked);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (item && !refused) save.act();
  };
  return (
    <Page logo={<Sign of="item" />} title={old ? `Change ${old.title}` : "New item"} action={<Go to={back} icon="arrow-left">Items</Go>}>
      <form className="sheet" onSubmit={submit} onChange={typed}>
        <div className="stack wide">
          <Pick label="What it is" value={sort} onChange={setSort} options={(Object.keys(SORTS) as (keyof typeof SORTS)[]).map((value) => ({ value, ...SORTS[value] }))} />
          {names.fields}
          {sort === "bundle" && <Gifts label="What is in it" hint={`Up to ${ITEMS.held} things. A single item that the player owns already is left out.`} goods={{ ...goods, items: items.filter(({ key }) => key !== names.key) }} kinds={["item", "currency"]} drafts={holds} onChange={setHolds} />}
          {sort === "stack" && <Num label="How many a player can hold" hint="With more, the rest is left out." least={1} most={1e9} value={most} onChange={setMost} />}
          <fieldset className="field">
            <legend>Price</legend>
            <Check label="Players can buy it" about="With a currency of your game. ScoreRoost checks the price and the balance." checked={sells} onChange={setSells} />
            {sells && (
              <div className="stack price">
                {usable.length ? (
                  <>
                    <Pick label="Currency" value={currency} onChange={setCurrency} options={usable.map(({ key, title }) => ({ value: key, label: title }))} />
                    {usable.find(({ key }) => key === currency)?.levels && <p className="quiet small">This currency has levels, so paying can move a player down a level. For a shop, use one without levels.</p>}
                    <Num label={sort === "stack" ? "How much one costs" : "How much it costs"} least={1} most={1e9} value={amount} onChange={setAmount} />
                  </>
                ) : (
                  <p className="quiet">This app has no currency yet. <Link to={`/app/${app.id}/rewards/currencies/+new`}>Make a currency</Link> first.</p>
                )}
              </div>
            )}
            {sells && (use?.from ?? "server") === "server" && <p className="quiet small">For now, only your server can buy it for a player. To let the game do it, an owner or an admin turns on “Let the game use items” on <Link to={`/app/${app.id}/items#use`}>the Items page</Link>.</p>}
          </fieldset>
          <More has={sort === "bundle" ? "icon, sale dates, kind, secret" : "icon, where it's worn, sale dates"} open={!!order || undefined}>
            {looks.fields}
            {sort !== "bundle" && (
              <fieldset className="field">
                <legend>Where it's worn</legend>
                <p className="hint">Optional. Your own word for a place, such as hat. The API calls it a slot. A player wears one item in each, and an app can have {ITEMS.slots}. Name more places for one that fits several, such as a paint.</p>
                <div className="stack">
                  {places.map(({ id, at }, i) => (
                    <div key={id} className={places.length > 1 ? "gift" : undefined}>
                      <Suggest label={places.length > 1 ? `Place ${i + 1}` : "Place"} className="mono" value={at} onChange={(to) => setPlaces(places.map((one) => (one.id === id ? { id, at: to.trim() } : one)))} maxLength={32} choices={slots.map((value) => ({ value }))} wrong={wrongPlace(at, i)} />
                      {places.length > 1 && <Button kind="plain" icon="trash" aria-label={`Remove ${at || `place ${i + 1}`}`} onClick={(e) => takeOut(e.currentTarget, () => setPlaces(places.filter((one) => one.id !== id)))} />}
                    </div>
                  ))}
                  {worn.length === places.length && places.length < ITEMS.slots && (
                    <div>
                      <Button icon="plus" data-add="" onClick={() => putIn(() => setPlaces([...places, { id: places.at(-1)!.id + 1, at: "" }]))}>Add another place</Button>
                    </div>
                  )}
                </div>
              </fieldset>
            )}
            {sells && usable.length > 0 && (
              <fieldset className="field">
                <legend>Sale dates</legend>
                <p className="hint">Leave both times empty to sell it for good. They are in UTC. Players keep what they own after the sale.</p>
                <div className="pair top">
                  <Moment label="Sale starts" value={starts} onChange={setStarts} />
                  <Moment label="Sale ends" value={ends} onChange={setEnds} />
                </div>
                {order && <Wrong>{order}</Wrong>}
              </fieldset>
            )}
            <Suggest label="Kind" hint="Optional. Your own word for a group, such as weapon, so that your shop can sort them." className="mono" value={kind} onChange={(to) => setKind(to.trim())} maxLength={32} choices={kinds.map((value) => ({ value }))} wrong={wrongName(kind)} />
            <fieldset className="field">
              <legend>Secret</legend>
              <Check label="Leave it out of the public list" about="A player who owns it still sees it, and so does whoever looks into a bundle that holds it." checked={secret} onChange={setSecret} />
            </fieldset>
            {names.onOff}
          </More>
        </div>
        <aside className="reads">
          <h2>What it does</h2>
          <div aria-live="polite">{refused ? <Wrong>{refused}</Wrong> : item && reads ? <Rules reads={reads} /> : <p className="quiet">{lacks}</p>}</div>
          {!items.length && <Need of="items" />}
          {old ? (
            <>
              {save.problem && <Wrong>{save.problem.message}</Wrong>}
              <Unsaved dirty={dirty} {...save.button} disabled={!item || !!refused}>Save the item</Unsaved>
            </>
          ) : (
            <SaveRow save={save} disabled={!item || !!refused} back={back}>Make the item</SaveRow>
          )}
        </aside>
      </form>
    </Page>
  );
}

/* ---- One player ---- */

/** Why an amount changed, from the code in its line. */
const why = (code: string) => {
  const [kind, ...rest] = code.split(":");
  const name = `\`${rest.join(":")}\``;
  const WHY: Record<string, string> = { call: `by your server or on this page, ${name}`, buy: `bought ${name}`, use: "used", goal: `from the achievement ${name}`, rule: `by the rule ${name}`, prize: `a prize on the board ${name}`, code: `with the gift code ${name}`, merge: "from a merge", ended: "its time was over", purchase: `bought at a store, ${name}`, refund: `taken back after a store refund, ${name}`, tournament: `a prize in the tournament \`${rest[0]}\``, message: "a gift in a message", news: "a gift in news" };
  return WHY[kind!] ?? code;
};

/** What a player owns. It asks for nothing about the player while the app has no items. */
export function ItemsOf({ player }: { player: string }) {
  const { at } = useApp();
  const page = useData<ItemsPage>(`${at}/items`);
  if (page.problem && !page.data) return <Part sign="item" title="Items"><Trouble problem={page.problem} retry={page.reload} /></Part>;
  return page.data?.items.length ? <Owned player={player} page={page.data} /> : null;
}

function Owned({ player, page: { items: all, item_use } }: { player: string; page: ItemsPage }) {
  const { app, at } = useApp();
  const has = usePost(() => api<PlayerItems>(`${at}/players/items`, { method: "POST", body: { player } }));
  const [turn, setTurn] = useState(0); // Each change, so that an open history reads again.
  const changed = async () => (await has.reload(), setTurn((n) => n + 1));
  useUndone(changed);
  return (
    <Part sign="item" title="Items">
      <Loaded from={has} height="8rem">
        {({ items }) => (
          <>
            {items.length ? (
              <ul className="holds">
                {items.map((one) => (
                  <li key={one.item}>
                    <Token icon={one.icon ? iconIn(one.icon) : DEFAULT_ICONS.item} levels={0} size={40} />
                    <div className="stack tight">
                      <b className="long">{one.title}</b>
                      <p className="quiet small"><code className="long">{one.item}</code>{one.ends_at && <>, until <When time={one.ends_at} ahead={app.ahead} /></>}</p>
                    </div>
                    <div className="row">
                      {one.worn && <State is="good">worn</State>}
                      <b className="mono">{count(one.amount)}</b>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="quiet">This player owns nothing yet.</p>
            )}
            {mayItems(app, item_use) && <GiveItem player={player} all={all} has={items} onChanged={changed} />}
            <ItemHistory player={player} turn={turn} />
          </>
        )}
      </Loaded>
      {has.problem && has.data && <Trouble problem={has.problem} retry={has.reload} />}
    </Part>
  );
}

type ItemChanged = { duplicate: boolean; item: string; amount: number; changed: number; gave?: unknown };

/** Gives an item to a player, or takes one. What a bundle gave can't be taken back in one press, so only a plain item has an Undo. */
function GiveItem({ player, all, has, onChanged }: { player: string; all: ItemLine[]; has: PlayerItems["items"]; onChanged: () => Promise<unknown> }) {
  const { at } = useApp();
  const [way, setWay] = useState<"give" | "take">("give");
  const [item, setItem] = useState("");
  const [amount, setAmount] = useState("1");
  const [reason, setReason] = useState("support");
  // One key for one change: a second press after a lost answer counts once. Other words make it another change.
  const key = useRef<string>(undefined);
  const typed = <T extends string>(set: (value: T) => void) => (value: T) => ((key.current = undefined), save.clear(), set(value));
  const one = all.find((each) => each.key === item);
  const owned = has.find((each) => each.item === item)?.amount ?? 0;
  const titleOfKey = (key: string) => all.find((each) => each.key === key)?.title ?? key;
  const choices = way === "give" ? all.filter(({ off }) => !off).map(({ key, title }) => ({ value: key, about: title })) : has.map(({ item, title, amount }) => ({ value: item, about: `${title}, has ${count(amount)}` }));
  const wrongItem = !item || choices.some(({ value }) => value === item) ? undefined : way === "give" ? (one ? "This item is off, so nobody can get it." : "This app has no item with that key.") : "The player doesn't own that.";
  const most = way === "take" ? owned : one?.holds || !one || one.stack ? ITEMS.each : 1;
  const ready = !!item && !wrongItem && !!amount.trim() && !wrongNumber(amount, 1, most) && !!reason && !wrongName(reason);
  const save = useAct(async () => {
    const by = Number(amount) * (way === "give" ? 1 : -1);
    const words = ({ duplicate, changed, amount }: ItemChanged) =>
      duplicate ? "That change was made already." : one?.holds ? `Gave ${one.title}.` : changed ? `${changed < 0 ? "Took" : "Gave"} ${count(Math.abs(changed))} ${titleOfKey(item)}. The player has ${count(amount)} now.` : "Nothing changed. The player has as many as they can hold.";
    const change = (key: string, by: number, reason: string) => api<ItemChanged>(`${at}/players/items/change`, { method: "POST", body: { player, key, item, amount: by, reason } });
    const said = await change((key.current ??= crypto.randomUUID()), by, reason);
    key.current = undefined;
    setAmount("1");
    await onChanged();
    const back = crypto.randomUUID();
    tell(words(said), said.duplicate || !said.changed || one?.holds || one?.off ? undefined : undoing(() => change(back, -said.changed, "undo"), words));
  }, null); // It says it itself, with an Undo.
  return (
    <details>
      <summary>Give or take an item</summary>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), ready && !save.busy && save.act())}>
        <Pick label="Which way" hideLabel value={way} onChange={typed((to: "give" | "take") => (setWay(to), setItem("")))} options={[{ value: "give", label: "Give" }, { value: "take", label: "Take", disabled: !has.length }]} />
        <Suggest label="Item" className="mono" value={item} onChange={typed((to: string) => setItem(to.trim()))} maxLength={32} choices={choices} wrong={wrongItem} />
        {way === "take" && one?.off && <p className="quiet small">This item is off, so you can't give it back until you turn it on.</p>}
        <Num label="How many" least={1} most={Math.max(1, most)} value={amount} onChange={typed(setAmount)} />
        <Field label="Reason" hint="A short code that stays in the history. Keep it free of anything about the person." className="mono" value={reason} onChange={typed(setReason)} maxLength={32} autoComplete="off" spellCheck={false} wrong={wrongName(reason)} />
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <div><Button type="submit" {...save.button} disabled={!ready}>{way === "give" ? "Give" : "Take"} {ready ? `${count(Number(amount))} ${titleOfKey(item)}` : "the item"}</Button></div>
      </form>
    </details>
  );
}

function ItemHistory({ player, turn }: { player: string; turn: number }) {
  const { app, at } = useApp();
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<ItemLog>();
  const list = useRef<HTMLUListElement>(null);
  const last = useRef<number>(undefined); // What was asked for, so that "Try again" asks for that and keeps the lines before.
  const read = useAct(async (from?: number) => {
    last.current = from;
    const page = await api<ItemLog>(`${at}/players/items/log`, { method: "POST", body: { player, limit: 20, from } });
    const put = () => setLog((old) => ({ ...page, log: [...(from && old ? old.log : []), ...page.log] }));
    if (from) addTo(list.current, put);
    else put();
  }, null); // It only reads.
  // A change that comes while a page is on its way is read after it, or the list would stay without it.
  const seen = useRef<number>(undefined);
  useEffect(() => {
    if (!open) return void (seen.current = undefined);
    if (read.busy || seen.current === turn) return;
    seen.current = turn;
    void read.act();
  }, [open, turn, read.busy]);
  const trouble = (problem: Problem) => <Trouble problem={problem} retry={() => read.act(last.current)} />;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>History of items</summary>
      {!log ? (
        read.problem ? trouble(read.problem) : <div role="status" className="loading" style={{ height: "10rem" }}><span className="sr">Loading</span></div>
      ) : (
        <div className="stack tight">
          {log.log.length ? (
            <ul className="lines amounts" ref={list}>
              {log.log.map(({ item, amount, why: code, at }, i) => (
                <li key={i}>
                  <b className="mono">{signed(amount)}</b>
                  <p className="quiet"><code className="long">{item}</code>, <Words>{why(code)}</Words>, <When time={at} ahead={app.ahead} /></p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="quiet small">Nothing came or went yet.</p>
          )}
          {log.next && <div><Button {...read.button} onClick={() => read.act(log.next!)}>Show more</Button></div>}
          {read.problem && trouble(read.problem)}
        </div>
      )}
    </details>
  );
}
