import { Suspense, useState } from "react";
import { Link, Navigate, Outlet, useNavigate, useParams } from "react-router";
import type { AppLine, MyInvite, WorkspaceLine } from "../worker/contract";
import { api, isProblem, useAct } from "./api";
import "./rooms.css";
import { ROLES } from "./people";
import { useApps, useStudio } from "./shell";
import { Strip } from "./strip";
import { NEW_STUDIO, atStudio, notesOf, offeredTo, sumOf } from "./studios";
import { Button, Field, Figure, Go, Loaded, Logo, NoPage, Page, Signed, State, Trouble, When, useTell } from "./ui";

/** The start: the one studio, or all of them. Somebody without one makes it here. Invites that wait stand first. */
export function Start() {
  const apps = useApps();
  return (
    <Loaded from={apps} height="60vh">
      {({ workspaces: studios, apps, invites }) =>
        invites.length && !studios.length ? (
          <Page title="You are invited" about="A studio holds games and the people who work on them. Join one, or make your own.">
            <Invites invites={invites} />
            <div className="row"><Go to={NEW_STUDIO} icon="plus">Make your own studio</Go></div>
          </Page>
        ) : studios.length > 1 || invites.length ? (
          <Page title={studios.length > 1 ? "Your studios" : "Your studio"} action={<Go to={NEW_STUDIO} icon="plus">New studio</Go>}>
            {invites.length > 0 && <Invites invites={invites} />}
            {studios.filter(offeredTo).map((studio) => <Strip key={studio.id} studio={studio} named />)}
            <ul className="apps studios">
              {studios.map((studio) => <Line key={studio.id} studio={studio} apps={apps} />)}
            </ul>
          </Page>
        ) : studios.length ? (
          <>
            <Navigate to={atStudio(studios[0]!.id)} replace />
            <div className="loading" style={{ height: "60vh" }} />
          </>
        ) : (
          <NewStudio />
        )
      }
    </Loaded>
  );
}

/** Says yes or no to an invite in the person's own list, and answers what to tell them. An invite that is over leaves the page too, so its end is a message and no error. */
export async function answerInvite({ id, workspace: name }: MyInvite, yes: boolean): Promise<{ studio?: string; says: string }> {
  try {
    const { workspace: studio } = await api<{ workspace?: string }>(`/api/people/invite/${yes ? "accept" : "decline"}`, { method: "POST", body: { id } });
    return { studio, says: yes ? `You are in ${name} now.` : "You said no, and the invite is gone." };
  } catch (problem) {
    if (!isProblem(problem) || !["no_invite", "already_here"].includes(problem.code)) throw problem;
    return { says: "This invite is not open any more. If you accepted it already, the studio is in your list." };
  }
}

/** The sign-in proved the address, so nobody needs the link of an invite for this. */
function Invites({ invites }: { invites: MyInvite[] }) {
  const { reload } = useApps();
  const tell = useTell();
  const go = useNavigate();
  const [asked, setAsked] = useState<{ id: string; yes: boolean }>();
  const answer = useAct(async (invite: MyInvite, yes: boolean) => {
    setAsked({ id: invite.id, yes });
    const { studio, says } = await answerInvite(invite, yes);
    await reload();
    if (studio) go(atStudio(studio));
    else document.getElementById("work")?.focus(); // The button went with the invite.
    tell(says);
  });
  const busy = (id: string, yes: boolean) => answer.busy && asked?.id === id && asked.yes === yes;
  return (
    <>
      {invites.map((invite) => (
        <section key={invite.id} className="note strip" aria-label={`Invite to ${invite.workspace}`}>
          <State is="wait">
            <span>
              <b><bdi>{invite.workspace}</bdi></b>
              <br />
              <span className="mono long">{invite.by}</span> invites you. Your role: {ROLES[invite.role].label.toLowerCase()}. The invite ends <When time={invite.expires} />.
            </span>
          </State>
          <div className="row">
            <Button kind="main" icon="check" busy={busy(invite.id, true)} onClick={() => answer.act(invite, true)}>Join the studio</Button>
            <Button kind="plain" busy={busy(invite.id, false)} onClick={() => answer.act(invite, false)}>No, thanks</Button>
          </div>
        </section>
      ))}
      {answer.problem && <Trouble problem={answer.problem} />}
      <p className="quiet small">The owner and the admins of a studio see your email address. You can leave a studio at any time.</p>
    </>
  );
}

function Line({ studio, apps }: { studio: WorkspaceLine; apps: AppLine[] }) {
  const { id, name, frozen, role } = studio;
  const at = atStudio(id);
  const sum = sumOf(apps, id);
  const notes = notesOf(studio).filter((note) => note !== role);
  return (
    <li>
      <Logo of={studio} size={40} />
      <div className="who">
        <h2><Link className="whole" to={at}>{name}</Link></h2>
        {(notes.length > 0 || role !== "owner") && (
          <p className="row small">
            {role !== "owner" && <span className="quiet"><Signed of={role}>You are {role === "admin" ? "an" : "a"} {role}</Signed></span>}
            {notes.map((note) => <State key={note} is={frozen ? "bad" : note.includes("offer") ? "wait" : "warn"}>{note}</State>)}
          </p>
        )}
      </div>
      <dl>
        <div><dt>{sum.apps === 1 ? "app" : "apps"}</dt><dd><Link to={at}><Figure n={sum.apps} /></Link></dd></div>
        <div><dt>{sum.events === 1 ? "event today" : "events today"}</dt><dd><Link to={at}><Figure n={sum.events} /></Link></dd></div>
      </dl>
    </li>
  );
}

/** Around the pages of one studio. One that is not there and one that the person is not in look the same. */
export function StudioPages() {
  const id = useParams().studio!;
  const apps = useApps();
  const here = apps.data?.workspaces.some((one) => one.id === id);
  if (!apps.data || (!here && apps.problem)) return <Loaded from={{ ...apps, data: undefined }} height="60vh">{() => null}</Loaded>;
  return here ? <Suspense><Outlet key={id} /></Suspense> : <NoPage />;
}

export const NewStudioPage = () => <Loaded from={useApps()} height="60vh">{() => <NewStudio />}</Loaded>;
function NewStudio() {
  const { studios } = useStudio();
  const [first] = useState(!studios.length); // The new one joins the list a moment before the page changes.
  const { reload } = useApps();
  const go = useNavigate();
  const [name, setName] = useState("");
  const make = useAct(async () => {
    const { id } = await api<{ id: string }>("/api/studios", { method: "POST", body: { name: name.trim() } });
    await reload();
    go(atStudio(id), { replace: true });
  });
  return (
    <Page title={first ? "Name your studio" : "New studio"} about="A studio holds your apps and the people who work on them.">
      <form className="ask" onSubmit={(e) => (e.preventDefault(), name.trim() && make.act())}>
        <Field label="Name of the studio" hint="People see it in an invite and in their menu. You can change it later." value={name} onChange={setName} maxLength={60} autoComplete="off" required wrong={make.problem?.message} />
        <Button type="submit" kind="main" {...make.button} disabled={!name.trim()}>Make the studio</Button>
      </form>
    </Page>
  );
}
