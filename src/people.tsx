import { type ReactNode, useEffect, useState } from "react";
import { useLocation } from "react-router";
import type { Added, Door, LeftKeys, Member, People as Everybody } from "../worker/contract";
import type { Role } from "../worker/gate";
import { api, useAct, useData } from "./api";
import "./rooms.css";
import { useApps, useStudio } from "./shell";
import { Ask, Button, Check, Code, Field, Fresh, Loaded, Page, Pick, Signed, State, When, Wrong } from "./ui";
import { SaveRow } from "./unsaved";

/** What each role means, from the list in worker/gate.ts. */
export const ROLES: Record<Role, { label: string; about: string }> = {
  owner: { label: "Owner", about: "Does everything, and can delete an app. A studio has one." },
  admin: { label: "Admin", about: "Makes apps, keys, webhooks and boards, changes settings, adds people, and can export or delete players." },
  member: { label: "Member", about: "Makes and changes boards and rewards, publishes news, and reads and answers feedback from players. Can't manage keys, webhooks, people or most settings." },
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
  const [asked, setAsked] = useState(false);
  const leave = useAct(async () => {
    await api(`/api/people/${encodeURIComponent(id)}/leave`, { method: "POST", body: {} });
    await onLeft();
    setAsked(false);
  }, `You left ${name}.`);
  return (
    <>
      <Button kind="danger" icon="sign-out" aria-label={`Leave ${name}`} onClick={() => setAsked(true)}>Leave</Button>
      {asked && (
        <Ask sign="leave" title={`Leave ${name}?`} yes="Leave the studio" busy={leave.busy} problem={leave.problem} onYes={leave.act} onNo={() => (setAsked(false), leave.clear())}>
          <p>You lose its apps at once. To come back, an owner or an admin has to add you again.</p>
        </Ask>
      )}
    </>
  );
}

function Team({ workspace, refresh }: { workspace: Workspace; refresh: () => Promise<void> }) {
  const { id, role, may, people } = workspace;
  const [as, setAs] = useState<Exclude<Role, "owner">>("member");
  const at = `/api/people/${encodeURIComponent(id)}`;
  return (
    <div className="stack wide">
      {role !== "owner" && <p className="quiet">You are here as {ROLES[role].label.toLowerCase()}. {ROLES[role].about}</p>}
      {people ? <Members at={at} workspace={workspace} people={people} refresh={refresh} /> : <p className="quiet">An owner or an admin of this studio can see who is in it.</p>}
      {may.manage && (
        <AddPerson
          hint="By the email address that they sign in with. They are in the studio at once, with nothing to register or accept."
          send={async (email) => {
            const added = await api<Added>(`${at}/members`, { method: "POST", body: { email, role: as } });
            refresh();
            return added;
          }}
        >
          <Pick label="What they may do" value={as} onChange={setAs} options={choices("admin", "member", "viewer")} />
        </AddPerson>
      )}
    </div>
  );
}

/** The new name shows everywhere at once: the rail and the list of apps have it too. */
export function StudioName({ id, name }: { id: string; name: string }) {
  const { reload } = useApps();
  const [title, setTitle] = useState(name);
  const rename = useAct(async () => {
    await api(`/api/people/${encodeURIComponent(id)}`, { method: "PATCH", body: { name: title.trim() } });
    await reload();
  }, () => `The studio is now called ${title.trim()}.`);
  const dirty = title.trim() !== name;
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), title.trim() && dirty && rename.act())}>
      <Field label="Name of the studio" hint="Its people see it in their menu." value={title} onChange={(to) => (setTitle(to), rename.clear())} maxLength={60} autoComplete="off" wrong={rename.problem?.message} />
      <SaveRow dirty={dirty} {...rename.button} disabled={!title.trim()} onUndo={() => (setTitle(name), rename.clear())}>Save the name</SaveRow>
    </form>
  );
}

function Members({ at, workspace: { name, may }, people, refresh }: { at: string; workspace: Workspace; people: Member[]; refresh: () => Promise<void> }) {
  const [asked, setAsked] = useState<{ who: Member; change: boolean }>();
  const [role, setRole] = useState<Role>("member");
  const change = useAct(async ({ user, email }: Member) => {
    await api(`${at}/members/${encodeURIComponent(user)}`, { method: "PATCH", body: { role } });
    await refresh();
    setAsked(undefined);
  }, (_, { email }) => `${email} is now ${ROLES[role].label.toLowerCase()}.`);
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
              <td data-name="Here since">{person.waits ? <State is="wait">not signed in yet</State> : <When time={person.since} />}</td>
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
        <Remove at={`${at}/members/${encodeURIComponent(asked.who.user)}`} email={asked.who.email} waits={asked.who.waits} studio={name} refresh={refresh} onEnd={close} />
      )}
    </>
  );
}

