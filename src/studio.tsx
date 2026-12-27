import { useEffect, useState } from "react";
import { useApp } from "./app";
import { api, useAct } from "./api";
import { named } from "./setup-form";
import { Need } from "./privacy";
import { useApps } from "./shell";
import { Button, Check, Code, Part, Wrong, useTell } from "./ui";

/* One player in the games of one studio: the other apps of the workspace, by name. worker/studio.ts has the rules. */

const GONE = "An app that is gone";

/**
 * The other apps that this one can reach, or be reached by: those of its workspace, live ones for a live app and test apps for a test app.
 * `nameOf` is for a line that names one of them. While the list loads, `ready` is false and nothing is called gone.
 */
export function useOtherApps() {
  const { app } = useApp();
  const { data } = useApps();
  const others = (data?.apps ?? []).filter((one) => one.workspace === app.workspace.id && one.id !== app.id && !!one.test === !!app.test_of);
  const nameOf = (id: string) => others.find((one) => one.id === id)?.name;
  const names = (reads: string, ids: string[]) => (data ? named(reads, ids, nameOf) : reads);
  return { others, names, ready: !!data };
}

/** In the settings: which apps may send actions to this one. */
export function StudioPart({ from, reload }: { from: string[]; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const { others, ready } = useOtherApps();
  const tell = useTell();
  const [chosen, setChosen] = useState(from);
  useEffect(() => setChosen(from), [from.join()]);
  const live = app.status === "live";
  const save = useAct(async (studio_from: string[], undo?: string[]) => {
    await api(`${at}/setup`, { method: "POST", body: { studio_from, check: false } });
    await reload();
    setChosen(studio_from);
    tell("The apps are saved.", undo && { label: "Undo", run: () => void save.act(undo) });
  });
  // One that was named and is not here any more stays in the list until the person takes it out.
  const gone = ready ? from.filter((id) => !others.some((one) => one.id === id)) : [];
  const list = [...others.map(({ id, name }) => ({ id, name })), ...gone.map((id) => ({ id, name: GONE }))];
  const same = [...chosen].sort().join() === [...from].sort().join();
  return (
    <Part sign="players" title="Players in your other games">
      <p className="quiet">
        A rule of another app of yours can count an action here. It works for a player who said yes in both games, and both games must use the same id for the player. The yes comes from your
        server.
      </p>
      {list.length > 0 && <Need of="studio" />}
      {app.for_children && list.length > 0 && <p>This app is made for children, so you cannot add an app here.</p>}
      {!ready ? (
        <div role="status" className="loading" style={{ height: "5rem" }}>
          <span className="sr">Loading</span>
        </div>
      ) : !list.length ? (
        <p className="quiet">{app.workspace.name} has no second app yet. When it has one, you can let its actions in here.</p>
      ) : (
        <form className="stack" onSubmit={(e) => (e.preventDefault(), !same && save.act(chosen, from))}>
          <fieldset className="field">
            <legend>Apps that may send actions to this one</legend>
            <div>
              {list.map(({ id, name }) => (
                <Check key={id} label={name} checked={chosen.includes(id)} disabled={!live || (!!app.for_children && !chosen.includes(id))} onChange={(on) => setChosen((all) => (on ? [...all, id] : all.filter((one) => one !== id)))} />
              ))}
            </div>
          </fieldset>
          {save.problem && <Wrong>{save.problem.message}</Wrong>}
          <div>
            <Button type="submit" {...save.button} disabled={!live || same}>
              Save the apps
            </Button>
          </div>
        </form>
      )}
      {list.length > 0 && (
        <details className="wide-code">
          <summary>How your server sends a player's yes</summary>
          <p className="quiet small">
            Send it to each of the two apps, with that app's key, for a player whom the app has seen. <code>"on":false</code> takes it back.
          </p>
          <Code what="the call">{`curl -X PUT ${location.origin}/v1/players/player-1/studio \\
  -H "Authorization: Bearer $SCOREROOST_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"on":true}'`}</Code>
        </details>
      )}
    </Part>
  );
}
