import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Member, People, SteamUses, StudioGoes } from "../worker/contract";
import { OFFER_DAYS } from "../worker/plan-words";
import { api, useAct, useData } from "./api";
import { ROLES } from "./people";
import { useApps, useStudio } from "./shell";
import { useTakeOff } from "./steam";
import { afterStudio, atStudio, dayOf, goesWith } from "./studios";
import { Ask, Button, Go, Loaded, Logo, Part, Pick, SignInAgain, State, Tag, Wrong, useTell } from "./ui";

/* The parts of the studio settings about its owner: who it is, giving the studio to somebody else, and deleting it. */

type Goes = ReturnType<typeof useData<StudioGoes>>;
const path = (id: string) => `/api/studios/${encodeURIComponent(id)}`;

/** Who the owner is. Only the owner and the admins may see addresses. */
export function Owner({ goes }: { goes: Goes }) {
  const { id, role, may, owned } = useStudio().studio!;
  const people = useData<People>(may.clear ? "/api/people" : null);
  const read = { ...people, data: people.data?.workspaces.find((one) => one.id === id)?.people ?? undefined };
  return (
    <Part sign="owner" title="Owner" id="owner">
      {role === "owner" ? (
        <p>You are the owner of this studio.</p>
      ) : (
        <>
          {!owned ? <p>This studio has no owner.</p> : may.clear && <Loaded from={read} height="3rem">{(all) => <p>The owner is <span className="mono long">{all.find((one) => one.role === "owner")?.email}</span>.</p>}</Loaded>}
          <p>Your role is {ROLES[role].label.toLowerCase()}. <span className="quiet">{ROLES[role].about}</span></p>
        </>
      )}
      {may.own && <Loaded from={read} height="6rem">{(all) => <HandOver people={all} goes={goes} />}</Loaded>}
    </Part>
  );
}

/** The owner offers the studio to an admin, or takes the offer back. The other side answers in the strip. */
function HandOver({ people, goes }: { people: Member[]; goes: Goes }) {
  const studio = useStudio().studio!;
  const { id, name, frozen, offer } = studio;
  const { reload } = useApps();
  const tell = useTell();
  const admins = people.filter(({ role }) => role === "admin");
  const [asked, setAsked] = useState(false);
  const [picked, setPicked] = useState("");
  const to = admins.length === 1 ? admins[0] : admins.find(({ user }) => user === picked); // Of several, the person says which one.
  const hand = useAct(async ({ user, email }: Member) => {
    const { until } = await api<{ until: number }>(`${path(id)}/handover`, { method: "POST", body: { receiver: user, name } });
    await reload();
    setAsked(false);
    tell(`${email} can say yes until ${dayOf(until)}.`);
  });
  const back = useAct(async () => {
    await api(`${path(id)}/handover`, { method: "DELETE" });
    await reload();
    document.getElementById("work")?.focus(); // The button went with the offer.
    tell("The offer is taken back. You stay the owner.");
  });
  if (offer) {
    const who = <b className="long">{people.find(({ user }) => user === offer.receiver)?.email ?? "an admin"}</b>;
    return offer.desk ? (
      <p>We offered this studio to {who}. To choose somebody yourself, stop that offer first, at the top of this page.</p>
    ) : (
      <>
        <p className="row"><State is="wait">waits for an answer</State><span>You offered this studio to {who}. They can say yes until {dayOf(offer.until)}.</span></p>
        {back.problem && <Wrong>{back.problem.message}</Wrong>}
        <div><Button {...back.button} onClick={back.act}>Take it back</Button></div>
      </>
    );
  }
  if (frozen) return <p className="quiet">We stopped this studio, so it cannot be handed over.</p>;
  if (!admins.length)
    return (
      <>
        <p className="quiet">You can hand the studio over to one of its admins. Make somebody an admin first.</p>
        <div><Go to={`${atStudio(id)}/people`}>Go to People</Go></div>
      </>
    );
  return (
    <>
      <p className="quiet">An admin can become the owner in your place. The games run on, and you stay as an admin.</p>
      <Loaded from={goes} height="3rem">{({ fresh }) => (fresh ? <div><Button icon="crown" onClick={() => setAsked(true)}>Hand over the studio</Button></div> : <SignInAgain />)}</Loaded>
      {asked && (
        <Ask sign="owner" title={`Hand over ${name}?`} typed={name} yes="Hand it over" disabled={!to} busy={hand.busy} problem={hand.problem} onYes={() => hand.act(to!)} onNo={() => (setAsked(false), hand.clear())}>
          <Pick label="Who becomes the owner" value={to?.user ?? ""} onChange={setPicked} options={admins.map(({ user, email, since }) => ({ value: user, label: email, about: `In the studio since ${dayOf(since, true)}` }))} />
          <ul className="dots">
            <li>They have {OFFER_DAYS} days at most to say yes. Until then nothing changes, and you can take it back.</li>
            <li>The games run on. The secret keys and the agents stay as they are. Your copy keys stop.</li>
            <li>A Steam key in the studio settings stays too. Valve's terms don't let you give it to another company, so remove it first in that case.</li>
            <li>You become an admin.</li>
          </ul>
        </Ask>
      )}
    </>
  );
}

