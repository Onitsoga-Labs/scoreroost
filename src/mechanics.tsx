import { useState } from "react";
import { useApp } from "./app";
import { api, useAct } from "./api";
import { PublicCall } from "./keys";
import { MOST as FAR } from "../worker/app-object/day"; // Also the `most` of a counter without a limit.
import type { CounterLine, LeagueLine, Rewards } from "../worker/contract";
import { useLooks } from "./looks";
import { Need } from "./privacy";
import { More, Sheet, useNames, wrongName } from "./reward-kit";
import { NAME, actionsOf } from "./setup-form";
import { Ask, Button, Check, Field, Num, Pick, Sign, Suggest, Wrong, count, wrongNumber } from "./ui";

/* The forms of a counter and of a league. */

const UNITS = { seconds: 1, minutes: 60, hours: 3600, days: 86_400 };
type Unit = keyof typeof UNITS;

export function CounterForm({ old, data }: { old?: CounterLine; data: Rewards }) {
  const names = useNames(data.counters, old);
  const looks = useLooks("counter", old, { title: names.title });
  const refill = old?.refill;
  const [who, setWho] = useState(old?.for ?? "player");
  const [start, setStart] = useState(old?.start ? String(old.start) : "");
  const [least, setLeast] = useState(old?.least ? String(old.least) : "");
  const [most, setMost] = useState(old && old.most !== undefined && old.most !== FAR ? String(old.most) : "");
  const [moves, setMoves] = useState<"no" | "up" | "down">(!refill ? "no" : refill.amount > 0 ? "up" : "down");
  const [by, setBy] = useState(refill ? String(Math.abs(refill.amount)) : "1");
  // The largest unit that says it in a whole number.
  const [unit, setUnit] = useState<Unit>(() => (refill ? (Object.keys(UNITS) as Unit[]).findLast((one) => refill.every_seconds % UNITS[one] === 0)! : "minutes"));
  const [every, setEvery] = useState(refill ? String(refill.every_seconds / UNITS[unit]) : "30");
  const [resets, setResets] = useState(old?.resets ?? "never");
  const [secret, setSecret] = useState(old?.secret ?? false);
  const { app } = useApp();
  const [open, setOpen] = useState(old?.public ?? false);
  const mayOpen = app.may.manage || !!old?.public; // A member may close it, and take that back before the save.
  const shown = open && who === "everyone" && !secret;

  const numbers = { start: Number(start.trim() || 0), least: Number(least.trim() || 0), most: most.trim() ? Number(most) : FAR };
  const written = [start, least, most].every((text) => !wrongNumber(text, -FAR, FAR, true));
  const out = written && !(numbers.least <= numbers.start && numbers.start <= numbers.most);
  const slowest = Math.floor(31_536_000 / UNITS[unit]);
  const fitsMoves = moves === "no" || (!wrongNumber(by, 1, FAR) && !wrongNumber(every, 1, slowest));
  const locked = !!old?.held;
  const item =
    names.ok && written && !out && fitsMoves
      ? {
          key: names.key,
          title: names.title,
          off: names.off,
          ...looks.settings,
          for: who,
          ...numbers,
          refill: moves === "no" ? null : { amount: moves === "up" ? Number(by) : -Number(by), every_seconds: Number(every) * UNITS[unit] },
          resets,
          secret,
          public: shown,
        }
      : null;

  return (
    <Sheet kind="counters" old={old} item={item} picked={looks.picked} taken={names.taken} needs={names.needs} before={looks.withPictures}>
      {names.fields}
      {!locked && <Pick label="Who it is for" value={who} onChange={setWho} options={[{ value: "player", label: "Each player" }, { value: "everyone", label: "All players together" }]} />}
      <fieldset className="field">
        <legend>Numbers</legend>
        <p className="hint">Whole numbers. A yes or no is a counter from 0 to 1.</p>
        <div className="stack">
          <Num label="Starts at" hint="Empty is 0." optional least={-FAR} most={FAR} value={start} onChange={setStart} />
          <div className="pair">
            <Num label="Lowest" hint="Empty is 0." optional least={-FAR} most={FAR} value={least} onChange={setLeast} />
            <Num label="Highest" hint="Empty is no limit." optional least={-FAR} most={FAR} value={most} onChange={setMost} />
          </div>
          {out && <Wrong>The start has to be from the lowest to the highest.</Wrong>}
        </div>
      </fieldset>
      <Pick
        label="Does it change by itself"
        value={moves}
        onChange={setMoves}
        options={[
          { value: "no", label: "No" },
          { value: "up", label: "It fills up" },
          { value: "down", label: "It wears down" },
        ]}
      />
      {moves !== "no" && (
        <div className="stack">
          <div className="pair">
            <Num label={moves === "up" ? "It gains" : "It loses"} least={1} most={FAR} value={by} onChange={setBy} />
            <Num label="Every" least={1} most={slowest} value={every} onChange={setEvery} />
          </div>
          <Pick label="Unit of time" hideLabel value={unit} onChange={setUnit} options={(Object.keys(UNITS) as Unit[]).map((value) => ({ value, label: value }))} />
        </div>
      )}
      <More has={locked ? "secret, icon, on or off" : "public total, reset, secret, icon"}>
        {who === "everyone" && (
          <fieldset className="field">
            <legend>Who can read the total</legend>
            <Check
              label="Show the total to everyone"
              about={secret ? "A secret counter has no public total. Turn “Secret” off first." : mayOpen ? "Anyone with a public key of this app can read this number, without a player." : `Only an owner or an admin of ${app.workspace.name} can open it.`}
              checked={shown}
              disabled={secret || !mayOpen}
              onChange={setOpen}
            />
            {shown && (
              <div className="stack tight">
                <p className="hint">After you save, every public total of this app is at this address:</p>
                <PublicCall end="counters" />
              </div>
            )}
          </fieldset>
        )}
        {!locked && (
          <Pick
            label="When it starts again"
            hint="At 00:00 UTC, and a week starts on Monday."
            value={resets}
            onChange={setResets}
            options={[
              { value: "never", label: "Never" },
              { value: "day", label: "Each day" },
              { value: "week", label: "Each week" },
              { value: "month", label: "Each month" },
            ]}
          />
        )}
        <fieldset className="field">
          <legend>Secret</legend>
          <Check label="A player's own page does not show it" checked={secret} onChange={setSecret} />
        </fieldset>
        {looks.fields}
        {names.onOff}
      </More>
    </Sheet>
  );
}

