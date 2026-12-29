import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { OpsStudioInfo, OpsStudios, Waits } from "../../worker/contract";
import { api, useAct, useData } from "../api";
import { tell, tellProblem } from "../tell";
import { SaveRow } from "../unsaved";
import { Ask, Button, Empty, Field, Fold, Icon, Id, Loaded, Num, Page, Part, Pick, Signed, State, Switch, When, Wrong, count, numberOr, wrongNumber } from "../ui";
import "./desk.css";
import { type SaveLimit, LimitLines } from "../limits";
import { type Product, PRODUCTS, productsOf } from "../../worker/guard-words";
import { AppTable, AuditTable, Behind, Risk, Scroll, StudioStatus, num, useSend } from "./kit";
import { dateOf } from "../../worker/app-object/day";

export function Studios() {
  const [query, setQuery] = useSearchParams();
  const asked = query.toString();
  const studios = useData<OpsStudios>(`/api/ops/studios${asked ? `?${asked}` : ""}`);
  const needs = query.has("needs");
  const only = needs ? "needs=1&" : "";
  return (
    <Page title="Studios" about="Each studio with its owner and its apps.">
      <Pick label="Show" value={needs ? "1" : ""} onChange={(value) => setQuery(value ? { needs: value } : {})} options={[{ value: "", label: "All" }, { value: "1", label: "Waiting for you" }]} />
      <Loaded from={studios} height="40rem">
        {({ studios, next }) => (
          <>
            {studios.length ? (
              <Scroll label="Studios">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Studio</th>
                      <th scope="col">State</th>
                      <th scope="col">Owner</th>
                      <th scope="col" className="n">Apps</th>
                      <th scope="col" className="n">People</th>
                      <th scope="col" className="n">Events today</th>
                      <th scope="col">Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {studios.map((studio) => (
                      <tr key={studio.id}>
                        <td data-name="Studio"><Link className="whole long" to={`/ops/studios/${encodeURIComponent(studio.id)}`}>{studio.name}</Link></td>
                        <td data-name="State">
                          <div className="stack tight">
                            <StudioStatus of={studio} />
                            {studio.waits && <State is="warn">waits for you</State>}
                          </div>
                        </td>
                        <td data-name="Owner">{studio.owner ? <span className="long">{studio.owner}</span> : <span className="quiet">none</span>}</td>
                        {num("Apps", studio.apps)}
                        {num("People", studio.people)}
                        {num("Events today", studio.events)}
                        <td data-name="Created"><When time={studio.created} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            ) : (
              <Empty sign="studio" title={needs ? "No studio waits for you" : query.has("before") ? "No older studio" : "No studio yet"}>
                <p className="quiet">{needs ? "One shows here when it has nobody to warn, or is still played after its time." : "A studio shows here when a developer makes one."}</p>
              </Empty>
            )}
            <div className="row">
              {query.has("before") && <Link to={needs ? "?needs=1" : "/ops/studios"}>Back to the newest</Link>}
              {next !== null && <Link to={`?${only}before=${next}`}>Older</Link>}
            </div>
          </>
        )}
      </Loaded>
    </Page>
  );
}

export function Studio() {
  const id = useParams().workspace!;
  const path = `/api/ops/studios/${encodeURIComponent(id)}`;
  const studio = useData<OpsStudioInfo>(path);
  return (
    <Page title={studio.data?.name ?? "Studio"}>
      <Loaded from={studio} height="60rem">
        {(it) => <Info key={it.id} studio={it} path={path} reload={studio.reload} />}
      </Loaded>
    </Page>
  );
}

const WHY: Record<Waits, string> = {
  back: "It came back with an older database, without its owner. It stays until you make somebody its owner, or delete it.",
  played: "Its time to close is over, and people still play its games. Make somebody its owner, or delete it.",
  alone: "It has no owner and no admin, so nobody gets our warnings. Make somebody its owner, or delete it.",
};

type Its = { studio: OpsStudioInfo; path: string; reload: () => void };

function Info({ studio, path, reload }: Its) {
  const send = useSend();
  const go = useNavigate();
  const { state, stopped, waits, may_end, name } = studio;
  const owner = studio.members.find(({ role }) => role === "owner");
  const gone = state === "deleting";
  const stop = async () => {
    await api(`${path}/freeze`, { method: "POST", body: { frozen: true } });
    reload();
  };
  const exceptions = studio.own.apps !== null || Object.keys(studio.own.most).length > 0;
  return (
    <>
      {waits && (
        <div className="note warn">
          <Icon name="warning-circle" />
          <p>
            <b>This studio waits for you.</b> {WHY[waits]}
          </p>
        </div>
      )}
      {stopped && !gone && (
        <div className="note warn">
          <Icon name="warning-circle" />
          <div className="stack tight">
            {stopped === "owner" ? (
              <p><b>This studio is stopped, together with its owner.</b> It opens when you unfreeze them. Stop it by itself as well, and it stays stopped.</p>
            ) : (
              <>
                <p><b>You stopped this studio.</b> Its games are refused until you open it again.</p>
                <div>
                  <Button
                    icon="check"
                    {...send.button}
                    onClick={() => send.act(`${path}/freeze`, { frozen: false }, (answer) => ((answer as { frozen: boolean }).frozen ? "It stays stopped, because its owner is frozen." : `${name} is open again.`), reload)}
                  >
                    Resume studio
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <dl className="facts small-facts">
        <div><dt>State</dt><dd><StudioStatus of={studio} /></dd></div>
        {state === "closing" && !owner && <div><dt>Deleted on</dt><dd>{studio.state_until === null ? "no date" : dateOf(studio.state_until)}</dd></div>}
        {studio.warned !== null && <div><dt>Last warning</dt><dd>{studio.warned === 1 ? "1 day" : `${studio.warned} days`} before</dd></div>}
        <div><dt>Owner</dt><dd>{owner ? <Link className="long" to={`/ops/developers/${encodeURIComponent(owner.user)}`}>{owner.email}</Link> : "none"}</dd></div>
        <div><dt>Events today</dt><dd>{count(studio.events)}</dd></div>
        <div>
          <dt>Export keys that work</dt>
          <dd>{count(studio.copy_keys.live)}{studio.copy_keys.live > 0 && <span className="quiet">, last used <When time={studio.copy_keys.last_used} /></span>}</dd>
        </div>
        <div><dt>Created</dt><dd><When time={studio.created} /></dd></div>
        <div><dt>Studio id</dt><dd><Id>{studio.id}</Id></dd></div>
      </dl>
      <Part sign="players" title="People">
        <People studio={studio} owned={!!owner} path={path} reload={reload} />
      </Part>
      <Part sign="app" title="Apps">
        {studio.list.length ? (
          <>
            <AppTable label="Apps of this studio" apps={studio.list} />
            <Behind />
          </>
        ) : (
          <p className="quiet">This studio has no app.</p>
        )}
      </Part>
      {!gone && <PlayerMail studio={studio} path={path} reload={reload} />}
      <Part sign="logo" title="Pictures">
        <Pictures studio={studio} path={path} reload={reload} />
      </Part>
      {!gone && (
        <Fold title="Exceptions for this studio" side={<span className="quiet small">{exceptions ? "some set" : "none"}</span>}>
          <Exceptions studio={studio} path={path} reload={reload} />
          <Most studio={studio} path={path} reload={reload} />
        </Fold>
      )}
      <Fold title="Changes">
        {studio.trail.length ? <AuditTable lines={studio.trail} /> : <p className="quiet">No change is on record.</p>}
        <p className="small"><Link to={`/ops/audit?workspace=${encodeURIComponent(studio.id)}`}>See all changes</Link></p>
      </Fold>
      {!gone && (stopped !== "itself" || may_end) && (
        <Part sign="stop" title={!may_end ? "Stop this studio" : stopped === "itself" ? "Delete this studio" : "Stop or delete"}>
          <div className="row">
            {stopped !== "itself" && (
              <Risk label={stopped ? "Stop it by itself too" : "Stop studio"} sign="stop" title={`Stop ${name}?`} yes="Stop it" says={`${name} is stopped.`} run={stop}>
                <p>Its people, keys, agents and games are refused from the next request, and its public boards close within seconds. Its owner can go on in other studios. Nothing is removed, and you can open it again.</p>
              </Risk>
            )}
            {may_end && (
              <Risk
                label="Delete studio"
                sign="delete"
                title={`Delete ${name}?`}
                yes="Delete for good"
                typed={name}
                says={`${name} is deleted.`}
                run={async () => {
                  await api(path, { method: "DELETE", body: { name } });
                  go("/ops/studios");
                }}
              >
                <p>This removes the studio with its {studio.apps === 1 ? "app" : `${count(studio.apps)} apps`}, all boards, players and keys. You cannot undo it. Everybody in it gets a mail.</p>
              </Risk>
            )}
          </div>
        </Part>
      )}
    </>
  );
}

const SENDER = {
  own: <State is="good">Codes have their own address</State>,
  shared: <State is="warn">Codes share the address of all other mail</State>,
  none: <State is="bad">This copy has no address that sends mail</State>,
};
/** Whether players of this studio can get codes by email. On asks first, because strangers can then make the copy send mail. Off can only make less of it, so it saves at once. */
function PlayerMail({ studio: { name, player_mail: on, player_mail_free: free, player_mail_from: from }, path, reload }: Its) {
  const [asked, setAsked] = useState(false);
  const save = useAct(
    async (to: boolean) => {
      await api(`${path}/player-mail`, { method: "PUT", body: { on: to } });
      setAsked(false);
      reload();
    },
    (_, to) => (to ? `${name} can send codes to players.` : `${name} can't send codes to players any more.`),
  );
  return (
    <Part sign="email" title="Player mail">
      {free ? <p>This is your own studio, so it needs no yes. Each of its apps turns on “Code by email” in its settings.</p> : (
        <>
          <Switch label="Codes by email to players" checked={on} disabled={save.busy} onChange={(to) => (to ? setAsked(true) : void save.act(false))} />
          <p className="quiet">The studio's apps can then let players sign in with a code by email. Each app still turns it on itself.</p>
        </>
      )}
      <div>
        {SENDER[from]}
        <p className="quiet">{from === "own" ? "If players mark codes as spam, your own sign-in mail isn't affected." : from === "shared" ? "If players mark codes as spam, your sign-in mail suffers too. You can give players' codes another address." : "Until it has one, no code is sent."} <Link to="/ops/settings/mail">Set up email</Link></p>
      </div>
      {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      {asked && (
        <Ask sign="email" title={`Let ${name} send codes to players?`} yes="Allow it" calm busy={save.busy} problem={save.problem} onYes={() => save.act(true)} onNo={() => (setAsked(false), save.clear())}>
          <p>Anyone who opens one of its games can ask for a code, so this studio uses the emails that your copy pays for. All studios share one limit.</p>
          <p>Codes go out under your domain. Say yes only to people you trust. When the studio gets a new owner, your yes ends.</p>
        </Ask>
      )}
    </Part>
  );
}

const MOST = { apps: 1000 };
type Own = OpsStudioInfo["own"];
/** Easy to undo, so it saves at once and the message offers the old numbers. */
function Exceptions({ studio, path, reload }: Its) {
  const [apps, setApps] = useState(String(studio.own.apps ?? ""));
  const send = useSend();
  const wrong = wrongNumber(apps, 0, MOST.apps, true);
  const next: Own = { apps: numberOr(apps), most: studio.own.most };
  const old = studio.own;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (wrong || next.apps === old.apps) return;
        const undo = () => void api(`${path}/limits`, { method: "PUT", body: old }).then(() => (tell("The old exceptions are back."), setApps(String(old.apps ?? "")), reload()), tellProblem);
        void send.act(`${path}/limits`, next, null, () => (tell("The exceptions are saved.", { label: "Undo", run: undo }), reload()), "PUT");
      }}
    >
      <p className="quiet">They count in place of the numbers that every studio has. Leave a field empty to use that number.</p>
      <Num label="Apps" least={0} most={MOST.apps} optional hint={`Every studio has ${count(studio.gives.apps)}. Apps that are over the number stay.`} value={apps} onChange={setApps} />
      <SaveRow dirty={next.apps !== old.apps} {...send.button} disabled={!!wrong} onUndo={() => setApps(String(old.apps ?? ""))}>Save exceptions</SaveRow>
    </form>
  );
}

/** The most that this studio may use of each Cloudflare product. It can set lower ones itself. */
function Most({ studio: { own, plan }, path, reload }: Its) {
  const put = async (most: Own["most"]) => {
    await api(`${path}/limits`, { method: "PUT", body: { apps: own.apps, most } });
    await reload();
  };
  const save: SaveLimit = async (product, n) => {
    const { [product]: _, ...others } = own.most;
    await put(typeof n === "number" ? { ...others, [product]: n } : others);
    tell(typeof n === "number" ? "The limit of the studio is saved." : "The limit of the studio is gone.", { label: "Undo", run: () => void put(own.most).then(() => tell("The old limit is back."), tellProblem) });
  };
  const line = (product: Product) => ({ product, known: PRODUCTS[product].known, per: PRODUCTS[product].per[plan], used_today: null, used_month: null, used: null, limit: own.most[product] ?? null, full: null, reaches: null });
  return (
    <div className="stack">
      <h3>The most that it may spend</h3>
      <p className="quiet">The studio stops at these numbers, and can set lower ones itself. Without a number it shares <Link to="/ops/limits">the limits of the whole copy</Link>.</p>
      <LimitLines bare lines={productsOf("studio").map(line)} at={{ level: "studio", ends: "", rows_per_score: null }} save={save} />
    </div>
  );
}

function People({ studio, owned, path, reload }: Its & { owned: boolean }) {
  const [email, setEmail] = useState("");
  const send = useSend();
  const { offer, members } = studio;
  const closed = !!studio.stopped || studio.state === "deleting";
  const receiver = members.find(({ user }) => user === offer?.receiver);
  const owns = "The studio has an owner.";
  const own = async (body: { user: string } | { email: string }) => {
    await api(`${path}/owner`, { method: "POST", body });
    setEmail("");
    reload();
  };
  const becomes = <p>The studio goes on as theirs, and we send them a mail if this copy can. They must be signed in somewhere.</p>;
  return (
    <>
      {offer && (
        <div className="note">
          <Icon name="envelope-simple" />
          <div className="stack tight">
            <p>
              {offer.desk ? "You offered" : "The owner offered"} this studio to <b className="long">{receiver?.email}</b>.{" "}
              {offer.desk ? `They can say yes from ${dateOf(offer.from)} until ${dateOf(offer.until)}. The owner can stop it before.` : `They can say yes until ${dateOf(offer.until)}.`}
            </p>
            {offer.desk && (
              <div>
                <Button {...send.button} onClick={() => send.act(`${path}/offer`, {}, "The offer is taken back.", reload, "DELETE")}>Take it back</Button>
              </div>
            )}
          </div>
        </div>
      )}
      {members.length ? (
        <Scroll label="People of this studio">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Email</th>
                <th scope="col">Role</th>
                <th scope="col">State</th>
                <th scope="col">Joined</th>
                <th scope="col"><span className="sr">Owner</span></th>
              </tr>
            </thead>
            <tbody>
              {members.map(({ user, email, role, frozen, created }) => (
                <tr key={user}>
                  <td data-name="Email"><Link className="whole long" to={`/ops/developers/${encodeURIComponent(user)}`}>{email}</Link></td>
                  <td data-name="Role"><Signed of={role}>{role}</Signed></td>
                  <td data-name="State">{frozen ? <State is="bad">frozen</State> : <State is="good">open</State>}</td>
                  <td data-name="Joined"><When time={created} /></td>
                  <td className="end">
                    {closed || frozen ? null : !owned ? (
                      <Risk label="Make owner" sign="owner" title={`Make ${email} the owner?`} yes="Make them the owner" calm says={owns} run={() => own({ user })}>{becomes}</Risk>
                    ) : (
                      role === "admin" && !offer && (
                        <Risk
                          label="Offer the studio"
                          title={`Offer the studio to ${email}?`}
                          yes="Offer it"
                          calm
                          says="The offer is made. The owner and the admin got a mail."
                          run={async () => {
                            await api(`${path}/offer`, { method: "POST", body: { receiver: user } });
                            reload();
                          }}
                        >
                          <p>Use this when the owner does not answer. The owner gets a mail and has {studio.wait_days} days to stop it. Then the admin can say yes.</p>
                        </Risk>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      ) : (
        <p className="quiet">Nobody is in this studio.</p>
      )}
      {!owned && !closed && (
        <div>
          <Risk label="Make somebody else the owner" sign="owner" title="Who becomes the owner?" yes="Make them the owner" calm disabled={!email.trim()} says={owns} run={() => own({ email: email.trim() })}>
            {becomes}
            <Field label="Address of their account" type="email" value={email} onChange={setEmail} autoComplete="off" spellCheck={false} />
          </Risk>
        </div>
      )}
    </>
  );
}

const WHAT = { logo: "Logo", icon: "Icon", banner: "Banner", screenshot_wide: "Screenshot", screenshot_tall: "Screenshot" };

function Pictures({ studio, path, reload }: Its) {
  if (!studio.pictures.length) return <p className="quiet">Nobody sent a picture for this studio or its apps.</p>;
  return (
    <>
      {studio.stopped && <p className="quiet">Nobody can open a picture of a stopped studio, so it does not show here either.</p>}
      <ul className="holds">
        {studio.pictures.map(({ id, app, kind, name, shown }) => {
          let mailed = false; // Known once it is down, and the message says it.
          return (
            <li key={id}>
              <div className="row">
                {!studio.stopped && <img className="desk-logo" src={`/api/ops/pictures/${id}`} alt={`${WHAT[kind]} of ${name}`} width="64" height="64" loading="lazy" />}
                <div className="stack tight">
                  {app ? <Link className="whole long" to={`/ops/apps/${encodeURIComponent(app)}`}>{name}</Link> : <b className="long">{name}</b>}
                  <p className="small quiet">{kind !== "logo" ? `${WHAT[kind]} in the app` : app ? "Logo of the app" : "Logo of the studio"}{!shown && ", not in use"}</p>
                </div>
              </div>
              {studio.state !== "deleting" && (
                <Risk
                  label="Take it down"
                  sign="delete"
                  title={`Take the ${WHAT[kind].toLowerCase()} of ${name} down?`}
                  yes="Take it down"
                  says={() => `The ${WHAT[kind].toLowerCase()} is gone. ${mailed ? "We told the studio by mail." : "No mail about it went out."}`}
                  run={async () => {
                    ({ mailed } = await api<{ mailed: boolean }>(`${path}/pictures/${encodeURIComponent(id)}`, { method: "DELETE" }));
                    reload();
                  }}
                >
                  <p>The file is removed, and you cannot get it back. A mail says that the {WHAT[kind].toLowerCase()} breaks the rules. It goes to the owner, or to the admins when there is no owner.</p>
                </Risk>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
