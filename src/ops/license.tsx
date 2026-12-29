import { useState } from "react";
import { Link } from "react-router";
import type { OpsLicense } from "../../worker/contract";
import { DAY, dateOf } from "../../worker/app-object/day";
import { FREE_UNDER, GROWTH_DAYS } from "../../worker/license-words";
import { LIST, WEBSITE } from "../../worker/website";
import { api, type Problem, isProblem, useAct, useData } from "../api";
import { useUnsaved } from "../unsaved";
import { Ask, Button, Field, Loaded, Page, Part, State, count } from "../ui";
import { Risk } from "./kit";
import { JoinList } from "./list";

/** The form on our website. `noreferrer` keeps the address of this copy out of the visit. */
const Form = ({ children, button }: { children: string; button?: boolean }) => <a className={button ? "button" : undefined} href={`${WEBSITE}/docs/license#buy`} target="_blank" rel="noreferrer">{children}</a>;

/* The license of this copy. It takes our name off what players see, and nothing else asks for it: worker/license.ts. */

/** The state in a word or two, and in a sentence. */
function says({ state, license, hides_name, name_until }: OpsLicense, now: number): [is: Parameters<typeof State>[0]["is"], short: string, long: string] {
  if (!license)
    return state === "none"
      ? ["none", "no license key", `This copy has no license key. If your studio earned less than ${FREE_UNDER} in the last 12 months, you don't need one. Everything works, and players see our name on frames, score cards and board pages.`]
      : state === "unknown_key"
        ? ["bad", "not known", "This version does not know who signed the saved license. Everything works, and players see our name."]
        : ["bad", "does not work", "The saved key cannot be read. Everything works, and players see our name. Paste the key again."];
  const days = Math.round((Date.parse(license.until) - Date.parse(dateOf(now))) / DAY); // By the dates of UTC. The last day itself counts.
  if (state === "starts") return ["wait", `starts ${license.from}`, "The license has not started. Until then players see our name."];
  if (state === "valid") return ["good", "runs", "The license runs. Players do not see our name."];
  if (state === "ending") return ["warn", days < 1 ? "ends today" : days === 1 ? "ends tomorrow" : `ends in ${days} days`, `The license ends soon. Nothing stops then, and our name stays away until ${name_until}.`];
  return ["warn", "ended", hides_name ? `The license ended, and nothing stopped. Our name stays away until ${name_until}.` : "The license ended, and nothing stopped. Players see our name again."];
}

export function License() {
  const found = useData<OpsLicense>("/api/ops/license");
  return (
    <Page title="License" about="The license of this copy. The games never ask for it, so nothing stops without one.">
      <Loaded from={found} height="24rem">
        {(it) => <Now it={it} reload={found.reload} />}
      </Loaded>
    </Page>
  );
}

function Now({ it, reload }: { it: OpsLicense; reload: () => Promise<void> }) {
  const { license } = it;
  const [is, short, long] = says(it, Date.now());
  const remove = async () => {
    await api("/api/ops/license", { method: "DELETE" });
    await reload();
  };
  return (
    <>
      <Part sign="license" title="This copy" side={<State is={is}>{short}</State>}>
        <p>{long}</p>
        {license && (
          <dl className="asks">
            <div><dt>Studio</dt><dd>{license.studio}</dd></div>
            <div><dt>Order</dt><dd><span className="mono">{license.order}</span></dd></div>
            <div><dt>First day</dt><dd><span className="mono">{license.from}</span></dd></div>
            <div><dt>Last day</dt><dd><span className="mono">{license.until}</span> <span className="quiet">until midnight UTC</span></dd></div>
          </dl>
        )}
        {it.state !== "none" && (
          <div>
            <Risk label="Remove the license" sign="delete" title="Remove the license?" yes="Remove it" says="The license is gone from this copy." run={remove}>
              <p>{it.hides_name ? "Players see our name again within a minute. " : ""}Keep the key somewhere else first: this page never shows it.</p>
            </Risk>
          </div>
        )}
      </Part>
      {it.many_players !== null && (
        <Part sign="players" title="Your games are growing">
          <p>
            They reached <Link to="/ops/apps">{count(it.many_players)} players</Link> in one month. If your whole studio earned {FREE_UNDER} or more in the last 12 months, it's time to get a commercial license. If it earned less, carry on as you are. You don't pay us anything.
          </p>
          <p>Nothing stops or slows down either way, and there's no rush. You have {GROWTH_DAYS} days after you pass {FREE_UNDER}. Tell us about your games, and we'll sort out the rest by email.</p>
          <div>
            <Form button>Tell us about your games</Form>
          </div>
          <p className="quiet">This copy didn't tell us any of this. We only know what you write to us.</p>
        </Part>
      )}
      <Paste saved={it.state !== "none"} reload={reload} />
      {LIST.open && (
        <Part sign="email" title="News from ScoreRoost">
          <JoinList />
        </Part>
      )}
    </>
  );
}

/** A wrong key changes nothing. One that would take something away asks first. */
function Paste({ saved, reload }: { saved: boolean; reload: () => Promise<void> }) {
  const [key, setKey] = useState("");
  const [wrong, setWrong] = useState("");
  const [worse, setWorse] = useState<string>();
  useUnsaved(!!key.trim());
  const send = async (sure: boolean) => {
    await api("/api/ops/license", { method: "PUT", body: { key, sure } });
    await reload();
    setKey("");
    setWorse(undefined);
  };
  const save = useAct(
    async () => {
      try {
        await send(false);
        return true;
      } catch (problem) {
        const { code, message }: Problem = isProblem(problem) ? problem : { code: "", message: "Something broke. Try again." };
        // The question that opens is the answer to these two.
        if (code === "license_ends_earlier") return setWorse("This license ends earlier than the saved one.");
        if (code === "license_starts_later") return setWorse("This license has not started. Until its first day players see our name again.");
        setWrong(message);
        throw problem; // So that the button says it did not happen.
      }
    },
    (saved) => (saved ? "The license is saved." : undefined),
  );
  const replace = useAct(async () => {
    await send(true);
    save.clear();
  }, "The license is saved.");
  return (
    <Part sign="add" title={saved ? "Another key" : "Add a license key"}>
      <p className="quiet">A key comes with a commercial license, and it takes our name off what players see. Did your studio earn {FREE_UNDER} or more? <Form>Tell us about your studio</Form>, and we'll write back by email. <a href="/docs/license">About the license</a></p>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), key.trim() ? save.act() : setWrong("Paste the key first."))}>
        <Field className="mono" label="License key" hint="It starts with srl1. Line breaks do no harm." rows={5} value={key} onChange={(text) => (setKey(text), setWrong(""))} wrong={wrong} />
        <div className="row">
          <Button type="submit" kind="main" {...save.button}>Save the license</Button>
        </div>
      </form>
      {worse && (
        <Ask sign="license" title="Replace the license?" yes="Replace it" busy={replace.busy} problem={replace.problem} onYes={() => replace.act()} onNo={() => (setWorse(undefined), replace.clear(), save.clear())}>
          <p>{worse}</p>
        </Ask>
      )}
    </Part>
  );
}
