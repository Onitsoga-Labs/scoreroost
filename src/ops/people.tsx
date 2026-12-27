import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { OpsPeople, OpsPerson, OpsPersonInfo } from "../../worker/contract";
import { api, useData } from "../api";
import { Button, Empty, Id, Loaded, Page, Part, Signed, State, When, count, useTell } from "../ui";
import { AppTable, AuditTable, Risk, Scroll, StudioStatus, num, useSend } from "./kit";

const Frozen = ({ is }: { is: boolean }) => (is ? <State is="bad">frozen</State> : <State is="good">open</State>);

export function People() {
  const [query] = useSearchParams();
  const before = query.get("before");
  const people = useData<OpsPeople>(`/api/ops/people${before ? `?before=${encodeURIComponent(before)}` : ""}`);
  return (
    <Page title="Developers" about="People and their studios.">
      <Loaded from={people}>
        {({ people, next }) => (
          <>
            {people.length ? (
              <Scroll label="Developers">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Email</th>
                      <th scope="col">State</th>
                      <th scope="col" className="n">Apps</th>
                      <th scope="col" className="n">Agents</th>
                      <th scope="col">Last seen</th>
                      <th scope="col">Signed up</th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((person: OpsPerson) => (
                      <tr key={person.user}>
                        <td data-name="Email"><Link className="whole long" to={`/ops/developers/${encodeURIComponent(person.user)}`}>{person.email}</Link></td>
                        <td data-name="State"><Frozen is={person.frozen} /></td>
                        {num("Apps", person.apps)}
                        {num("Agents", person.agents)}
                        <td data-name="Last seen"><When time={person.last_seen} /></td>
                        <td data-name="Signed up"><When time={person.created} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            ) : (
              <Empty sign="players" title={before ? "No older developer" : "No developer yet"}>
                <p className="quiet">A person shows here after their first sign-in.</p>
              </Empty>
            )}
            <div className="row">
              {before && <Link to="/ops/developers">Back to the newest</Link>}
              {next !== null && <Link to={`/ops/developers?before=${next}`}>Older</Link>}
            </div>
          </>
        )}
      </Loaded>
    </Page>
  );
}

export function Person() {
  const user = useParams().user!;
  const path = `/api/ops/people/${encodeURIComponent(user)}`;
  const person = useData<OpsPersonInfo>(path);
  const tell = useTell();
  const go = useNavigate();
  const send = useSend();
  const freeze = async () => {
    await api(`${path}/freeze`, { method: "POST", body: { frozen: true } });
    tell("The person is frozen.");
    person.reload();
  };
  const data = person.data;
  return (
    <Page title={data?.email ?? "Developer"}>
      <Loaded from={person}>
        {(it) => (
          <>
            <dl className="facts small-facts">
              <div><dt>State</dt><dd><Frozen is={it.frozen} /></dd></div>
              <div><dt>Person</dt><dd><Id>{it.user}</Id></dd></div>
              <div><dt>Signed up</dt><dd><When time={it.created} /></dd></div>
              <div><dt>Last seen</dt><dd><When time={it.last_seen} /></dd></div>
              <div><dt>Agents</dt><dd>{count(it.agents)}</dd></div>
            </dl>
            <div className="row">
              {it.frozen ? (
                <Button icon="check" {...send.button} onClick={() => send.act(`${path}/freeze`, { frozen: false }, () => (tell("The person can work again."), person.reload()))}>Unfreeze</Button>
              ) : (
                <Risk label="Freeze" sign="stop" title="Freeze this person?" yes="Freeze it" run={freeze}>
                  <p>They and their agents get no further from the next request, and every studio that they own stops for all its people, keys and games. Nothing is removed. When you unfreeze them, these studios open again, but for one that you stopped by itself.</p>
                </Risk>
              )}
              <Risk
                label="Sign out everywhere"
                sign="leave"
                title="Sign this person out everywhere?"
                yes="Sign them out"
                run={async () => {
                  const { ended } = await api<{ ended: number }>(`${path}/sign-out`, { method: "POST", body: {} });
                  tell(ended === 1 ? "1 session ended." : `${ended} sessions ended.`);
                }}
              >
                <p>Every browser where they are signed in must sign in again.</p>
              </Risk>
              <Risk
                label="Delete person"
                sign="delete"
                title="Delete this person?"
                yes="Delete for good"
                typed={it.email}
                run={async () => {
                  await api(path, { method: "DELETE", body: { email: it.email } });
                  tell("The person is deleted.");
                  go("/ops/developers");
                }}
              >
                <p>This removes <b className="long">{it.email}</b>, their agents, their sessions, and each studio of theirs that nobody else can take, with its apps, boards and players. You cannot undo it.</p>
                <p>A studio with an admin stays 30 days, so that the admin can take it. One that you stopped goes now, and so do all when you froze this person.</p>
              </Risk>
            </div>
            <Part sign="studio" title="Studios">
              {it.studios.length ? (
                <Scroll label="Studios of this developer">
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
                <p className="quiet">This developer is in no studio.</p>
              )}
            </Part>
            <Part sign="app" title="Apps" side={<span className="small quiet">of the studios that they own</span>}>
              {it.list.length ? (
                <AppTable label="Apps of this developer" apps={it.list} />
              ) : (
                <p className="quiet">This developer has no app.</p>
              )}
            </Part>
            <Part sign="audit" title="Changes" side={<Link to={`/ops/audit?person=${encodeURIComponent(it.user)}`}>Open in the audit</Link>}>
              {it.trail.length ? <AuditTable lines={it.trail} /> : <p className="quiet">No change is on record.</p>}
            </Part>
          </>
        )}
      </Loaded>
    </Page>
  );
}
