import { type ReactNode, useId, useRef, useState } from "react";
import { ICON_WORDS } from "../worker/icons";
import { DEFAULT_ICONS, type Thing, iconPath, pictureIn } from "../worker/looks";
import { useAct } from "./api";
import { useArt } from "./badge";
import { useAddress } from "./logo-field";
import { type Cuts, redraw } from "./picture";
import "./settings.css";
import { Button, Field, Icon, Pick, Wrong } from "./ui";

/* The icon of a thing of an app: one of our drawings, or a picture. This file is loaded with the form, because it has the words of every drawing. */

const NAMES = Object.entries(ICON_WORDS);
const said = (name: string) => name.replaceAll("-", " ");

/** `value` is what a setup holds. A chosen picture is in `file`, and goes out only when the form is saved. */
export default function IconField({ value, file, kind, preview, onChange }: { value: string | null; file?: Blob; kind: Thing; preview: (icon: string) => ReactNode; onChange: (value: string | null, file?: Blob) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState("");
  const [cuts, setCuts] = useState<Cuts>();
  const [whole, setWhole] = useState(false);
  const group = useId();
  const drawings = useArt();
  const address = useAddress(file);
  const read = useAct(async (chosen: File) => {
    const made = await redraw(chosen, "icon");
    setCuts(made);
    setWhole(false);
    onChange(value, made.fill);
  }, null); // Nothing is sent: the picture shows here.
  const icon = address ?? iconPath(value, kind);
  const own = !!file || pictureIn(value) !== null;
  const words = find.trim().toLowerCase().split(/\s+/);
  const found = NAMES.filter(([name, more]) => words.every((word) => `${said(name)} ${more}`.includes(word)));
  return (
    <fieldset className="field">
      <legend>Icon</legend>
      <div className="icon-field">
        {preview(icon)}
        <Field label="Find a drawing" value={find} onChange={setFind} type="search" autoComplete="off" onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
        <fieldset className="field drawings">
          <legend className="sr">Our drawings</legend>
          <div>
            {found.map(([name]) => (
              <label key={name} title={said(name)}>
                <input type="radio" name={group} checked={!own && name === (value ?? DEFAULT_ICONS[kind])} onChange={() => (setCuts(undefined), read.clear(), onChange(name))} />
                <svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: drawings?.ICON_ART[name] ?? "" }} />
                <span className="sr">{said(name)}</span>
                <Icon name="check" />
              </label>
            ))}
          </div>
        </fieldset>
        <p className="small quiet" role="status">{!found.length ? "No drawing fits this word. Try another one, or choose a picture." : own ? "Your own picture is chosen." : `Chosen: ${said(value ?? DEFAULT_ICONS[kind])}.`}</p>
        <div className="row">
          <Button icon="image-square" busy={read.busy} onClick={() => input.current!.click()}>Choose a picture</Button>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && read.act(e.target.files[0]), (e.target.value = ""))} />
        </div>
        {file && cuts?.whole && <Pick label="How it fits" value={whole ? "whole" : "fill"} onChange={(way) => (setWhole(way === "whole"), onChange(value, way === "whole" ? cuts.whole : cuts.fill))} options={[{ value: "fill", label: "Fill the circle" }, { value: "whole", label: "Show all of it" }]} />}
        {read.problem && <Wrong>{read.problem.message}</Wrong>}
        <p className="quiet small">A picture is cut to a circle. We take out the place and the camera before it is sent.</p>
      </div>
    </fieldset>
  );
}
