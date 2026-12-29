import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { DAY, HISTORY_DAYS, MINUTE, minuteName } from "../../worker/app-object/day";
import type { KeyLine, OpsApp, OpsAppInfo, OpsApps } from "../../worker/contract";
import { api, useData } from "../api";
import { Words, why } from "../app";
import { WORDS } from "../limit-words";
import { Button, Empty, Field, Fold, Icon, Id, Loaded, Meter, Page, Part, Pick, State, When, Wrong, LastCame, count } from "../ui";
import { KeyFor } from "../keys";
import "./desk.css";
import { AuditTable, Behind, Risk, Scroll, Status, StudioId, about, bytes, num, useSend } from "./kit";
import { dayLines, usedOf } from "./normal";

type Sort = "busy" | "near" | "refused" | "cost" | "name";
const SORTS: Record<Sort, [label: string, order: (a: OpsApp, b: OpsApp) => number]> = {
  busy: ["Busiest", (a, b) => b.events - a.events],
  near: ["Nearest its write limit", (a, b) => usedOf(b) - usedOf(a)],
  refused: ["Most refused", (a, b) => b.refused - a.refused],
  cost: ["Cost", (a, b) => b.cost - a.cost],
  name: ["Name", (a, b) => a.name.localeCompare(b.name)],
};

/** How far into what it may write today, as a line and a number. */
const Used = ({ of }: { of: number }) => (
  <td className="desk-used" data-name="Write limit used today">
    <div>
      <Meter at={of} />
      <span>{Math.floor(of * 100)}%</span>
    </div>
  </td>
);

/** A moment as a `datetime-local` field writes it, in the time zone of the browser. */
const local = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);

/** No copy of ours has a name: they wait inside the app. A merge since the copy runs again. */
const People = () => (
  <p>
    Names of players and teams stay as they are now. If the app has lost its data, they are gone, because no backup has them. Players who signed in since then can still play, and what they did as a guest in this backup goes to their account.
  </p>
);

