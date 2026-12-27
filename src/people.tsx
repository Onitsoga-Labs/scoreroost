import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import type { Door, Invite, Invited, LeftKeys, Member, People as Everybody } from "../worker/contract";
import type { Role } from "../worker/gate";
import { api, useAct, useData } from "./api";
import "./rooms.css";
import { useApps, useStudio } from "./shell";
import { Ask, Button, Check, Code, Field, Fresh, Loaded, Page, Pick, Signed, State, When, Wrong, useTell } from "./ui";

/** What each role means, from the list in worker/gate.ts. */
export const ROLES: Record<Role, { label: string; about: string }> = {
  owner: { label: "Owner", about: "Does everything, and can delete an app. A studio has one." },
  admin: { label: "Admin", about: "Makes apps, keys and boards, changes settings, and invites people." },
  member: { label: "Member", about: "Makes and changes boards, and sees results." },
  viewer: { label: "Viewer", about: "Sees boards, events and players. Changes nothing." },
};
const choices = <R extends Role>(...roles: R[]) => roles.map((value) => ({ value, sign: value, ...ROLES[value] }));

type Workspace = Everybody["workspaces"][number];

export function People() {
  const people = useData<Everybody>("/api/people");
  const { studio, where } = useStudio();
  return (
    <Page title="People" about={where}>
      <Loaded from={people} height="24rem">
        {({ workspaces }) => workspaces.filter(({ id }) => id === studio!.id).map((workspace) => <Team key={workspace.id} workspace={workspace} refresh={people.reload} />)}
      </Loaded>
    </Page>
  );
}

/** The way out of a studio for everybody but its owner. It stands under Account too, because we may have stopped the rest for this person. */
export function Leave({ id, name, onLeft }: { id: string; name: string; onLeft: () => unknown }) {
  const tell = useTell();
  const [asked, setAsked] = useState(false);
  const leave = useAct(async () => {
    await api(`/api/people/${encodeURIComponent(id)}/leave`, { method: "POST", body: {} });
    await onLeft();
    setAsked(false);
    tell(`You left ${name}.`);
  });
  return (
    <>
      <Button kind="danger" icon="sign-out" aria-label={`Leave ${name}`} onClick={() => setAsked(true)}>Leave</Button>
      {asked && (
        <Ask sign="leave" title={`Leave ${name}?`} yes="Leave the studio" busy={leave.busy} problem={leave.problem} onYes={leave.act} onNo={() => (setAsked(false), leave.clear())}>
          <p>You lose its apps at once. To come back, you need a new invite.</p>
        </Ask>
      )}
    </>
  );
}

function Team({ workspace, refresh }: { workspace: Workspace; refresh: () => Promise<void> }) {
  const { id, role, may, people, invites } = workspace;
  const at = `/api/people/${encodeURIComponent(id)}`;
  return (
    <>
      {role !== "owner" && <p className="quiet">You are here as {ROLES[role].label.toLowerCase()}. {ROLES[role].about}</p>}
      {invites && <Invites at={at} invites={invites} open={may.manage} refresh={refresh} />}
      {people ? <Members at={at} workspace={workspace} people={people} refresh={refresh} /> : <p className="quiet">An owner or an admin of this studio can see who is in it.</p>}
    </>
  );
}

/** The new name shows everywhere at once: the rail and the list of apps have it too. */
export function StudioName({ id, name }: { id: string; name: string }) {
  const { reload } = useApps();
  const tell = useTell();
  const [title, setTitle] = useState(name);
  const rename = useAct(async () => {
    await api(`/api/people/${encodeURIComponent(id)}`, { method: "PATCH", body: { name: title.trim() } });
    await reload();
    tell("The name is saved.");
  });
  return (
    <form className="ask" onSubmit={(e) => (e.preventDefault(), title.trim() && rename.act())}>
      <Field label="Name of the studio" hint="People see it in an invite and in their menu." value={title} onChange={setTitle} maxLength={60} autoComplete="off" wrong={rename.problem?.message} />
      <Button type="submit" {...rename.button} disabled={!title.trim() || title.trim() === name}>Save the name</Button>
    </form>
  );
}

