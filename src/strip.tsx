import { useState } from "react";
import { useNavigate } from "react-router";
import type { MailNow, WorkspaceLine } from "../worker/contract";
import { api, useAct } from "./api";
import { useApps } from "./shell";
import { type Act, atStudio, endingOf, stripOf } from "./studios";
import { Ask, Button, Go, State, Wrong, useTell } from "./ui";

const DOES: Record<Act, { label: string; path: string; method: string; done: (name: string) => string }> = {
  take: { label: "Become its owner", path: "/take", method: "POST", done: (name) => `You are the owner of ${name} now.` },
  accept: { label: "Yes, become its owner", path: "/handover/accept", method: "POST", done: (name) => `You are the owner of ${name} now.` },
  decline: { label: "No, leave it", path: "/handover", method: "DELETE", done: (name) => `You said no. ${name} stays as it is.` },
  stop: { label: "Stop the offer", path: "/handover", method: "DELETE", done: (name) => `The offer is stopped. You stay the owner of ${name}.` },
};

/** The end of the service, on every page of the app. Nobody can close it. `studio`: the open one, which the link leads to. */
export function Ending({ last_day, studio }: { last_day?: string; studio?: WorkspaceLine }) {
  const says = endingOf(last_day, Date.now());
  if (!says) return null;
  return (
    <section className="note strip" aria-label="The end of ScoreRoost">
      <State is={says.is}><span>{says.says}{studio && !studio.may.clear && !studio.frozen && " Its owner or an admin can download this studio."}</span></State>
      {studio?.may.clear && (
        <div className="row">
          <Go to={`${atStudio(studio.id)}/settings#export`} icon="download-simple">Download <bdi>{studio.name}</bdi></Go>
        </div>
      )}
    </section>
  );
}

/** When email fails, no mail can say so. The owner of the copy reads it on each page of the desk and of the app. */
export const MailFails = ({ mail }: { mail?: MailNow }) =>
  mail?.state === "fails" && (
    <section className="note strip" aria-label="Email from this copy">
      <State is="bad"><span><b>Email from this copy fails.</b> {mail.says}</span></State>
      <div className="row"><Go to="/ops/settings#alerts">See what to do</Go></div>
    </section>
  );

/** What must be seen about a studio, on each of its pages and on those of its apps. `named`: on a page with several studios. */
export function Strip({ studio, named }: { studio: WorkspaceLine; named?: boolean }) {
  const { id, name } = studio;
  const { reload } = useApps();
  const tell = useTell();
  const go = useNavigate();
  const [asked, setAsked] = useState<"take" | "accept" | "decline">();
  const run = useAct(async (act: Act) => {
    const { path, method, done } = DOES[act];
    await api(`/api/studios/${encodeURIComponent(id)}${path}`, { method, body: method === "POST" ? {} : undefined });
    await reload();
    setAsked(undefined);
    if (act === "take" || act === "accept") go(`${atStudio(id)}/settings`, { state: { yours: true } }); // There the new owner reads which keys to rotate.
    tell(done(name));
  });
  const strip = stripOf(studio, Date.now());
  if (!strip) return null;
  const { is, says, acts } = strip;
  const button = (act: Act) =>
    act === "stop" ? (
      <Button key={act} {...run.button} onClick={() => run.act(act)}>{DOES.stop.label}</Button>
    ) : (
      <Button key={act} onClick={() => setAsked(act)}>{DOES[act].label}</Button>
    );
  return (
    <section className="note strip" aria-label={`About the studio ${name}`}>
      <State is={is}><span>{named && <><b><bdi>{name}</bdi></b><br /></>}{says}</span></State>
      {acts.length > 0 && <div className="row">{acts.map(button)}</div>}
      {run.problem && !asked && <Wrong>{run.problem.message}</Wrong>}
      {asked && (
        <Ask
          sign={asked === "decline" ? undefined : "owner"}
          title={asked === "decline" ? `Say no to ${name}?` : `Become the owner of ${name}?`}
          yes={asked === "decline" ? "Say no" : "Become its owner"}
          calm
          busy={run.busy}
          problem={run.problem}
          onYes={() => run.act(asked)}
          onNo={() => (setAsked(undefined), run.clear())}
        >
          {asked === "decline" ? <p>The offer ends, and your role stays as it is.</p> : <p>Its games, keys and agents go on.{asked === "accept" && " The old owner becomes an admin."}</p>}
        </Ask>
      )}
    </section>
  );
}
