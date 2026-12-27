import { useState } from "react";
import type { AlertKind, AlertRules, OpsAlerts } from "../../worker/contract";
import { ALERTS } from "../../worker/numbers";
import { api, useAct } from "../api";
import { Button, Num, Pick, State, Wrong, count, useTell, wrongNumber } from "../ui";

/* Which alerts come by mail, and when. What the desk shows is never a setting. */

type Way = AlertRules["kinds"][AlertKind];
const KINDS: [AlertKind, string, string][] = [
  ["limits", "Spending limits", "One is close or reached."],
  ["errors", "Errors", "Something failed, or far more fails than usual."],
  ["jobs", "Jobs and backups", "A job failed or is late, or the backup is old."],
  ["apps", "Apps", "One writes far more than before, or is nearly full."],
  ["people", "People and studios", "Nobody new can join, an app was reported, or a studio waits for you."],
];
const WAYS: { value: Way; label: string }[] = [{ value: "now", label: "At once" }, { value: "daily", label: "Once a day" }, { value: "desk", label: "Desk only" }];
const ALL_WAYS: { value: Way; label: string; about: string }[] = [
  { value: "now", label: "Tell me at once", about: "A mail as soon as this copy notices." },
  { value: "daily", label: "Once a day", about: "One mail with everything new. A day without news sends none." },
  { value: "desk", label: "Only on the desk", about: "No mail. You see it when you open this desk." },
];
/** The one way of all kinds, or nothing when they differ. */
export const wayOf = ({ kinds }: AlertRules) => (new Set(Object.values(kinds)).size === 1 ? kinds.errors : undefined);
export const setWay = (way: Way, old?: AlertRules) => api("/api/ops/alerts", { method: "PUT", body: { ...old, kinds: Object.fromEntries(KINDS.map(([kind]) => [kind, way])) } });

/** The first setup asks one thing only. Each kind has its own choice in the settings. */
export const OneWay = ({ value, onChange }: { value: Way; onChange: (way: Way) => void }) => <Pick label="When something needs you" value={value} onChange={onChange} options={ALL_WAYS} />;

const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
const clock = (hour: number) => `${String(hour).padStart(2, "0")}:00 UTC`;

export function Kinds({ it: { rules, defaults, alerts, waiting }, reload }: { it: OpsAlerts; reload: () => Promise<void> }) {
  const [kinds, setKinds] = useState(rules.kinds);
  const [hour, setHour] = useState(String(rules.hour));
  const [quiet, setQuiet] = useState(String(rules.quiet_hours));
  const [most, setMost] = useState(String(rules.error_mails));
  const tell = useTell();
  const daily = Object.values(kinds).includes("daily");
  const { least, most: top } = ALERTS.error_mails;
  const at = daily || !wrongNumber(hour, 0, 23) ? hour : String(rules.hour); // A slip in the field for the hour must not hold up a form that does not show it any more.
  const wrong = !!wrongNumber(at, 0, 23) || !!wrongNumber(most, least, top);
  const next = { kinds, hour: Number(at), quiet_hours: Number(quiet) as AlertRules["quiet_hours"], error_mails: Number(most) };
  const plain = ({ kinds, hour, quiet_hours, error_mails }: AlertRules) => [KINDS.map(([kind]) => kinds[kind]), hour, quiet_hours, error_mails];
  const changed = !same(plain(next), plain(rules));
  const usual = same(plain(rules), plain(defaults));
  const save = useAct(async (to: object, said: string) => {
    await api("/api/ops/alerts", { method: "PUT", body: to });
    tell(said);
    await reload();
  });
  const back = async () => {
    setKinds(defaults.kinds);
    setHour(String(defaults.hour));
    setQuiet(String(defaults.quiet_hours));
    setMost(String(defaults.error_mails));
    await save.act({}, "The defaults are back.");
  };
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), changed && !wrong && void save.act(next, "Your choices are saved."))}>
      <table className="table desk-kinds">
        <thead>
          <tr>
            <th scope="col">What happens</th>
            <th scope="col">When you get a mail</th>
          </tr>
        </thead>
        <tbody>
          {KINDS.map(([kind, name, about]) => (
            <tr key={kind}>
              <td>
                <b>{name}</b>
                <p className="quiet small">{about}</p>
              </td>
              <td><Pick label={name} hideLabel options={WAYS} value={kinds[kind]} onChange={(way) => setKinds({ ...kinds, [kind]: way })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {alerts === "off" && <p><State is="warn">Alerts are off</State> <span className="small">None of these sends a mail until you turn them on.</span></p>}
      {daily && <Num label="Hour of the daily mail, in UTC" hint="From 0 to 23. A day without news sends none." least={0} most={23} value={hour} onChange={setHour} />}
      {waiting > 0 && alerts === "on" && <p className="quiet small">{waiting === 1 ? "1 alert waits" : `${count(waiting)} alerts wait`} for the mail at {clock(rules.hour)}.</p>}
      <details className="more" open={rules.quiet_hours !== defaults.quiet_hours || rules.error_mails !== defaults.error_mails}>
        <summary>More about mails for errors</summary>
        <div className="stack">
          <Pick label="The same error sends no second mail for" value={quiet} onChange={setQuiet} options={ALERTS.quiet_hours.map((n) => ({ value: String(n), label: n === 1 ? "1 hour" : `${n} hours` }))} />
          <Num label="Most mails about errors in an hour" hint={`From ${least} to ${top}, for all errors together. The last one says that more can be on the desk.`} least={least} most={top} value={most} onChange={setMost} />
        </div>
      </details>
      <div className="row">
        <Button type="submit" {...save.button} disabled={!changed || wrong}>Save the choices</Button>
        {!usual && <Button kind="plain" icon="arrows-clockwise" disabled={save.busy} onClick={back}>Back to the defaults</Button>}
      </div>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
    </form>
  );
}
