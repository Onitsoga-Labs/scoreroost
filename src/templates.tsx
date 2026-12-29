import { useState } from "react";
import { useNavigate } from "react-router";
import type { Rewards as Setup, SavedRewards } from "../worker/contract";
import { DEFAULT_ICONS } from "../worker/looks";
import { TEMPLATES, type Template } from "../worker/templates";
import { Words, useApp } from "./app";
import { api, useAct, useData } from "./api";
import { type Clash, LISTS, type List, NAME, SHORT, clashesOf, withKeys } from "./setup-form";
import { Token } from "./badge";
import { SIGN } from "./signs";
import { Button, Check, Field, Go, Icon, Loaded, Page, State, Wrong } from "./ui";

import "./rewards.css";

/* Ready setups for common game features. A save makes new things only: a key that the app has already is shown, and the person writes another one. */

export default function Templates() {
  const { app, at } = useApp();
  const setup = useData<Setup>(`${at}/setup`);
  const may = app.may.boards && app.status === "live";
  return (
    <Page title="Templates" about="Ready setups for common game features. Save one, then change it like anything you made." action={<Go to={`/app/${app.id}/rewards`} icon="arrow-left">Rewards</Go>}>
      {may ? (
        <Loaded from={setup} height="60rem">
          {(data) => (
            <ul className="templates">
              {TEMPLATES.map((template) => (
                <One key={template.key} template={template} data={data} reload={setup.reload} />
              ))}
            </ul>
          )}
        </Loaded>
      ) : (
        <p className="quiet">{app.may.boards ? "This app takes no change now." : `An owner, an admin or a member of ${app.workspace.name} can save one.`}</p>
      )}
    </Page>
  );
}

/** Each thing that it makes, with what it does in one line. What a rule does stands in the words of the template. */
const bringsOf = (setup: Template["setup"]) =>
  (Object.keys(LISTS) as List[]).flatMap((list) =>
    (setup[list] ?? []).map((one) => ({ list, key: one.key, title: one.title, icon: "icon" in one ? one.icon : undefined, says: list === "rules" ? "" : (SHORT[list] as (one: unknown) => string)(one) })),
  );
const id = ({ list, key }: Clash) => `${list} ${key}`;

const SIGNS: Record<List, string> = { boards: SIGN.board, streaks: SIGN.streak, currencies: SIGN.currency, goals: SIGN.achievement, counters: SIGN.counter, rules: SIGN.rule, leagues: SIGN.league };
const MANY: Record<List, string> = { boards: "boards", streaks: "streaks", currencies: "currencies", goals: "achievements", counters: "counters", rules: "rules", leagues: "leagues" };

/** How much of each a template makes, so that two can be compared at a look. */
const Sums = ({ setup }: { setup: Template["setup"] }) => (
  <p className="sums small quiet">
    {(Object.keys(LISTS) as List[]).map((list) => {
      const n = setup[list]?.length;
      return n ? <span key={list} className="signed"><Icon name={SIGNS[list]} />{n} {n === 1 ? LISTS[list] : MANY[list]}</span> : null;
    })}
  </p>
);

const Brings = ({ things }: { things: ReturnType<typeof bringsOf> }) => (
  <ul className="brings">
    {things.map(({ list, key, title, icon, says }) => (
      <li key={`${list} ${key}`}>
        <span className="quiet small">{list !== "goals" && <><Icon name={SIGNS[list]} /> </>}{LISTS[list]}</span>
        <p>
          {list === "goals" && <><Token icon={icon ?? DEFAULT_ICONS.goal} size={40} /> </>}
          <b className="long">{title}</b> <code className="quiet small long">{key}</code>
          {says && <span className="quiet small"><Words>{says}</Words></span>}
        </p>
      </li>
    ))}
  </ul>
);

