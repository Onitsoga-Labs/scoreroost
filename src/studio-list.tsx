import { Suspense, useState } from "react";
import { Link, Navigate, Outlet, useNavigate, useParams } from "react-router";
import type { AppLine, WorkspaceLine } from "../worker/contract";
import { api, useAct } from "./api";
import "./rooms.css";
import { useApps, useStudio } from "./shell";
import { Strip } from "./strip";
import { NEW_STUDIO, atStudio, notesOf, offeredTo, sumOf } from "./studios";
import { Button, Field, Figure, Go, Loaded, Logo, NoPage, Page, Signed, State } from "./ui";

/** The start: the one studio, or all of them. Somebody without one makes it here. */
export function Start() {
  const apps = useApps();
  return (
    <Loaded from={apps} height="60vh">
      {({ workspaces: studios, apps }) =>
        studios.length > 1 ? (
          <Page title="Your studios" action={<Go to={NEW_STUDIO} icon="plus">New studio</Go>}>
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
  }, () => `${name.trim()} is made. Add your first app.`);
  return (
    <Page title={first ? "Name your studio" : "New studio"} about="A studio holds your apps and the people who work on them.">
      <form className="ask" onSubmit={(e) => (e.preventDefault(), name.trim() && make.act())}>
        <Field label="Name of the studio" hint="Its people see it in their menu. You can change it later." value={name} onChange={setName} maxLength={60} autoComplete="off" required wrong={make.problem?.message} />
        <Button type="submit" kind="main" {...make.button} disabled={!name.trim()}>Make the studio</Button>
      </form>
    </Page>
  );
}