/** Takes a person away. The keys that they made here work on, unless the box is ticked: a game may use them. */
function Remove({ at, email, waits, studio, refresh, onEnd }: { at: string; email: string; waits: boolean; studio: string; refresh: () => Promise<void>; onEnd: () => void }) {
  const left = useData<LeftKeys>(`${at}/keys`);
  const [stop, setStop] = useState(false);
  const remove = useAct(async () => {
    await api(at, { method: "DELETE", body: { stop_keys: stop } });
    await refresh();
    onEnd();
  }, () => (stop ? `${email} is removed, and their keys are stopped.` : `${email} is removed.`));
  return (
    <Ask sign="delete" title="Remove this person?" yes="Remove the person" disabled={!left.data && !left.problem} busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={onEnd}>
      <p><span className="mono long">{email}</span> {waits ? "never signed in, and cannot any more." : `loses every app of ${studio} at once.`} You can add them again.</p>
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
      {!waits && <p className="quiet small">They may also know keys that somebody else made. Rotate those in each app, under Keys and webhooks.</p>}
    </Ask>
  );
}

/** What is left to do after somebody was added. Nothing, when our mail told them and Cloudflare does not decide who gets in. */
export const toTell = (added: Added, door?: Pick<Door, "ready" | "cloudflare">) => !added.sent || !!door?.cloudflare;
/** The words for them, and for whoever keeps the list at Cloudflare. `ready`: this copy can mail them a code. */
export const Told = ({ email, sent, ready, cloudflare, onDone }: Added & { email: string; ready: boolean; cloudflare: boolean; onDone: () => void }) => (
  <Fresh sign="email" title={`${email} is added`} onDone={onDone}>
    {sent ? <p>We mailed them where to sign in.</p> : (
      <>
        <p>We did not mail them, so send them this:</p>
        <Code what="the text" wrap>{`You can use our ScoreRoost now. Open ${location.origin}/app and sign in with ${email}. There is nothing to register.`}</Code>
      </>
    )}
    {!ready && !cloudflare && <p>This copy sends no email, so they need a code too. Whoever runs it makes one with <code>bun run code {email}</code>.</p>}
    {cloudflare && (
      <>
        <p>Whoever runs this copy of ScoreRoost must also let this address in at Cloudflare. If all of its domain may come in, there is nothing to do. Else send them this:</p>
        <Code what="the text for Cloudflare" wrap>{`Please let ${email} sign in to our ScoreRoost. In the Cloudflare dashboard, open Zero Trust, Access controls, Applications. Then add the address to the policy of ScoreRoost.`}</Code>
      </>
    )}
  </Fresh>
);

/** A form for one more person, for a studio and for the desk. `send` adds them. `children`: what else to choose. */
export function AddPerson({ hint, send, children }: { hint: string; send: (email: string) => Promise<Added>; children?: ReactNode }) {
  const [email, setEmail] = useState("");
  const [told, setTold] = useState<(Added & { email: string }) | null>(); // Null once the person has read it.
  const [missing, setMissing] = useState<string>();
  const door = useData<Door>("/api/door").data;
  const add = useAct(async () => {
    const to = email.trim().toLowerCase();
    const added = await send(to);
    setEmail("");
    if (!toTell(added, door)) return to;
    setTold({ email: to, ...added }); // It says it itself, with what is left to do.
  }, (to) => to && `${to} is added. We mailed them where to sign in.`);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === "#add") document.querySelector<HTMLElement>(".add-person input")?.focus(); // The search leads here.
  }, [hash]);
  if (told) return <Told {...told} ready={!!door?.ready} cloudflare={!!door?.cloudflare} onDone={() => setTold(null)} />;
  const submit = () => {
    const wrong = /^\S+@\S+\.\S+$/.test(email.trim()) ? undefined : "Type the whole email address.";
    setMissing(wrong);
    if (!wrong) add.act();
  };
  return (
    <form className="add-person" onSubmit={(e) => (e.preventDefault(), submit())} noValidate>
      <Field label="Add a person" hint={hint} type="email" placeholder="name@example.com" spellCheck={false} autoComplete="off" maxLength={254} autoFocus={told === null} value={email} onChange={(text) => (setEmail(text), setMissing(undefined), add.clear())} wrong={missing} />
      {children}
      {add.problem && <Wrong>{add.problem.message}</Wrong>}
      <div>
        <Button type="submit" kind="main" icon="plus" {...add.button}>Add the person</Button>
      </div>
    </form>
  );
}