/** For somebody who just became the owner: whoever had the studio before may still know its keys. */
export function KeysToRotate() {
  const { id } = useStudio().studio!;
  const apps = useApps().data!.apps.filter(({ workspace, keys }) => workspace === id && keys > 0);
  if (!apps.length) return null;
  return (
    <Part sign="key" title="Rotate the keys that others know">
      <p className="quiet">The studio is yours now, and its old keys still work. The owner before you may know them.</p>
      <ul className="holds">
        {apps.map((app) => (
          <li key={app.id}>
            <Logo of={app} size={40} />
            <div className="stack tight"><h3 className="row"><Link className="whole" to={`/app/${app.id}/keys`} aria-label={`Keys of ${app.name}`}>{app.name}</Link>{app.test && <Tag>TEST</Tag>}</h3></div>
          </li>
        ))}
      </ul>
    </Part>
  );
}

/** Only its owner deletes a studio, and reads first what goes with it. */
export function DeleteStudio({ goes }: { goes: Goes }) {
  const { studio, studios } = useStudio();
  const { id, name } = studio!;
  const { data, reload } = useApps();
  const leave = useNavigate();
  const tell = useTell();
  const [asked, setAsked] = useState(false);
  const uses = useData<SteamUses>(asked ? `${path(id)}/steam` : null);
  const loading = data!.apps.some((app) => app.status === "restoring" && uses.data?.uses.some((use) => use.app === app.id));
  const steam = useTakeOff(uses, asked, ({ uses }) => uses.length > 0, loading, "studio");
  const remove = useAct(async () => {
    await api(path(id), { method: "DELETE", body: { name, ...steam.sent } });
    leave(afterStudio(studios, id), { replace: true }); // The page goes first: this studio is gone from the next list.
    reload();
    tell(steam.off ? `${name} is closed. We're asking Steam to remove its scores, and then we delete the rest.` : `${name} is deleted.`);
  });
  const names = data!.apps.filter(({ workspace, test }) => workspace === id && !test).map((app) => app.name);
  return (
    <Part sign="delete" title="Delete this studio">
      <Loaded from={goes} height="9rem">
        {(all) => {
          const lines = goesWith(all);
          const list = lines.length ? <ul className="dots">{lines.map((line, i) => <li key={line}>{line}{i === 0 && names.length > 0 && <span className="quiet long">: {names.join(", ")}</span>}</li>)}</ul> : <p className="quiet">The studio has no app, and nobody else is in it.</p>;
          return (
            <>
              <p>It closes at once, and you cannot undo it. With it goes:</p>
              {list}
              {all.fresh ? <div><Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Delete the studio</Button></div> : <SignInAgain />}
              {asked && (
                <Ask sign="delete" title={`Delete ${name}?`} typed={name} yes="Delete the studio" disabled={!steam.ready} busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={() => (setAsked(false), steam.clear(), remove.clear())}>
                  <p>You cannot undo it. If you may want the scores later, export the studio first.</p>
                  {list}
                  <p className="quiet small">Backups of the database and Cloudflare's history can hold older data for up to 30 days more. It can be longer if a new backup can't be made. A note with only the id stays for 60 days.</p>
                  {steam.question}
                  {remove.busy && <p className="quiet small">This can take a moment. Keep the page open.</p>}
                </Ask>
              )}
            </>
          );
        }}
      </Loaded>
    </Part>
  );
}
