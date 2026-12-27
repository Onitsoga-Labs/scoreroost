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
import { afterStudio, sumOf } from "./studios";
import { Page, Part, Sign, Switch, Wrong, count, useTell, useWayTo } from "./ui";

/** The settings of the open studio. Each part only for who may do it. */
export function StudioSettings() {
  const { studios, where, ...open } = useStudio();
  const apps = useApps();
  const go = useNavigate();
  const studio = open.studio!;
  const { id, name, role, may } = studio;
  const at = `/api/studios/${encodeURIComponent(id)}`;
  const goes = useData<StudioGoes>(may.own ? at : null);
  const { state: came } = useLocation();
  useWayTo("owner", "limits"); // From the account, and from an app.
  return (
    <Page title="Studio settings" about={where}>
      <div className="settings" key={id}>
        {came?.yours && role === "owner" && <KeysToRotate />}
        {(may.manage || (may.clear && studio.logo)) && (
          <Part sign="studio" title={may.manage ? "Name and logo" : "Logo"}>
            <LogoField of={studio} what="studio" at={`${at}/logo`} open={may.manage} onSaved={apps.reload} />
            {may.manage && <StudioName id={id} name={name} />}
          </Part>
        )}
        {may.manage && <SignInWith at={at} />}
        {may.clear && <PushKeys at={at} may={may} />}
        {may.clear && (may.manage || studio.viewer_messages) && <Viewers at={at} on={studio.viewer_messages} />}
        {!studio.frozen && <SpendingLimits level="studio" path={at} live />}
        <Limits />
        <Owner key={role} goes={goes} />
        {may.clear && !studio.frozen && <TakeWithYou at={at} />}
        {may.own && <DeleteStudio goes={goes} />}
        {role !== "owner" && (
          <Part sign="leave" title="Leave this studio">
            <p className="quiet">You lose its apps at once. To come back, an owner or an admin has to add you again.</p>
            {/* The page goes first: this studio is gone from the next list. */}
            <div><Leave id={id} name={name} onLeft={() => (go(afterStudio(studios, id), { replace: true }), apps.reload())} /></div>
          </Part>
        )}
      </div>
    </Page>
  );
}

/** Off, a viewer sees only how many new messages there are. Turning it off stays possible while the studio closes. */
function Viewers({ at, on }: { at: string; on: boolean }) {
  const apps = useApps();
  const tell = useTell();
  const save = useAct(async (messages: boolean) => {
    await api(`${at}/viewers`, { method: "PUT", body: { messages } });
    await apps.reload();
    tell(messages ? "Viewers can read messages from players now." : "Viewers see only how many messages are new.", { label: "Undo", run: () => void save.act(!messages) });
  });
  return (
    <Part sign="feedback" title="Messages from players">
      <Switch label="Viewers can read them" checked={on} disabled={save.busy} onChange={save.act} />
      <p className="quiet">A message can hold anything, also something personal. Owners, admins and members always read them.</p>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
    </Part>
  );
}

/** What the studio may have, and how much of it is used. */
function Limits() {
  const { studio } = useStudio();
  const { data } = useApps();
  const { id, most } = studio!;
  const used = sumOf(data!.apps, id).apps;
  return (
    <Part sign="app" title="Apps and people">
      <ul className="stack tight">
        <li><Sign of="app" /> {count(used)} of {count(most)} {most === 1 ? "app" : "apps"}. <span className="quiet">A test app does not count.</span></li>
        <li><Sign of="players" /> No limit on people</li>
      </ul>
    </Part>
  );
}