/** Back to any minute of the last 30 days. The server saves a copy of that minute first, which then stands in the list above. */
function Minute({ app, path, reload }: { app: OpsAppInfo; path: string; reload: () => void }) {
  const [typed, setTyped] = useState("");
  const now = Date.now();
  const from = Math.max(now - HISTORY_DAYS * DAY, app.created) + MINUTE;
  const time = new Date(typed).getTime();
  const wrong =
    !typed || (time >= from - (from % MINUTE) && time <= now - MINUTE) ? undefined
    : time > now - MINUTE ? "Choose a minute that is over."
    : app.created > now - HISTORY_DAYS * DAY ? "The app didn't exist yet. Choose a later minute."
    : `Cloudflare keeps ${HISTORY_DAYS} days. Choose a later minute.`;
  const utc = Number.isNaN(time) ? "" : `${new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  return (
    <div className="desk-minute">
      <Field
        label="Go back to a minute"
        hint={utc ? `This is ${utc}.` : `Any minute from the last ${HISTORY_DAYS} days, in your time zone.`}
        type="datetime-local"
        min={local(from)}
        max={local(now - MINUTE)}
        value={typed}
        onChange={setTyped}
        wrong={wrong}
      />
      {!utc || wrong ? (
        <Button disabled>Restore this minute</Button>
      ) : (
        <Risk
          label="Restore this minute"
          sign="again"
          title={`Restore ${app.name} to ${utc}?`}
          yes="Restore it"
          typed={app.name}
          says={`${app.name} is back to how it was at ${utc}.`}
          run={async () => {
            await api(`${path}/restore`, { method: "POST", body: { date: minuteName(time) } });
            setTyped("");
            reload();
          }}
        >
          <p>The app goes back to how it was at that minute, and what it received since then is lost. What was closed or deleted since then stays closed or deleted.</p>
          <p>A copy of the app as it is now is saved first, so you can undo this. The app takes no events while it runs.</p>
          <People />
          <p>Keep this page open until it is done. If it stops half way, it goes on by itself within the hour.</p>
        </Risk>
      )}
    </div>
  );
}

export function AppList() {
  const apps = useData<OpsApps>("/api/ops/apps", 60_000);
  const [find, setFind] = useState("");
  const asked = useSearchParams()[0].get("sort") ?? ""; // The overview leads here with the order that it means.
  const [sort, setSort] = useState<Sort>(Object.hasOwn(SORTS, asked) ? (asked as Sort) : "busy");
  // The server looks for a key. Of a secret one the field keeps the first 12 characters only, so the rest is never sent.
  const key = /^sr_[sp]k_/.test(find.trim()) ? find.trim() : "";
  const keyed = useData<OpsApps>(key ? `/api/ops/apps?key=${encodeURIComponent(key)}` : null);
  return (
    <Page title="Apps">
      <Loaded from={apps}>
        {({ apps }) => {
          const want = find.trim().toLowerCase();
          const match = key ? keyed.data?.apps : apps.filter((app) => app.name.toLowerCase().includes(want) || app.id.toLowerCase().includes(want) || app.workspace.toLowerCase().includes(want));
          const found = [...(match ?? [])].sort(SORTS[sort][1]);
          if (!apps.length)
            return (
              <Empty sign="app" title="No app yet">
                <p className="quiet">An app shows here when a developer or their agent creates it.</p>
              </Empty>
            );
          return (
            <>
              <Field
                label="Find an app"
                hint="A name, an app id, a studio id or the start of a key."
                type="search"
                value={find}
                onChange={(text) => setFind(/^\s*sr_sk_/.test(text) ? text.trim().slice(0, 12) : text)}
                autoComplete="off"
                spellCheck={false}
              />
              <Pick label="First in the list" hint="At 100% an app takes no more scores, usually until midnight UTC." value={sort} onChange={setSort} options={(Object.keys(SORTS) as Sort[]).map((value) => ({ value, label: SORTS[value][0] }))} />
              <p className="sr" role="status">{want && match && `${found.length} found`}</p>
              {!match ? (
                keyed.problem ? <Wrong>{keyed.problem.message}</Wrong> : <p className="quiet">Searching.</p>
              ) : found.length ? (
                <Scroll label="Apps">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">App</th>
                        <th scope="col">State</th>
                        <th scope="col" className="n">Events today</th>
                        <th scope="col">Write limit used today</th>
                        <th scope="col" className="n">Refused today</th>
                        <th scope="col" className="n">Cost today</th>
                      </tr>
                    </thead>
                    <tbody>
                      {found.map((app) => (
                        <tr key={app.id}>
                          <td data-name="App"><Link className="whole long" to={`/ops/apps/${encodeURIComponent(app.id)}`}>{app.name}</Link></td>
                          <td data-name="State"><Status is={app.status} /></td>
                          {num("Events today", app.events)}
                          <Used of={usedOf(app)} />
                          {num("Refused today", app.refused)}
                          <td className="n" data-name="Cost today">{about(app.cost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Scroll>
              ) : (
                <p className="quiet">{key ? "No app has a key that starts like this." : "No app matches. Try part of the name or the id."}</p>
              )}
              {found.length > 0 && <p className="quiet small">How much of the scores and changes that an app may write in a day is used. <Link to="/ops/limits">See the limits</Link></p>}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

export function AppPage() {
  const id = useParams().app!;
  const path = `/api/ops/apps/${encodeURIComponent(id)}`;
  const app = useData<OpsAppInfo>(path, 30_000);
  return (
    <Page title={app.data?.name ?? "App"}>
      <Loaded from={app} height="40rem">
        {(it) => <Info key={it.id} app={it} path={path} reload={app.reload} />}
      </Loaded>
    </Page>
  );
}

function Info({ app, path, reload }: { app: OpsAppInfo; path: string; reload: () => void }) {
  const send = useSend();
  const gone = app.status === "deleting";
  const days = dayLines(app.days);
  const most = Math.max(1, ...app.days.map((day) => day.events));
  const reasons: Record<string, number> = {};
  for (const day of app.days) for (const [reason, n] of Object.entries(day.reasons)) reasons[reason] = (reasons[reason] ?? 0) + n;
  const { live } = app;
  const works = app.keys.filter((key) => key.works).length;
  return (
    <>
      {app.status === "suspended" && (
        <div className="note bad">
          <Icon name="warning-circle" />
          <div className="stack tight">
            <p><b>This app is suspended.</b> Players can't send scores or see boards.</p>
            <div>
              <Button icon="check" {...send.button} onClick={() => send.act(path, { status: "live" }, `${app.name} is live again.`, reload, "PATCH")}>Resume app</Button>
            </div>
          </div>
        </div>
      )}
      <dl className="facts small-facts">
        <div><dt>State</dt><dd><Status is={app.status} /></dd></div>
        <div><dt>Studio</dt><dd><StudioId>{app.workspace}</StudioId></dd></div>
        <div><dt>Owner</dt><dd>{app.user ? <Link to={`/ops/developers/${encodeURIComponent(app.user)}`}>Open their page</Link> : "none"}</dd></div>
        <div><dt>Created</dt><dd><When time={app.created} /></dd></div>
        <div><dt>App id</dt><dd><Id>{app.id}</Id></dd></div>
      </dl>
      <Part sign="clock" title="Today">
        <dl className="facts">
          <div><dt>Events</dt><dd>{count(app.events)}</dd></div>
          <div><dt>Refused</dt><dd>{count(app.refused)}</dd></div>
          {live && (
            <>
              <div><dt>Last event</dt><dd><LastCame time={live.last_event_at} /></dd></div>
              <div><dt>Server events, last minute</dt><dd>{count(live.last_minute)}</dd></div>
              <div><dt>Server events, last hour</dt><dd>{live.last_hour >= 100 ? "100 or more" : count(live.last_hour)}</dd></div>
              <div><dt>Next background run</dt><dd><When time={live.next_timer} never="none" /></dd></div>
            </>
          )}
        </dl>
        {!live && <p className="quiet">{gone ? "The app is being deleted." : "The app did not answer. The errors page says why."}</p>}
        <div className="desk-limit">
          <p>
            <b>{Math.floor(usedOf(app) * 100)}%</b> <span className="quiet">of the write limit is used today.</span>
          </p>
          <Meter at={usedOf(app)} />
        </div>
      </Part>
      <Part sign="cost" title="Size and cost">
        <dl className="facts">
          <div><dt>Players this month</dt><dd>{count(app.month_players)}</dd></div>
          <div><dt>{WORDS.rows_written.name} today</dt><dd>{count(app.rows)}</dd></div>
          <div><dt>{WORDS.stored.name}</dt><dd>{bytes(app.storage)}</dd></div>
          <div><dt>Cost today</dt><dd><Link to="/ops/usage">{about(app.cost)}</Link></dd></div>
        </dl>
        <Behind />
      </Part>
      <Part sign="dates" title="Last 30 days">
        {days.length ? (
          <Scroll label="Numbers of each day">
            <table className="table by-day">
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col"><span className="sr">Events, as a bar</span></th>
                  <th scope="col" className="n">Events</th>
                  <th scope="col" className="n">Players</th>
                  <th scope="col" className="n">Refused</th>
                  <th scope="col" className="n">{WORDS.rows_written.name}</th>
                  <th scope="col" className="n">Cost</th>
                </tr>
              </thead>
              <tbody>
                {days.map((line) =>
                  "day" in line ? (
                    <tr key={line.day.day}>
                      <th scope="row"><Link className="whole" to={`/ops/usage/${line.day.day}`}>{line.day.day}</Link></th>
                      <td className="desk-day"><Meter at={line.day.events / most} /></td>
                      {num("Events", line.day.events)}
                      {num("Players", line.day.players)}
                      {num("Refused", line.day.refused)}
                      {num(WORDS.rows_written.name, line.day.rows)}
                      <td className="n" data-name="Cost">{about(line.day.cost)}</td>
                    </tr>
                  ) : (
                    <tr key={line.to} className="quiet-days">
                      <th scope="row" colSpan={7}>{line.from === line.to ? line.to : `${line.from} to ${line.to}`}: no traffic</th>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <p className="quiet">No event in these days.</p>
        )}
      </Part>
      <Part sign="stop" title="Refused in the last 30 days">
        {Object.keys(reasons).length ? (
          <ul className="holds">
            {Object.entries(reasons).sort(([, a], [, b]) => b - a).map(([reason, n]) => (
              <li key={reason}>
                <div className="stack tight">
                  {/* The first sentence says what happened. The rest is for the developer, and the docs say it too. */}
                  <p><Words>{why(reason).split(/(?<=\.) /)[0]!}</Words></p>
                  <code className="quiet small long">{reason}</code>
                </div>
                <b>{n === 1 ? "once" : `${count(n)} times`}</b>
              </li>
            ))}
          </ul>
        ) : (
          <p className="quiet">Nothing was refused.</p>
        )}
      </Part>
      <Part sign="backup" title="Backups">
        {app.backups.length ? (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Copy of</th>
                <th scope="col" className="n">Size</th>
                <th scope="col"><span className="sr">Restore</span></th>
              </tr>
            </thead>
            <tbody>
              {app.backups.map((backup) => (
                <tr key={backup.date}>
                  <td data-name="Copy of" className="mono">{backup.date}</td>
                  <td data-name="Size" className="n">{bytes(backup.bytes)}</td>
                  <td className="end">
                    {!gone && (
                      <Risk
                        label="Restore"
                        sign="again"
                        title={`Restore ${app.name} to ${backup.date}?`}
                        yes="Restore it"
                        typed={app.name}
                        says={`${app.name} is back to the copy of ${backup.date}.`}
                        run={async () => {
                          await api(`${path}/restore`, { method: "POST", body: { date: backup.date } });
                          reload();
                        }}
                      >
                        <p>The app goes back to this copy. What it received after the copy is lost. Players deleted since then are deleted again.</p>
                        <People />
                        <p>Keep this page open until it is done. If it stops half way, it goes on by itself within the hour.</p>
                      </Risk>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="quiet">There is no copy of this app yet. One appears after the backup job runs.</p>
        )}
        {!gone && <Minute app={app} path={path} reload={reload} />}
      </Part>
      <Fold title="Secret keys" side={<span className="quiet small">{works === 1 ? "1 in use" : `${works} in use`}</span>}>
        {app.keys.length ? (
          <Scroll label="Secret keys">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">For</th>
                  <th scope="col">Starts with</th>
                  <th scope="col">Created</th>
                  <th scope="col">Last used</th>
                  <th scope="col"><span className="sr">Revoke</span></th>
                </tr>
              </thead>
              <tbody>
                {app.keys.map((key) => (
                  <Key key={`${key.prefix}${key.created}`} line={key} path={path} reload={reload} />
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <p className="quiet">This app has no key, so its game cannot send scores yet.</p>
        )}
      </Fold>
      <Fold title="Changes">
        {app.trail.length ? <AuditTable lines={app.trail} /> : <p className="quiet">No change is on record.</p>}
        <p className="small"><Link to={`/ops/audit?app=${encodeURIComponent(app.id)}`}>See all changes</Link></p>
      </Fold>
      {app.status === "live" && (
        <Part sign="stop" title="Stop this app">
          <p className="quiet">Suspending turns the app off for players: no scores, boards, embeds or score cards. Its test app stops too. All data is kept, and you can resume it at any time.</p>
          <div>
            <Risk
              label="Suspend app"
              sign="stop"
              title={`Suspend ${app.name}?`}
              yes="Suspend it"
              says={`${app.name} is suspended.`}
              run={async () => {
                await api(path, { method: "PATCH", body: { status: "suspended" } });
                reload();
              }}
            >
              <p>Players can't send scores or see boards, and embeds and score cards stop showing. The game's server can still copy or delete a player's data. Nothing is removed, and you can resume it.</p>
            </Risk>
          </div>
        </Part>
      )}
    </>
  );
}

function Key({ line, path, reload }: { line: KeyLine; path: string; reload: () => void }) {
  return (
    <tr>
      <td data-name="Name"><b className="long">{line.name}</b></td>
      <td data-name="For"><KeyFor kind={line.kind} /></td>
      <td data-name="Starts with"><code>{line.prefix}</code></td>
      <td data-name="Created"><When time={line.created} /></td>
      <td data-name="Last used"><When time={line.last_used} /></td>
      <td className="end">
        <div className="row">
          {line.revoked && <State is={line.works ? "warn" : "none"}>{line.works ? "old, stops" : "revoked"} <When time={line.revoked} /></State>}
          {line.works && (
            <Risk
              label="Revoke"
              title={`Revoke the key ${line.name}, ${line.prefix}?`}
              yes="Revoke it"
              says={`The key ${line.name} is revoked.`}
              run={async () => {
                await api(`${path}/keys/revoke`, { method: "POST", body: { name: line.name, prefix: line.prefix } });
                reload();
              }}
            >
              <p>A server that sends this key is refused from the next request. The key cannot come back.</p>
            </Risk>
          )}
        </div>
      </td>
    </tr>
  );
}
