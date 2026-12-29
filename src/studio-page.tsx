import { useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import type { StudioGoes } from "../worker/contract";
import { api, useAct, useData } from "./api";
import { TakeWithYou } from "./copies";
import { DeleteStudio, KeysToRotate, Owner } from "./handover";
import { SpendingLimits } from "./limits";
import { LogoField } from "./logo-field";
import { Leave, StudioName } from "./people";
import { PushKeys } from "./push-keys";
import { SignInWith } from "./sign-in-with";
import "./settings.css";
import { useApps, useStudio } from "./shell";
import { afterStudio, atStudio, sumOf } from "./studios";
import { tell } from "./tell";
import { Page, Part, Sign, Switch, Views, Wrong, count } from "./ui";
import { STUDIO_VIEWS } from "./views";

/** The settings of the open studio, one view at a time. Each only for who may do it. */
export function StudioSettings() {
  const { where, studio } = useStudio();
  const { id, role, may, frozen } = studio!;
  const at = `/api/studios/${encodeURIComponent(id)}`;
  // Who just became the owner still reads which keys to rotate after a look at another view.
  const came = useRef(false);
  came.current ||= !!useLocation().state?.yours;
  return (
    <Page title="Studio settings" about={where}>
      <Views
        label="Studio settings"
        base={`${atStudio(id)}/settings`}
        views={STUDIO_VIEWS.settings}
        show={{
          "": () => <General at={at} yours={came.current && role === "owner"} />,
          "sign-in": may.manage && (() => <SignInWith at={at} />),
          push: may.clear && (() => <PushKeys at={at} may={may} />),
          limits: !frozen && (() => <SpendingLimits level="studio" path={at} live />),
          data: may.clear && !frozen && (() => <TakeWithYou at={at} />),
          owner: () => <Ownership at={at} />,
        }}
      />
    </Page>
  );
}

function General({ at, yours }: { at: string; yours: boolean }) {
  const apps = useApps();
  const studio = useStudio().studio!;
  const { id, name, may, most } = studio;
  const used = sumOf(apps.data!.apps, id).apps;
  return (
    <>
      {yours && <KeysToRotate />}
      {(may.manage || (may.clear && studio.logo)) && (
        <Part sign="studio" title={may.manage ? "Name and logo" : "Logo"}>
          {may.manage && <StudioName id={id} name={name} />}
          <LogoField of={studio} what="studio" at={`${at}/logo`} open={may.manage} onSaved={apps.reload} />
        </Part>
      )}
      {may.clear && (may.manage || studio.viewer_messages) && <Viewers at={at} on={studio.viewer_messages} />}
      <Part sign="app" title="Apps and people">
        <ul className="stack tight">
          <li><Sign of="app" /> {count(used)} of {count(most)} {most === 1 ? "app" : "apps"}. <span className="quiet">A test app does not count.</span></li>
          <li><Sign of="players" /> No limit on people</li>
        </ul>
      </Part>
    </>
  );
}

/** Off, a viewer sees only how many there are, of feedback and of creations. Turning it off stays possible while the studio closes. */
function Viewers({ at, on }: { at: string; on: boolean }) {
  const apps = useApps();
  const save = useAct(async (messages: boolean) => {
    await api(`${at}/viewers`, { method: "PUT", body: { messages } });
    await apps.reload();
    tell(messages ? "Viewers can read what players write now." : "Viewers see only how many there are.", { label: "Undo", run: () => void save.act(!messages) });
  }, null); // It says it above, with an Undo.
  return (
    <Part sign="feedback" title="What viewers can read">
      <Switch label="Viewers can read what players write" checked={on} disabled={save.busy} onChange={save.act} />
      <p className="quiet">This opens Feedback and Creations in every app of this studio. Without it, viewers see only how many there are. Owners, admins and members always read them. What players write can hold anything, also something personal.</p>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
    </Part>
  );
}

/** Who owns the studio, and the two ways out of it. They stand last. */
function Ownership({ at }: { at: string }) {
  const { studios, studio } = useStudio();
  const { id, name, role, may } = studio!;
  const apps = useApps();
  const go = useNavigate();
  const goes = useData<StudioGoes>(may.own ? at : null);
  return (
    <>
      <Owner key={role} goes={goes} />
      {role !== "owner" && (
        <Part sign="leave" title="Leave this studio">
          <p className="quiet">You lose its apps at once. To come back, an owner or an admin has to add you again.</p>
          {/* The page goes first: this studio is gone from the next list. */}
          <div><Leave id={id} name={name} onLeft={() => (go(afterStudio(studios, id), { replace: true }), apps.reload())} /></div>
        </Part>
      )}
      {may.own && <DeleteStudio goes={goes} />}
    </>
  );
}