function Members({ at, workspace: { name, may }, people, refresh }: { at: string; workspace: Workspace; people: Member[]; refresh: () => Promise<void> }) {
  const tell = useTell();
  const [asked, setAsked] = useState<{ who: Member; change: boolean }>();
  const [role, setRole] = useState<Role>("member");
  const change = useAct(async ({ user, email }: Member) => {
    await api(`${at}/members/${encodeURIComponent(user)}`, { method: "PATCH", body: { role } });
    await refresh();
    setAsked(undefined);
    tell(`${email} is now ${ROLES[role].label.toLowerCase()}.`);
  });
  const close = () => (setAsked(undefined), change.clear());
  return (
    <>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Person</th>
            <th scope="col">Role</th>
            <th scope="col">Here since</th>
            <th scope="col"><span className="sr">Change or remove</span></th>
          </tr>
        </thead>
        <tbody>
          {people.map((person) => (
            <tr key={person.user}>
              <td data-name="Person"><span className="mono long">{person.email}</span></td>
              <td data-name="Role"><Signed of={person.role}>{ROLES[person.role].label}</Signed></td>
              <td data-name="Here since"><When time={person.since} /></td>
              <td className="end">
                {person.you ? (
                  <State is="good">you</State>
                ) : (
                  // Nobody removes the owner, or changes that role.
                  may.clear && person.role !== "owner" && (
                    <div className="row">
                      {may.manage && <Button icon="pencil-simple" aria-label={`Change the role of ${person.email}`} onClick={() => (setRole(person.role), setAsked({ who: person, change: true }))}>Change role</Button>}
                      <Button kind="danger" icon="trash" aria-label={`Remove ${person.email}`} onClick={() => setAsked({ who: person, change: false })}>Remove</Button>
                    </div>
                  )
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {asked?.change && (
        <Ask sign="change" title="Change the role" calm yes="Save the role" disabled={role === asked.who.role} busy={change.busy} problem={change.problem} onYes={() => change.act(asked.who)} onNo={close}>
          <p className="mono long">{asked.who.email}</p>
          <Pick label="Role" value={role} onChange={setRole} options={choices("admin", "member", "viewer")} />
        </Ask>
      )}
      {asked && !asked.change && (
        <Remove at={`${at}/members/${encodeURIComponent(asked.who.user)}`} email={asked.who.email} studio={name} refresh={refresh} onEnd={close} />
      )}
    </>
  );
}

/** Takes a person away. The keys that they made here work on, unless the box is ticked: a game may use them. */
function Remove({ at, email, studio, refresh, onEnd }: { at: string; email: string; studio: string; refresh: () => Promise<void>; onEnd: () => void }) {
  const tell = useTell();
  const left = useData<LeftKeys>(`${at}/keys`);
  const [stop, setStop] = useState(false);
  const remove = useAct(async () => {
    await api(at, { method: "DELETE", body: { stop_keys: stop } });
    await refresh();
    onEnd();
    tell(stop ? `${email} is removed, and their keys are stopped.` : `${email} is removed.`);
  });
  return (
    <Ask sign="delete" title="Remove this person?" yes="Remove the person" disabled={!left.data && !left.problem} busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={onEnd}>
      <p><span className="mono long">{email}</span> loses every app of {studio} at once. To come back, they need a new invite.</p>
      <Loaded from={left} height="6rem">
        {({ keys }) =>
          keys.length > 0 && (
            <>
              <p>{keys.length === 1 ? "They made a key here that still works:" : `They made ${keys.length} keys here that still work:`}</p>
              <ul className="left-keys">
                {keys.map(({ kind, app, app_name, name, key }) => (
                  <li key={`${app} ${key}`}>
                    <b className="long">{app_name}</b>
                    <span className="long">{name}, {kind}</span>
                    <code>{key.slice(0, 12)}…</code>
                  </li>
                ))}
              </ul>
              <Check label={keys.length === 1 ? "Stop this key now" : "Stop these keys now"} about="The game's server is refused at once, so put a new key in first. Pages with a public key stop showing boards." checked={stop} onChange={setStop} />
            </>
          )
        }
      </Loaded>
      <p className="quiet small">They may also know keys that somebody else made. Rotate those in each app, under Keys and webhooks.</p>
    </Ask>
  );
}

/** The link of a new invite, once. With `cloudflare`, its list must hold the person too, so here is what to send to whoever keeps it. */
export const Made = ({ made, cloudflare, onDone }: { made: Invited & { email: string }; cloudflare: boolean; onDone: () => void }) => (
  <Fresh sign="email" title="Copy the link now" onDone={onDone}>
    <p>{made.sent ? <>We also mailed it to <b className="long">{made.email}</b>.</> : <>We did not mail it, so send it to <b className="long">{made.email}</b> yourself.</>} Only a person who signs in with that address can use it, and it works once.</p>
    <Code what="the link" wrap>{made.link}</Code>
    {cloudflare && (
      <>
        <p>Whoever runs this copy of ScoreRoost must also let this address in at Cloudflare. If all of its domain may come in, there is nothing to do. Else send them this:</p>
        <Code what="the text" wrap>{`Please let ${made.email} sign in to our ScoreRoost. In the Cloudflare dashboard, open Zero Trust, Access controls, Applications. Then add the address to the policy of ScoreRoost.`}</Code>
      </>
    )}
  </Fresh>
);

/** The way in for one more person. While the studio is not `open`, only the invites that wait stand here. */
function Invites({ at, invites, open, refresh }: { at: string; invites: Invite[]; open: boolean; refresh: () => Promise<void> }) {
  const tell = useTell();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Invite["role"]>("member");
  const [made, setMade] = useState<(Invited & { email: string }) | null>(); // Null once the person has the link.
  const [taken, setTaken] = useState<string>();
  const [missing, setMissing] = useState<string>();
  const make = useAct(async () => {
    const to = email.trim();
    setMade({ email: to, ...(await api<Invited>(`${at}/invites`, { method: "POST", body: { email: to, role } })) });
    setEmail("");
    refresh();
  });
  const back = useAct(async ({ id }: Invite) => {
    await api(`${at}/invites/revoke`, { method: "POST", body: { id } });
    await refresh();
    document.getElementById("work")?.focus(); // The button went with its line.
    tell("The invite is taken back. Its link no longer works.");
  });
  const cloudflare = useData<Door>("/api/door").data?.cloudflare; // Its list decides who can sign in, and an invite alone opens nothing there.
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === "#invite") document.querySelector<HTMLElement>(".invite input")?.focus(); // The search leads here.
  }, [hash]);
  const submit = () => {
    const wrong = /^\S+@\S+\.\S+$/.test(email.trim()) ? undefined : "Type the whole email address.";
    setMissing(wrong);
    if (!wrong) make.act();
  };
  return (
    <>
      {made ? (
        <Made made={made} cloudflare={!!cloudflare} onDone={() => setMade(null)} />
      ) : (
        open && (
          <form className="invite" onSubmit={(e) => (e.preventDefault(), submit())} noValidate>
            <Field label="Invite a person" hint={`By the email address that they sign in with.${cloudflare ? "" : " They can join also while new accounts are closed."}`} type="email" placeholder="name@example.com" spellCheck={false} autoComplete="off" maxLength={254} autoFocus={made === null} value={email} wrong={missing} onChange={(typed) => (setEmail(typed), setMissing(undefined))} />
            <Pick label="What they may do" value={role} onChange={setRole} options={choices("admin", "member", "viewer")} />
            {make.problem && <Wrong>{make.problem.message}</Wrong>}
            <div>
              <Button type="submit" kind="main" icon="envelope-simple" {...make.button} disabled={!email.trim()}>Make the invite</Button>
            </div>
          </form>
        )
      )}
      {back.problem && <Wrong>{back.problem.message}</Wrong>}
      {invites.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Open invite</th>
              <th scope="col">Role</th>
              <th scope="col">Ends</th>
              <th scope="col"><span className="sr">Take back</span></th>
            </tr>
          </thead>
          <tbody>
            {invites.map((invite) => (
              <tr key={invite.id}>
                <td data-name="Open invite"><span className="mono long">{invite.email}</span></td>
                <td data-name="Role"><Signed of={invite.role}>{ROLES[invite.role].label}</Signed></td>
                <td data-name="Ends"><When time={invite.expires} /></td>
                <td className="end"><Button kind="danger" aria-label={`Take back the invite for ${invite.email}`} busy={back.busy && taken === invite.id} failed={!!back.problem && taken === invite.id} onClick={() => (setTaken(invite.id), back.act(invite))}>Take back</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