function One({ template, data, reload }: { template: Template; data: Setup; reload: () => Promise<void> }) {
  const { app, at, reload: reloadApp } = useApp();
  const go = useNavigate();
  const [to, setTo] = useState<Record<string, string>>({});
  const [use, setUse] = useState<string[]>([]);
  const [asked, setAsked] = useState(false); // Another key is asked for only of who wants this one.
  const has = { ...data, boards: app.boards };
  const clashes = clashesOf(template.setup, has);
  const taken = (list: List, key: string) => has[list].some((one) => one.key === key);
  // What keeps a new key from working. An empty one is not wrong yet.
  const wrong = (clash: Clash) => {
    const key = (to[id(clash)] ?? "").trim();
    if (!key) return undefined;
    if (!NAME.test(key)) return "Use 1 to 32 letters, numbers, _ or -, without spaces.";
    const twice = (template.setup[clash.list] ?? []).some((one) => one.key !== clash.key && (to[`${clash.list} ${one.key}`]?.trim() || one.key) === key);
    return taken(clash.list, key) || twice ? "This key is taken. Write another one." : undefined;
  };
  const reused = (clash: Clash) => clash.list === "currencies" && use.includes(clash.key);
  const ready = clashes.every((clash) => reused(clash) || (!!to[id(clash)]?.trim() && !wrong(clash)));
  const renamed = clashes.some((clash) => !reused(clash));

  const save = useAct(async () => {
    const sent = withKeys(template.setup, Object.fromEntries(clashes.map((clash) => [id(clash), to[id(clash)]?.trim() ?? clash.key])), use);
    // Somebody may have made one of these keys since the page read the setup. Asked first, so that nothing of theirs changes.
    const checked = await api<SavedRewards>(`${at}/setup`, { method: "POST", body: { ...sent, check: true } });
    if ((Object.keys(LISTS) as List[]).some((list) => checked[list]?.some(({ result }) => result !== "created"))) {
      await Promise.all([reload(), reloadApp()]);
      setAsked(true);
      throw { code: "taken", message: "This app got one of these keys a moment ago. Look at the keys above, then save again." };
    }
    await api(`${at}/setup`, { method: "POST", body: { ...sent, check: false } });
    await reloadApp(); // A template may have made a board.
    go(`/app/${app.id}/rewards`);
  }, `${template.title} is saved.`);

  return (
    <li>
      <form className="template" onSubmit={(e) => (e.preventDefault(), ready ? save.act() : setAsked(true))}>
        <div className="stack tight">
          <h2>{template.title}</h2>
          <p><Words>{template.says}</Words></p>
          <Sums setup={template.setup} />
        </div>
        <div className="stack tight">
          <h3 className="small">What your game does</h3>
          <p className="quiet small"><Words>{template.needs}</Words></p>
        </div>
        <div className="stack tight whole">
          {clashes.length > 0 && !asked && (
            <p className="small">
              <State is="warn"><span><Words>{`This app has ${clashes.map(({ key }) => `\`${key}\``).join(", ")} already.`}</Words></span></State>
            </p>
          )}
          {asked &&
            clashes.map((clash) => (
              <fieldset key={id(clash)} className="field">
                <legend className="sr">The {LISTS[clash.list]} {clash.key}</legend>
                <State is="warn"><span><Words>{`This app has a ${LISTS[clash.list]} \`${clash.key}\` already.`}</Words></span></State>
                {clash.list === "currencies" && (
                  <Check
                    label={`Pay into your ${clash.key}`}
                    about="Your currency stays as it is."
                    checked={reused(clash)}
                    onChange={(checked) => setUse((all) => (checked ? [...all, clash.key] : all.filter((key) => key !== clash.key)))}
                  />
                )}
                {!reused(clash) && (
                  <Field label={`Another key for the ${LISTS[clash.list]}`} className="mono" value={to[id(clash)] ?? ""} onChange={(key) => setTo((all) => ({ ...all, [id(clash)]: key }))} maxLength={32} autoComplete="off" spellCheck={false} wrong={wrong(clash)} />
                )}
              </fieldset>
            ))}
          {asked && renamed && <p className="quiet small">The words above name the template's keys. In your code, use the keys that you write here.</p>}
          {save.problem && <Wrong>{save.problem.message}</Wrong>}
          <div className="row">
            <Button type="submit" {...save.button} disabled={asked && !ready}>
              {clashes.length && !asked ? "Choose keys" : "Save"}<span className="sr"> {template.title}</span>
            </Button>
          </div>
          <details className="small">
            <summary>All that you get<span className="sr">: {template.title}</span></summary>
            <Brings things={bringsOf(template.setup)} />
          </details>
        </div>
      </form>
    </li>
  );
}
