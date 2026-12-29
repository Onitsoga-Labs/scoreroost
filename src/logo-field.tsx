import { useId, useLayoutEffect, useRef, useState } from "react";
import { api, useAct } from "./api";
import { land } from "./motion";
import { type Cuts, redraw } from "./picture";
import "./settings.css";
import { type Faced, OWN_NAMES } from "./studios";
import { tell, tellProblem } from "./tell";
import { Ask, Button, Icon, Logo, Pick, Wrong } from "./ui";
import { useUnsaved } from "./unsaved";

/** The address of a file that is only in this browser. It is given back when another one takes its place, and with the page. */
export function useAddress(file?: Blob) {
  const [address, setAddress] = useState<string>();
  useLayoutEffect(() => {
    if (!file) return;
    const made = URL.createObjectURL(file);
    setAddress(made);
    return () => (URL.revokeObjectURL(made), setAddress(undefined));
  }, [file]);
  return address;
}

const ownOf = (logo: string | null) => (logo?.startsWith("own:") ? Number(logo.slice(4)) : undefined);

/**
 * The logo of a studio or an app. The person sees what they chose in its place, and nothing goes out before "Save the logo".
 * `at`: its address in the API. `open`: whether it takes a new one now. Without that it can only be taken away.
 */
export function LogoField({ of, what, at, open, onSaved }: { of: Faced; what: "studio" | "app"; at: string; open: boolean; onSaved: () => Promise<unknown> }) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ own: number } | Cuts>();
  const [whole, setWhole] = useState(false);
  const [ours, setOurs] = useState(false);
  const [over, setOver] = useState(false);
  const [asked, setAsked] = useState(false);
  const list = useId();
  useUnsaved(!!draft);
  const cuts = draft && "fill" in draft ? draft : undefined;
  const file = cuts && ((whole && cuts.whole) || cuts.fill);
  const own = draft && "own" in draft ? draft.own : undefined;
  const picture = useAddress(file);
  const shown = own === undefined ? of : { ...of, logo: `own:${own}` };

  const put = (logo: string | null) => api(at, logo === null ? { method: "DELETE" } : { method: "POST", body: { own: ownOf(logo) } });
  /** The page shows the new one, and the keyboard goes on at the first button: the pressed one is gone. */
  const saved = async (says: string) => {
    const old = of.logo;
    await onSaved();
    setDraft(undefined);
    setOurs(false);
    setAsked(false);
    const logo = box.current?.querySelector(".logo"); // The whole field goes with the logo of a studio that closes.
    if (logo) land(logo);
    (box.current?.querySelector<HTMLElement>("button") ?? document.getElementById("work"))?.focus();
    // We do not have an old picture any more, so only the others come back.
    const back = () => put(old).then(onSaved).then(() => tell("The logo is as it was."), tellProblem);
    tell(says, old?.startsWith("/picture/") || !open ? undefined : { label: "Undo", run: () => void back() });
  };
  const read = useAct(async (chosen: File) => {
    save.clear();
    setDraft(await redraw(chosen));
    setWhole(false);
    setOurs(false);
  }, null);
  const save = useAct(async () => {
    await api(at, { method: "POST", body: file ?? { own } });
    await saved(`The ${what} has a new logo.`);
  }, null);
  const take = useAct(async () => {
    await put(null);
    await saved("The logo is taken away.");
  }, null);
  const choose = (chosen?: File) => void (chosen && !save.busy && read.act(chosen));
  const pick = (n: number) => (read.clear(), save.clear(), setDraft(ownOf(of.logo) === n ? undefined : { own: n }));
  const holds = (e: React.DragEvent) => open && e.dataTransfer.types.includes("Files");
  const problem = read.problem ?? save.problem ?? (asked ? undefined : take.problem);
  return (
    <div
      ref={box}
      className="logo-field"
      data-over={over || undefined}
      onDragOver={(e) => holds(e) && (e.preventDefault(), setOver(true))}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setOver(false)}
      onDrop={(e) => holds(e) && (e.preventDefault(), setOver(false), choose(e.dataTransfer.files[0]))}
    >
      <div className="faces">
        <Logo of={shown} size={96} picture={picture} />
        {draft && <Logo of={shown} picture={picture} />}
      </div>
      <div className="stack">
        <div className="row">
          {open && (
            <>
              <Button kind={draft ? undefined : "main"} busy={read.busy} onClick={() => input.current!.click()}>Choose a picture</Button>
              <Button aria-expanded={ours} aria-controls={list} onClick={() => setOurs(!ours)}>Use one of ours</Button>
            </>
          )}
          {of.logo && !draft && <Button kind="danger" busy={take.busy} onClick={() => (of.logo!.startsWith("/picture/") ? setAsked(true) : take.act())}>Take it away</Button>}
          {/* Emptied after each choice, so that the same file can be chosen again. */}
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ""))} />
        </div>
        {open && <p className="small" role="status">{over ? "Let go, and see how it looks." : draft ? "This is how it looks, large and small. Save it to use it." : "A square picture works best. You can also drop one here."}</p>}
        <fieldset className="field drawings" id={list} hidden={!ours} disabled={save.busy}>
          <legend>Our drawings</legend>
          <div>
            {ours && OWN_NAMES.map((name, n) => (
              <label key={name} title={name}>
                <input type="radio" name={list} checked={!cuts && n === (own ?? ownOf(of.logo))} onChange={() => pick(n)} />
                <Logo of={{ ...of, logo: `own:${n}` }} size={40} />
                <span className="sr">{name}</span>
                <Icon name="check" />
              </label>
            ))}
          </div>
        </fieldset>
        {cuts?.whole && <Pick label="How it fits" value={whole ? "whole" : "fill"} onChange={(way) => setWhole(way === "whole")} options={[{ value: "fill", label: "Fill the square" }, { value: "whole", label: "Show all of it" }]} />}
        {problem && <Wrong>{problem.message}</Wrong>}
        {draft && (
          <div className="row">
            <Button kind="main" {...save.button} disabled={read.busy} onClick={save.act}>Save the logo</Button>
            <Button kind="plain" disabled={save.busy} onClick={() => (setDraft(undefined), setOurs(false), save.clear(), read.clear(), box.current!.querySelector<HTMLElement>("button")!.focus())}>Cancel</Button>
          </div>
        )}
        {open && <p className="quiet small">Everyone who opens this {what} sees it. We take out the place and the camera before it is sent.</p>}
      </div>
      {asked && (
        <Ask sign="delete" title="Take the logo away?" yes="Take it away" busy={take.busy} problem={take.problem} onYes={take.act} onNo={() => (setAsked(false), take.clear())}>
          <p>We delete the picture and keep no copy. The {what} shows its first letter then.</p>
        </Ask>
      )}
    </div>
  );
}
