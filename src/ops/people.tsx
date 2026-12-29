import { useContext, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { Added, OpsPeople, OpsPerson, OpsPersonInfo } from "../../worker/contract";
import { api, useCheck, useData } from "../api";
import { AddPerson } from "../people";
import { Button, Empty, Field, Fold, Icon, Id, Loaded, Page, Part, Signed, State, When, Wrong, count } from "../ui";
import { Alone, AppTable, AuditTable, Risk, Scroll, StudioStatus, num, useSend } from "./kit";

const Frozen = ({ is, waits }: { is: boolean; waits: boolean }) => (is ? <State is="bad">frozen</State> : waits ? <State is="wait">not signed in yet</State> : <State is="good">open</State>);

const Logins = ({ people }: { people: OpsPerson[] }) => (
  <Scroll label="People">
    <table className="table">
      <thead>
        <tr>
          <th scope="col">Email</th>
          <th scope="col">State</th>
          <th scope="col" className="n">Apps</th>
          <th scope="col" className="n">Agents</th>
          <th scope="col">Last seen</th>
          <th scope="col">Added</th>
        </tr>
      </thead>
      <tbody>
        {people.map((person) => (
          <tr key={person.user}>
            <td data-name="Email"><Link className="whole long" to={`/ops/developers/${encodeURIComponent(person.user)}`}>{person.email}</Link></td>
            <td data-name="State"><Frozen is={person.frozen} waits={person.waits} /></td>
            {num("Apps", person.apps)}
            {num("Agents", person.agents)}
            <td data-name="Last seen"><When time={person.last_seen} /></td>
            <td data-name="Added"><When time={person.created} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  </Scroll>
);

export function People() {
  const [query] = useSearchParams();
  const before = query.get("before");
  // What was typed stays out of the page's address, because it can be an email.
  const [find, setFind] = useState("");
  const [older, setOlder] = useState<number>();
  const want = find.trim();
  const people = useData<OpsPeople>(want ? null : `/api/ops/people${before ? `?before=${encodeURIComponent(before)}` : ""}`);
  const found = useCheck<OpsPeople>("/api/ops/people/find", want && JSON.stringify({ find: want, before: older }));
  const alone = useContext(Alone);
  return (
    <Page title="People" about="Everyone who has a login on this copy. Who works in a studio is under People in that studio.">
      {alone.is && <p className="quiet">Only you have a login here. The desk shows more once you add somebody.</p>}
      <AddPerson
        hint="They sign in with this address and make their own studio. To share one of yours, add them under People in that studio."
        send={async (email) => {
          const added = await api<Added>("/api/ops/people", { method: "POST", body: { email } });
          people.reload();
          alone.look();
          return added;
        }}
      />
      {(!alone.is || !!find) && (
        <Field
          label="Find a person"
          hint="Part of an email address, or a user id."
          type="search"
          value={find}
          onChange={(text) => (setFind(text), setOlder(undefined))}
          maxLength={254}
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <p className="sr" role="status">{want && found.said && `${found.said.people.length}${found.said.next === null ? "" : " or more"} found`}</p>
      {want ? (
        found.said ? (
          <>
            {found.said.people.length ? <Logins people={found.said.people} /> : <p className="quiet">No person matches. Try part of the email address, or the whole user id.</p>}
            <div className="row">
              {older !== undefined && <Button kind="plain" onClick={() => setOlder(undefined)}>Back to the newest</Button>}
              {found.said.next !== null && <Button kind="plain" onClick={() => setOlder(found.said!.next!)}>Older</Button>}
            </div>
          </>
        ) : found.wrong ? (
          <Wrong>{found.wrong}</Wrong>
        ) : (
          <p className="quiet">Searching.</p>
        )
      ) : (
        <Loaded from={people}>
          {({ people, next }) => (
            <>
              {people.length ? (
                <Logins people={people} />
              ) : (
                <Empty sign="players" title={before ? "No older person" : "Nobody yet"}>
                  <p className="quiet">Add the first one above, or in a studio.</p>
                </Empty>
              )}
              <div className="row">
                {before && <Link to="/ops/developers">Back to the newest</Link>}
                {next !== null && <Link to={`/ops/developers?before=${next}`}>Older</Link>}
              </div>
            </>
          )}
        </Loaded>
      )}
    </Page>
  );
}

export function Person() {
  const user = useParams().user!;
  const path = `/api/ops/people/${encodeURIComponent(user)}`;
  const person = useData<OpsPersonInfo>(path);
  const go = useNavigate();
  const send = useSend();
  const alone = useContext(Alone);
  const freeze = async () => {
    await api(`${path}/freeze`, { method: "POST", body: { frozen: true } });
    person.reload();
  };
  const data = person.data;
  return (
    <Page title={data?.email ?? "Person"}>
      <Loaded from={person}>
        {(it) => {
          let ended = 0; // Known once the sessions are gone, and the message says it.
          return (
            <>
              {it.frozen && (
                <div className="note bad">
                  <Icon name="warning-circle" />
                  <div className="stack tight">
                    <p><b>This person is frozen.</b> They and their agents are refused, and every studio that they own is stopped.</p>
                    <div>
                      <Button icon="check" {...send.button} onClick={() => send.act(`${path}/freeze`, { frozen: false }, "The person can work again.", person.reload)}>Unfreeze</Button>
                    </div>
                  </div>
                </div>
              )}
              <dl className="facts small-facts">
                <div><dt>State</dt><dd><Frozen is={it.frozen} waits={it.waits} /></dd></div>
                <div><dt>Last seen</dt><dd><When time={it.last_seen} /></dd></div>
                <div><dt>Added</dt><dd><When time={it.created} /></dd></div>
                <div><dt>Agents</dt><dd>{count(it.agents)}</dd></div>
                <div><dt>User id</dt><dd><Id>{it.user}</Id></dd></div>
              </dl>
              <Part sign="studio" title="Studios">
                {it.studios.length ? (
                  <Scroll label="Studios of this person">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">Studio</th>
                          <th scope="col">Role</th>
                          <th scope="col">State</th>
                        </tr>
                      </thead>
                      <tbody>
                        {it.studios.map((studio) => (
                          <tr key={studio.id}>
                            <td data-name="Studio"><Link className="whole long" to={`/ops/studios/${encodeURIComponent(studio.id)}`}>{studio.name}</Link></td>
                            <td data-name="Role"><Signed of={studio.role}>{studio.role}</Signed></td>
                            <td data-name="State"><StudioStatus of={studio} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Scroll>
                ) : (
                  <p className="quiet">This person is in no studio.</p>
                )}
              </Part>
              <Part sign="app" title="Apps" side={<span className="small quiet">of the studios that they own</span>}>
                {it.list.length ? (
                  <AppTable label="Apps of this person" apps={it.list} />
                ) : (
                  <p className="quiet">This person has no app.</p>
                )}
              </Part>
              <Fold title="Changes">
                {it.trail.length ? <AuditTable lines={it.trail} /> : <p className="quiet">No change is on record.</p>}
                <p className="small"><Link to={`/ops/audit?person=${encodeURIComponent(it.user)}`}>See all changes</Link></p>
              </Fold>
              <Part sign="account" title={it.you ? "Your sign-ins" : "Sign-ins and account"}>
                {it.you && <p className="quiet">This is your own login. You run this copy, so nobody can freeze or delete it here. To delete it, go to <Link to="/app/account">your account page</Link>.</p>}
                <div className="row">
                  <Risk
                    label="Sign out everywhere"
                    sign="leave"
                    title={it.you ? "Sign yourself out everywhere?" : "Sign this person out everywhere?"}
                    yes={it.you ? "Sign me out" : "Sign them out"}
                    says={() => (it.you ? undefined : ended === 1 ? "1 session ended." : `${ended} sessions ended.`)}
                    run={async () => {
                      ({ ended } = await api<{ ended: number }>(`${path}/sign-out`, { method: "POST", body: {} }));
                      if (it.you) location.assign("/signin?out"); // This browser is signed out too.
                    }}
                  >
                    <p>{it.you ? "Every browser where you're signed in must sign in again, this one too." : "Every browser where they are signed in must sign in again."}</p>
                  </Risk>
                  {!it.frozen && !it.you && (
                    <Risk label="Freeze" sign="stop" title="Freeze this person?" yes="Freeze it" says="The person is frozen." run={freeze}>
                      <p>They and their agents get no further from the next request, and every studio that they own stops for all its people, keys and games. Nothing is removed. When you unfreeze them, these studios open again, but for one that you stopped by itself.</p>
                    </Risk>
                  )}
                  {!it.you && (
                    <Risk
                      label="Delete person"
                      sign="delete"
                      title="Delete this person?"
                      yes="Delete for good"
                      typed={it.email}
                      says={`${it.email} is deleted.`}
                      run={async () => {
                        await api(path, { method: "DELETE", body: { email: it.email } });
                        alone.look();
                        go("/ops/developers");
                      }}
                    >
                      <p>This removes <b className="long">{it.email}</b>, their agents, their sessions, and each studio of theirs that nobody else can take, with its apps, boards and players. You cannot undo it.</p>
                      <p>A studio with an admin stays 30 days, so that the admin can take it. One that you stopped goes now, and so do all when you froze this person.</p>
                    </Risk>
                  )}
                </div>
              </Part>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}
