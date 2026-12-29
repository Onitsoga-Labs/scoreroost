import { type FormEvent, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import type { GiftBatch, GiftCodes, PlayerCodes, Rewards } from "../worker/contract";
import { CODES_DAYS } from "../worker/end-dates";
import { GIFT_CODES, ITEMS } from "../worker/numbers";
import { api, saveFile, useAct, useData } from "./api";
import { useApp } from "./app";
import { Moment, momentOf, written } from "./boards";
import { type GiftDraft, Gifts, type Goods, draftsOf, giftWords, readGifts } from "./gift-picker";
import { useRows } from "./motion";
import { CheckFirst, Need } from "./privacy";
import { More, useDirty, useNames } from "./reward-kit";
import { Gone, SaveRow, arrive, usePost } from "./shared";
import "./items.css";
import { Ask, Button, Code, Empty, Field, Fresh, Go, Loaded, Meter, Num, Page, Part, Pick, Sign, State, Trouble, When, Wrong, count, wrongNumber } from "./ui";
import { SaveRow as Unsaved } from "./unsaved";

/* Gift codes: the batches, a form for one, and new codes, which show once. A code is never read back, because only its hash is kept: worker/app-object/gift-codes.ts. */

const DAY = 86_400_000;
const FROM = { server: "sent by your server", signed_in: "for players who signed in", everyone: "for everyone, guests too" } as const;

/** A member may while only the server takes the codes: worker/pages.ts. */
const mayBatch = ({ status, may }: ReturnType<typeof useApp>["app"], from: GiftBatch["from"] = "server") => status === "live" && may.boards && (may.manage || from === "server");
const whyNot = ({ status, may, workspace }: ReturnType<typeof useApp>["app"]) =>
  status !== "live" ? "This app takes no change now." : may.boards ? "Games can use these codes, so only an owner or an admin can change them." : `An owner, an admin or a member of ${workspace.name} can make gift codes.`;

/** What a code can give. */
const useGoods = () => useData<Rewards>(`${useApp().at}/setup`);

export function GiftCodesPage() {
  const { app, at } = useApp();
  const batches = useData<GiftCodes>(`${at}/gift-codes`); // Not every 30 seconds: it reads every code that was not used. It reads again after a change here.
  const goods = useGoods();
  const place = useLocation();
  const rows = useRows<HTMLUListElement>();
  const [made, setMade] = useState<{ batch: GiftBatch; codes: string[] }>(); // Only here until the person has them, so nothing may take their place.
  // `key`: one for one press, so that a request that is sent again makes no more codes.
  const [making, setMaking] = useState<{ batch: GiftBatch; key: string }>();
  const [number, setNumber] = useState("100");
  const [asked, setAsked] = useState<GiftBatch>();
  const make = useAct(async ({ batch, key }: NonNullable<typeof making>) => {
    const { codes } = await api<{ codes: string[] }>(`${at}/gift-codes/${batch.key}/codes`, { method: "POST", body: { count: Number(number), key } });
    setMade({ batch, codes });
    setMaking(undefined);
    await batches.reload();
    return codes.length;
  }, (made) => `${count(made)} ${made === 1 ? "code is" : "codes are"} made. Save them now.`);
  const remove = useAct(async ({ key, title }: GiftBatch) => {
    await api(`${at}/gift-codes/${key}`, { method: "DELETE" });
    await batches.reload();
    setAsked(undefined);
  }, (_, { title }) => `${title} is deleted, and its codes stopped.`);
  const wait = batches.data && !goods.data ? goods : batches;
  const all = batches.data?.batches ?? [];
  const may = mayBatch(app);
  return (
    <Page
      title="Gift codes"
      about="A player types a code in your game and gets what you put in it. One code for everyone, or many that work once each."
      action={may && all.length > 0 && all.length < GIFT_CODES.batches && <Go to="+new" icon="plus">New gift code</Go>}
    >
      {made && (
        <Fresh sign="giftCode" title={`Save the new codes of “${made.batch.title}” now`} onDone={() => setMade(undefined)}>
          <p>We keep only a hash of each, so nobody can show them again. If you lose them, delete the batch and make another.</p>
          <div className="gift-codes"><Code what="the codes">{made.codes.join("\n")}</Code></div>
          <div><Button icon="download-simple" onClick={() => saveFile([`${made.codes.join("\n")}\n`], "text/plain", `gift-codes-${made.batch.key}.txt`)}>Save as a file</Button></div>
        </Fresh>
      )}
      <Loaded from={wait as typeof batches} height="24rem">
        {({ batches: list }) =>
          list.length ? (
            <div className="stack">
              <ul className="holds batches" ref={rows}>
                {list.map((batch) => {
                  const named = place.hash === `#batch-${batch.key}`;
                  return (
                    <li key={batch.key} id={`batch-${batch.key}`} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined}>
                      <Batch batch={batch} goods={goods.data!} />
                      <div className="row">
                        {!batch.shared && app.may.manage && app.status === "live" && Date.parse(batch.ends) > Date.now() && (
                          <Button icon="plus" disabled={!!made} aria-label={`Make codes for ${batch.title}`} onClick={() => (make.clear(), setMaking({ batch, key: crypto.randomUUID() }))}>Make codes</Button>
                        )}
                        {mayBatch(app, batch.from) && <Go to={batch.key} kind="plain">Change<span className="sr"> {batch.title}</span></Go>}
                        {app.may.clear && <Button kind="danger" icon="trash" aria-label={`Delete ${batch.title}`} onClick={() => setAsked(batch)} />}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="quiet small">
                {count(list.length)} of {GIFT_CODES.batches} batches. A batch is deleted {CODES_DAYS} days after its end. Players keep what they got.
                {!app.may.boards || app.status !== "live" ? ` ${whyNot(app)}` : ""}
              </p>
            </div>
          ) : (
            <Empty sign="giftCode" title="No gift codes yet">
              <p className="quiet">A thank-you for your newsletter, or a prize at a fair: a player types the code and gets coins or items. Make one code for everyone, or up to {count(GIFT_CODES.a_call)} codes at a time that work once each.</p>
              {may ? (
                <>
                  <Need of="gift_codes" />
                  <CheckFirst of="gift_codes" />
                  <div><Go to="+new" kind="main" icon="plus">New gift code</Go></div>
                </>
              ) : (
                <p className="quiet">{whyNot(app)}</p>
              )}
            </Empty>
          )
        }
      </Loaded>
      {batches.data && !!all.length && (
        <Part sign="docs" title="Let players use a code">
          <p className="quiet">Your game sends what the player typed, or your server does. <a href="/docs/items#gift-codes">How to send a code</a></p>
          <CheckFirst of="gift_codes" />
        </Part>
      )}
      {making && (
        <Ask sign="giftCode" title={`Make codes for ${making.batch.title}`} calm yes="Make the codes" disabled={!number.trim() || !!wrongNumber(number, 1, GIFT_CODES.a_call)} busy={make.busy} problem={make.problem} onYes={() => make.act(making)} onNo={() => (setMaking(undefined), make.clear())}>
          <p>Each works once, for one player. They show one time, so have a place ready to keep them.</p>
          <Num label="How many" hint={`Up to ${count(GIFT_CODES.a_call)} at a time, ${count(GIFT_CODES.a_day)} a day, and ${count(GIFT_CODES.unused)} that nobody used yet in one app.`} least={1} most={GIFT_CODES.a_call} value={number} onChange={setNumber} />
        </Ask>
      )}
      {asked && (
        <Ask sign="delete" title={`Delete ${asked.title}?`} yes="Delete the batch" busy={remove.busy} problem={remove.problem} onYes={() => remove.act(asked)} onNo={() => (setAsked(undefined), remove.clear())}>
          <p>{asked.shared ? "Its code stops" : "All its codes stop"} at once, even for players who have one and didn't use it yet. Players keep what they got. You cannot undo it.</p>
        </Ask>
      )}
    </Page>
  );
}

/** Its state by our clock and not by that of a test app, as the server counts it. */
function Batch({ batch: { key, title, gives, shared, most, from, starts, ends, used, made, left }, goods }: { batch: GiftBatch; goods: Goods }) {
  const { app } = useApp();
  const now = Date.now();
  const over = Date.parse(ends) <= now;
  const early = !!starts && Date.parse(starts) > now;
  const all = shared ? most! : made;
  return (
    <div className="stack tight">
      <b className="long">{title}</b>
      <p className="quiet small"><code className="long">{key}</code></p>
      <p><Sign of="gives" /> {giftWords(goods, gives)}</p>
      {all > 0 && <Meter at={used / all} />}
      <div className="row small">
        {over ? <State is="none">ended</State> : early ? <State is="wait">not yet</State> : !all ? <State is="wait">no codes yet</State> : left ? <State is="good">works</State> : <State is="none">all used</State>}
        {all > 0 && <span className="quiet"><span className="mono">{count(used)}</span> of <span className="mono">{count(all)}</span> used</span>}
        {early && <span className="quiet">starts <When time={starts} /></span>}
        <span className="quiet">{over ? "ended" : "ends"} <When time={ends} /></span>
        <span className="quiet">{shared ? "one code" : "each code works once"}, {FROM[from]}</span>
      </div>
      {!shared && !made && !over && !app.may.manage && app.status === "live" && <p className="small">Nobody can use it yet. An owner or an admin of {app.workspace.name} has to make its codes.</p>}
    </div>
  );
}

const None = (props: { title: string; text: string }) => <Gone {...props} to={`/app/${useApp().app.id}/gift-codes`} label="See the gift codes" />;

export function EditGiftCodes() {
  const { batch: key } = useParams();
  const { app, at } = useApp();
  const batches = useData<GiftCodes>(`${at}/gift-codes`);
  const goods = useGoods();
  if (!goods.data) return goods.problem ? <Trouble problem={goods.problem} retry={goods.reload} /> : <Loaded from={batches} height="60vh">{() => null}</Loaded>;
  return (
    <Loaded from={batches} height="60vh">
      {({ batches: all }) => {
        const old = all.find((one) => one.key === key);
        if (key && !old) return <None title="No batch here" text="This app has none with that key. It may be deleted." />;
        if (!mayBatch(app, old?.from)) return <None title="Gift codes" text={whyNot(app)} />;
        if (!key && all.length >= GIFT_CODES.batches) return <None title="Gift codes" text={`An app can have ${GIFT_CODES.batches} batches. Delete one first.`} />;
        return <Form key={key ?? ""} old={old} batches={all} goods={goods.data!} />;
      }}
    </Loaded>
  );
}

const plainCode = (text: string) => text.toUpperCase().replace(/[\s-]/g, "");

function Form({ old, batches, goods }: { old?: GiftBatch; batches: GiftBatch[]; goods: Goods }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const names = useNames(batches, old && { key: old.key, title: old.title }, "Players see it when they use a code.");
  const [shared, setShared] = useState(old?.shared ?? true);
  const [gives, setGives] = useState<GiftDraft[]>(() => draftsOf(old?.gives ?? []));
  const [code, setCode] = useState("");
  const [most, setMost] = useState(old?.most ? String(old.most) : "1000");
  const [from, setFrom] = useState<GiftBatch["from"]>(old?.from ?? "server");
  const [starts, setStarts] = useState(written(old?.starts));
  const [ends, setEnds] = useState(() => written(old?.ends ?? new Date(Math.ceil((Date.now() + 30 * DAY) / DAY) * DAY).toISOString()));
  const opened = useRef(Date.now()).current;
  const fixed = !!old?.used; // Once somebody used a code, only the title, the limit and the end can change.

  const typed = plainCode(code);
  const wrongCode = typed && !new RegExp(`^[A-Z0-9]{${GIFT_CODES.least},${GIFT_CODES.most}}$`).test(typed) ? `Use ${GIFT_CODES.least} to ${GIFT_CODES.most} letters and digits.` : undefined;
  // An achievement of a team, or one that a game sends itself, can't be in a code.
  const can = { ...goods, goals: goods.goals.filter(({ for: whose, unchecked, key }) => (whose === "player" && !unchecked) || old?.gives.some((one) => "goal" in one && one.goal === key)) };
  const gifts = fixed ? old!.gives : readGifts(can, gives);
  const [begin, end] = [momentOf(starts), momentOf(ends)];
  const wrongEnds = !end ? undefined : begin && begin >= end && (!old || Date.parse(end) > opened) ? "It must end after it starts." : !old && Date.parse(end) <= opened ? "Use a time that is still to come." : Date.parse(end) > opened + GIFT_CODES.days * DAY ? `Use a time within the next ${GIFT_CODES.days} days.` : undefined;
  const fits = names.ok && !names.taken && !!gifts && !!end && !wrongEnds && (!starts.trim() || !!begin) && (!shared || (!wrongCode && (!!typed || !!old) && !!most.trim() && !wrongNumber(most, 1, GIFT_CODES.players)));
  const lacks = fits ? "" : names.needs || (names.taken && "Write another key.") || (!fixed && !gives.length && "Add what a player gets.") || (shared && !old && !typed && "Write the code.") || (!ends.trim() && "Write when it ends.") || "One field is not right yet.";
  const back = `/app/${app.id}/gift-codes`;
  const same = old && { starts: old.starts, from: old.from };
  const body = { title: names.title, gives: gifts, ...(shared && { most: Number(most), ...(typed && !fixed && { code: typed }) }), from, starts: begin, ...(fixed && same), ends: end };
  const { dirty, typed: typing } = useDirty(!!old, body);
  const save = useAct(async () => {
    await api(`${at}/gift-codes/${names.key}`, { method: "PUT", body });
    go(`${back}#batch-${names.key}`);
  }, () => `${names.title} is ${old ? "saved" : "made"}.${old || shared ? "" : app.may.manage ? " Now make its codes." : " An owner or an admin has to make its codes."}`);
  return (
    <Page logo={<Sign of="giftCode" />} title={old ? `Change ${old.title}` : "New gift code"} action={<Go to={back} icon="arrow-left">Gift codes</Go>}>
      <form className="sheet" onSubmit={(e: FormEvent) => (e.preventDefault(), fits && save.act())} onChange={typing}>
        <div className="stack wide">
          {fixed && <p className="quiet">Players used this already, so only the title{shared ? ", the limit" : ""} and the end can change. It gives {giftWords(goods, old!.gives)}.</p>}
          {!old && (
            <Pick
              label="Which kind"
              value={shared ? "shared" : "once"}
              onChange={(to) => setShared(to === "shared")}
              options={[
                { value: "shared", label: "One code for everyone", about: "You choose it, such as LAUNCH2027. Each player can use it once." },
                { value: "once", label: "Codes that work once", about: "For a newsletter or a fair. You make them after this step." },
              ]}
            />
          )}
          {names.fields}
          {!fixed && <Gifts label="What a player gets" hint={`Up to ${ITEMS.held} things.`} goods={can} kinds={["currency", "item", "goal"]} bundles drafts={gives} onChange={setGives} />}
          {shared && !fixed && (
            <div className="stack tight">
              <Field label="Code" hint={old ? "Leave it empty to keep the code. We can't show it, because we only have its hash." : "Letters and digits. Capital letters, spaces and dashes don't matter. Write it down: we can't show it again."} className="mono" value={code} onChange={setCode} maxLength={40} required={!old} autoComplete="off" autoCapitalize="characters" spellCheck={false} wrong={wrongCode} />
              {typed && !wrongCode && typed.length < GIFT_CODES.short && <p className="small" role="status"><State is="warn">Short codes are guessed.</State> Give this one a low limit.</p>}
            </div>
          )}
          {shared && <Num label="How many players can use it" least={1} most={GIFT_CODES.players} value={most} onChange={setMost} />}
          <fieldset className="field">
            <legend>Until when it works</legend>
            <p className="hint">In UTC.{old ? " An end in the past stops it now." : !starts.trim() && " It works at once."}</p>
            <Moment label="Ends" value={ends} onChange={setEnds} />
            {wrongEnds && <Wrong>{wrongEnds}</Wrong>}
          </fieldset>
          {!fixed && (
            <More has="a later start, use from the game" open={!!old?.starts || undefined}>
              <Pick
                label="Who can use a code in the game"
                value={from}
                onChange={setFrom}
                options={[
                  { value: "server", label: "Nobody, only your server", about: "Your server sends the code that a player typed." },
                  { value: "signed_in", label: "Players who signed in", about: "The game sends it itself.", disabled: !app.may.manage },
                  { value: "everyone", label: "Everyone, guests too", about: "One person can make many guests and use a code with each.", disabled: !app.may.manage },
                ]}
              />
              {!app.may.manage && <p className="quiet small">Only an owner or an admin can let the game use codes.</p>}
              <div className="stack tight">
                <Moment label="Starts" value={starts} onChange={setStarts} />
                <p className="hint">In UTC. Leave it empty to begin at once.</p>
              </div>
            </More>
          )}
        </div>
        <aside className="reads">
          <h2>What happens</h2>
          <div aria-live="polite">
            {fits ? (
              <p>A player who uses {shared ? "the code" : "one of the codes"} gets {giftWords(goods, gifts!)}. {shared ? `It works for ${count(Number(most))} ${Number(most) === 1 ? "player" : "players"}.` : "Each code works for one player, and a player can use one of this batch."}</p>
            ) : (
              <p className="quiet">{lacks}</p>
            )}
          </div>
          {old ? (
            <>
              {save.problem && <Wrong>{save.problem.message}</Wrong>}
              <Unsaved dirty={dirty} {...save.button} disabled={!fits}>Save the batch</Unsaved>
            </>
          ) : (
            <SaveRow save={save} disabled={!fits} back={back}>{shared ? "Make the gift code" : "Make the batch"}</SaveRow>
          )}
        </aside>
      </form>
    </Page>
  );
}

/** The batches that a player used a code of. Nothing shows for a player who used none. */
export function CodesOf({ player }: { player: string }) {
  const { app, at } = useApp();
  const used = usePost(() => api<PlayerCodes>(`${at}/players/gift-codes`, { method: "POST", body: { player } }));
  if (!used.data) return used.problem ? <Part sign="giftCode" title="Gift codes"><Trouble problem={used.problem} retry={used.reload} /></Part> : null;
  if (!used.data.codes.length) return null;
  return (
    <Part sign="giftCode" title="Gift codes">
      <ul className="lines">
        {used.data.codes.map(({ batch, title, used_at }) => (
          <li key={batch}>
            <p><Link className="long" to={`/app/${app.id}/gift-codes#batch-${batch}`}>{title}</Link> <span className="quiet">used <When time={used_at} /></span></p>
          </li>
        ))}
      </ul>
      <p className="quiet small">A code leaves this list with its batch, {CODES_DAYS} days after the batch ended.</p>
    </Part>
  );
}
