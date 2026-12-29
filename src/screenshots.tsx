import { useRef, useState } from "react";
import type { Profile, ProfilePage, Screenshot } from "../worker/contract";
import { MOST_SCREENSHOTS, SHOTS } from "../worker/listing-words";
import { useApp } from "./app";
import { api, useAct } from "./api";
import { useAddress } from "./logo-field";
import { useRows } from "./motion";
import { redraw } from "./picture";
import "./settings.css";
import { Ask, Button, Field, Fold, Part, Wrong, moved, takeOut } from "./ui";
import { SaveRow } from "./unsaved";

/** One that is saved has an id. One that was chosen has a file, and goes out only with the save. */
type Shot = { key: string; id?: string; file?: Blob; shape: Screenshot["shape"]; alt: string };
const from = ({ screenshots }: Profile): Shot[] => screenshots.map((one) => ({ key: one.id, ...one }));

/** The screenshots of the profile: what each shows, their order, and new ones. `onSaved` gets the profile as it is now. */
export function Screenshots({ profile, live, onSaved }: { profile: Profile; live: boolean; onSaved: () => Promise<void> }) {
  const { at } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const rows = useRows<HTMLUListElement>();
  const [saved, setSaved] = useState(() => from(profile));
  const [shots, setShots] = useState(saved);
  const [said, setSaid] = useState("");
  const [asked, setAsked] = useState<Shot>();
  const room = MOST_SCREENSHOTS - shots.length;
  const plain = (list: Shot[]) => JSON.stringify(list.map(({ key, alt }) => [key, alt.trim()]));
  const changed = plain(shots) !== plain(saved);
  const nameless = shots.some(({ alt }) => !alt.trim());

  const read = useAct(async (files: File[]) => {
    for (const file of files.slice(0, room)) {
      const { fill, shape } = await redraw(file, "screenshot");
      setShots((old) => [...old, { key: crypto.randomUUID(), file: fill, shape: shape as Shot["shape"], alt: "" }]);
    }
    const over = files.length - room;
    if (over > 0) throw { code: "too_many", message: `Only ${room} more ${room === 1 ? "fits" : "fit"}. ${over === 1 ? "The other one was not added." : `The other ${over} were not added.`}` };
  }, null);
  const save = useAct(async () => {
    const list: { id: string; alt: string }[] = [];
    for (const shot of shots) {
      let { id } = shot;
      if (!id) {
        ({ id } = await api<{ id: string }>(`${at}/profile/screenshots/${shot.shape}`, { method: "POST", body: shot.file }));
        // It is there now, so a second try of this save does not send it again.
        setShots((old) => old.map((one) => (one.key === shot.key ? { ...one, id } : one)));
      }
      list.push({ id, alt: shot.alt.trim() });
    }
    const { profile } = await api<ProfilePage>(`${at}/profile/screenshots`, { method: "PUT", body: { screenshots: list } });
    setSaved(from(profile!));
    setShots(from(profile!));
    await onSaved();
    return list.length;
  }, (n) => `The profile has ${n === 1 ? "1 screenshot" : `${n} screenshots`} now.`);
  const take = useAct(async ({ key, id }: Shot) => {
    await api(`${at}/profile/screenshots/${id}`, { method: "DELETE" });
    const without = (old: Shot[]) => old.filter((one) => one.key !== key);
    setSaved(without);
    setShots(without);
    setAsked(undefined);
    await onSaved();
  }, "The screenshot is deleted.");
  const isSaved = ({ key }: Shot) => saved.some((one) => one.key === key);
  const move = (i: number, by: 1 | -1, button: HTMLElement) => {
    setShots(moved(shots, i, by, button));
    setSaid(`Now ${i + by + 1} of ${shots.length}.`);
  };

  return (
    <Part id="screenshots" sign="logo" title="Screenshots" side={<span className="quiet small">{shots.length} of {MOST_SCREENSHOTS}</span>}>
      <p className="quiet small">Say what each one shows, in 160 characters at most, for people who cannot see it.</p>
      {shots.length > 0 && (
        <ul className="shots" ref={rows}>
          {shots.map((shot, i) => (
            <li key={shot.key}>
              <Shown shot={shot} />
              <div className="stack tight">
                <Field label={`What screenshot ${i + 1} shows`} value={shot.alt} onChange={(alt) => setShots(shots.map((one) => (one === shot ? { ...one, alt } : one)))} maxLength={160} autoComplete="off" disabled={!live || save.busy} />
                <div className="row">
                  <Button icon="arrow-up" data-back aria-label={`Move screenshot ${i + 1} earlier`} title="Earlier" disabled={!live || !i || save.busy} onClick={(e) => move(i, -1, e.currentTarget)} />
                  <Button icon="arrow-down" data-on aria-label={`Move screenshot ${i + 1} later`} title="Later" disabled={!live || i === shots.length - 1 || save.busy} onClick={(e) => move(i, 1, e.currentTarget)} />
                  <Button kind={isSaved(shot) ? "danger" : "plain"} icon="trash" aria-label={`Delete screenshot ${i + 1}`} disabled={save.busy} onClick={(e) => (isSaved(shot) ? setAsked(shot) : takeOut(e.currentTarget, () => setShots(shots.filter((one) => one !== shot))))}>
                    Delete
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="sr" role="status">{said}</p>
      <div className="row">
        {room > 0 && <Button icon="image-square" data-add busy={read.busy} disabled={!live || save.busy} onClick={() => input.current!.click()}>Choose screenshots</Button>}
        {/* Emptied after each choice, so that the same file can be chosen again. */}
        <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => (e.target.files?.length && read.act([...e.target.files]), (e.target.value = ""))} />
      </div>
      {(changed || save.busy) && <form onSubmit={(e) => (e.preventDefault(), live && !nameless && !read.busy && save.act())}><SaveRow dirty={changed} {...save.button} disabled={!live || nameless || read.busy} onUndo={() => (setShots(saved), save.clear(), read.clear())}>Save the screenshots</SaveRow></form>}
      {changed && nameless && <p className="quiet small">Say what each one shows, then save.</p>}
      {(read.problem ?? save.problem) && <Wrong>{(read.problem ?? save.problem)!.message}</Wrong>}
      <Fold title="Size and privacy"><p className="quiet small">Each one is made to fit {SHOTS.wide.width} by {SHOTS.wide.height} pixels when it is wide, or {SHOTS.tall.width} by {SHOTS.tall.height} when it is tall. We take out the place and the camera before it is sent.</p></Fold>
      {asked && (
        <Ask sign="delete" title="Delete this screenshot?" yes="Delete it" busy={take.busy} problem={take.problem} onYes={() => take.act(asked)} onNo={() => (setAsked(undefined), take.clear())}>
          <p>The file is deleted now, and you cannot get it back. A public page loses it at once.</p>
        </Ask>
      )}
    </Part>
  );
}

/** From the browser before the save, and after it from a route that only this studio can read. */
function Shown({ shot: { id, file, shape, alt } }: { shot: Shot }) {
  const { at } = useApp();
  const address = useAddress(file) ?? (id && !file ? `${at}/profile/screenshots/${id}` : undefined);
  return <span className="shot" data-shape={shape}>{address && <img src={address} alt={alt} {...SHOTS[shape]} />}</span>;
}
