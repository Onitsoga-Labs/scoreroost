import { type ReactNode, Suspense, lazy, useRef, useState } from "react";
import { type Looks, type Thing, pictureIn } from "../worker/looks";
import { api, useAct } from "./api";
import { useApp } from "./app";
import { Token } from "./badge";
import { useAddress } from "./logo-field";
import { redraw } from "./picture";
import { Button, Field, Wrong } from "./ui";

/* How a thing of an app looks, for its form: the words that players read under its title, its icon and its banner. It knows nothing of what the thing does. */

const IconField = lazy(() => import("./icon-field")); // It has the words of every drawing.

/** A picture that was chosen goes out only with the save. */
export type Chosen = { value: string | null; file?: Blob };

/** A wide picture. `shown` is the address of the one that is there, and `file` one that was chosen and not sent yet. */
export function BannerField({ shown, file, hint, onChange }: { shown: string | null; file?: Blob; hint: string; onChange: (file?: Blob) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const address = useAddress(file) ?? shown;
  const read = useAct(async (chosen: File) => onChange((await redraw(chosen, "banner")).fill), null); // Nothing is sent: the picture shows here.
  return (
    <div className="stack banner-field">
      {address && <img src={address} alt="The banner" width="1200" height="400" />}
      <div className="row">
        <Button icon="image-square" busy={read.busy} onClick={() => input.current!.click()}>{address ? "Choose another picture" : "Choose a picture"}</Button>
        {address && <Button kind="plain" icon="trash" onClick={() => (onChange(), read.clear(), input.current!.parentElement!.querySelector("button")!.focus())}>Take the banner away</Button>}
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && read.act(e.target.files[0]), (e.target.value = ""))} />
      </div>
      {read.problem && <Wrong>{read.problem.message}</Wrong>}
      <p className="quiet small">{hint} It is cut to 1200 by 400 pixels. We take out the place and the camera before it is sent.</p>
    </div>
  );
}

/** Sends a chosen picture, and gives its name for the save. A second try of the same save does not send it again. */
export function useUpload() {
  const { at } = useApp();
  const sent = useRef(new Map<Blob, string>());
  return async (what: "icon" | "banner", { value, file }: Chosen) => {
    if (!file) return value;
    if (!sent.current.has(file)) sent.current.set(file, (await api<Record<string, string>>(`${at}/pictures/${what}`, { method: "POST", body: file }))[what]!);
    return sent.current.get(file)!;
  };
}

/** `preview` draws the thing with an icon, the name of a drawing or an address. Without it, it is the icon beside the title. */
export function useLooks(kind: Thing, old: Partial<Looks> | undefined, { title, hint = "Optional. Players read it under the title.", preview }: { title: string; hint?: string; preview?: (icon: string) => ReactNode }) {
  const named = useUpload();
  const [description, setDescription] = useState(old?.description ?? "");
  const [icon, setIcon] = useState<Chosen>({ value: old?.icon ?? null });
  const [banner, setBanner] = useState<Chosen>({ value: old?.banner ?? null });
  const beside = (icon: string) => (
    <div className="row beside">
      <Token icon={icon} />
      <div>
        <b className="long">{title || "Your title"}</b>
        {description.trim() && <p className="small long">{description}</p>}
      </div>
    </div>
  );
  const fields = (
    <>
      <Field label="Description" hint={hint} rows={2} value={description} onChange={setDescription} maxLength={160} autoComplete="off" />
      <Suspense fallback={<div role="status" className="loading" style={{ height: "32rem" }}><span className="sr">Loading</span></div>}>
        <IconField value={icon.value} file={icon.file} kind={kind} preview={preview ?? beside} onChange={(value, file) => setIcon({ value, file })} />
      </Suspense>
      <details open={!!old?.banner}>
        <summary>Banner</summary>
        <BannerField shown={banner.value && `/picture/${pictureIn(banner.value)}`} file={banner.file} hint="Optional. A wide picture for a menu or the top of a page." onChange={(file) => setBanner({ value: null, file })} />
      </details>
    </>
  );
  /** The pictures go out first, so that the save can name them. */
  const withPictures = async <Item extends object>(item: Item) => ({ ...item, icon: await named("icon", icon), banner: await named("banner", banner) });
  return { fields, picked: !!(icon.file || banner.file), description: description.trim(), settings: { description: description.trim() || null, icon: icon.value, banner: banner.value }, withPictures };
}