/** The number of a counter that all players share, and who can read it. `reload` is there only for somebody who changes the setup here. */
export function Total({ line, reload }: { line: CounterLine; reload?: () => Promise<void> }) {
  const { app, at } = useApp();
  const [asked, setAsked] = useState(false);
  const [to, setTo] = useState("");
  const { least = 0, most = FAR } = line;
  const save = useAct(async () => {
    const { value } = await api<{ value: number }>(`${at}/counters`, { method: "POST", body: { counter: line.key, set: Number(to) } });
    await reload!();
    setAsked(false);
    return value;
  }, (value) => `${line.title} is ${count(value)} now.`);
  return (
    <>
      <p className="row small">
        <span>Your players' total: <b className="mono">{count(line.value!)}</b></span>
        {line.public && <span className="signed quiet"><Sign of="viewer" />everyone can read it</span>}
        {reload && app.may.manage && app.status === "live" && <Button kind="plain" aria-label={`Set the total of ${line.title}`} onClick={() => (setTo(String(line.value)), setAsked(true))}>Set the total</Button>}
      </p>
      {asked && (
        <Ask sign="counter" title={`Set ${line.title}`} calm yes="Set the total" disabled={!!wrongNumber(to, least, most)} busy={save.busy} problem={save.problem} onYes={() => save.act()} onNo={() => (setAsked(false), save.clear())}>
          <p>The old number is gone after this. What players do from then on counts from the new one. It counts as one event.</p>
          <Num label="New total" least={least} most={most} value={to} onChange={setTo} />
        </Ask>
      )}
    </>
  );
}

const namesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export function LeagueForm({ old, data }: { old?: LeagueLine; data: Rewards }) {
  const names = useNames(data.leagues, old);
  const looks = useLooks("league", old, { title: names.title });
  const [on, setOn] = useState(old?.on ?? "");
  const [tiers, setTiers] = useState(old?.tiers.join("\n") ?? "Bronze\nSilver\nGold");
  const [size, setSize] = useState(String(old?.size ?? 30));
  const [up, setUp] = useState(String(old?.up ?? 5));
  const [down, setDown] = useState(String(old?.down ?? 5));
  const [open, setOpen] = useState(old?.public ?? false);

  const list = namesOf(tiers);
  const wrongTiers = !tiers.trim() ? undefined : list.length > 10 ? "Write 10 names at most." : list.some((name) => name.length > 80) ? "A name can have 80 characters." : undefined;
  const fits = names.ok && NAME.test(on) && list.length > 0 && !wrongTiers && !wrongNumber(size, 10, 50) && !wrongNumber(up, 1, 10) && !wrongNumber(down, 0, 10);
  const item = fits ? { key: names.key, title: names.title, off: names.off, ...looks.settings, on, tiers: list, size: Number(size), up: Number(up), down: Number(down), public: open } : null;

  return (
    <Sheet kind="leagues" old={old} item={item} picked={looks.picked} taken={names.taken} needs={names.needs || (!on && "Add the action that counts.") || (!list.length && "Write one tier at least.")} before={looks.withPictures}>
      {names.fields}
      {!old?.held && <Suggest label="Action that counts" hint="The score of a week is how often a player does it, with its amount." className="mono" value={on} onChange={setOn} choices={actionsOf(data).map((value) => ({ value }))} maxLength={32} wrong={wrongName(on)} />}
      <Field label="Tiers" hint="One name on each line, the lowest first. 10 at most." rows={5} value={tiers} onChange={setTiers} wrong={wrongTiers} />
      {/* A public league needs a sentence in the notice, so its switch stays in view. */}
      <More has="group size, who goes up and down, public, icon" open={old?.public || undefined}>
        <Num label="Players in a group, at most" hint="10 to 50." least={10} most={50} value={size} onChange={setSize} />
        <div className="pair">
          <Num label="Go up each week" hint="1 to 10." least={1} most={10} value={up} onChange={setUp} />
          <Num label="Go down" hint="0 to 10." least={0} most={10} value={down} onChange={setDown} />
        </div>
        <fieldset className="field">
          <legend>On your pages</legend>
          <Check
            label="Players see their group"
            about="A page with a player's token shows them their group. They see the made-up handle, look and score of each player, and any public name. Your player ids are left out. When it is off, only your server can read a group."
            checked={open}
            onChange={setOpen}
          />
        </fieldset>
        {open && <Need of="boards" />}
        {looks.fields}
        {names.onOff}
      </More>
    </Sheet>
  );
}
