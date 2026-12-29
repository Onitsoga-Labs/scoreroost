import { type ReactNode, useEffect, useRef, useState } from "react";
import { KINDS, type Kind, WORDS, WORDS_NOW } from "../../site/list-words";
import { LIST, WEBSITE } from "../../worker/website";
import { SAID, type Said, WORKING, checkInFrame, joinList, wrongIn } from "../join-list";
import { useUnsaved } from "../unsaved";
import { Button, Check, Field, Icon, Wrong, focusIt } from "../ui";

/* The mailing list of ScoreRoost, for the owner of a copy: a step of the first setup, and a part of the page License. Only while LIST.open. The copy stores nothing about it. */

/** `noreferrer` keeps the address of this copy out of the visit. */
const OnWebsite = () => <a href={`${WEBSITE}${LIST.at}`} target="_blank" rel="noreferrer">Open the form on our website</a>;

/** `skip` is the way past it in the first setup. It works at any time. `onward` takes its place once the form is sent. */
export function JoinList({ skip, onward }: { skip?: ReactNode; onward?: ReactNode }) {
  const [email, setEmail] = useState("");
  const [game, setGame] = useState("");
  const [link, setLink] = useState("");
  const [kinds, setKinds] = useState<Kind[]>([]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>();
  const [tried, setTried] = useState(false); // From the first press on, a wrong field says so until it is right.
  const form = useRef<HTMLFormElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const going = useRef<AbortController>(undefined);
  useEffect(() => () => going.current?.abort(), []); // Whoever leaves the page or skips the step takes the press back.
  useUnsaved(said !== "sent" && !!(email || game || link || kinds.length));
  const asked = { email, game, link, kinds };
  const wrong = wrongIn(asked);
  const on = (field: "email" | "link") => (tried && wrong === field ? SAID[field] : undefined);
  const send = async () => {
    if (busy) return;
    setTried(true);
    setSaid(wrong === "none" ? wrong : undefined);
    if (wrong) return form.current?.querySelector<HTMLElement>(`input[name=${wrong}]`)?.focus();
    setBusy(true);
    going.current = new AbortController();
    setSaid(await joinList(WEBSITE, asked, checkInFrame(box.current!), going.current.signal));
    setBusy(false);
  };
  const typed = (set: (text: string) => void) => (text: string) => (set(text), setSaid(undefined));
  const row = (children: ReactNode) => <div className="row">{children}</div>;

  if (said === "sent")
    return (
      <>
        <div className="note" role="status" tabIndex={-1} ref={focusIt}>
          <Icon name="envelope-simple" />
          <p>{SAID.sent}</p>
        </div>
        {onward && row(onward)}
      </>
    );
  return (
    <>
      <p className="quiet">Want to hear about security fixes and new versions? Leave your email address and choose what we may write to you about.</p>
      <form className="stack" ref={form} onSubmit={(e) => (e.preventDefault(), void send())} noValidate>
        <Field label="Your email address" name="email" type="email" value={email} wrong={on("email")} onChange={typed(setEmail)} maxLength={LIST.longest.email} autoComplete="email" spellCheck={false} readOnly={busy} />
        <Field label="Your studio or game (optional)" value={game} onChange={typed(setGame)} maxLength={LIST.longest.game} autoComplete="off" readOnly={busy} />
        <Field label="A public link to it (optional)" name="link" inputMode="url" placeholder="https://" value={link} wrong={on("link")} onChange={typed(setLink)} maxLength={LIST.longest.link} autoComplete="off" spellCheck={false} readOnly={busy} />
        <fieldset className="field">
          <legend className="sr">What we may write to you about</legend>
          {KINDS.map((kind) => (
            <Check key={kind} label={WORDS[WORDS_NOW]![kind]} checked={kinds.includes(kind)} disabled={busy} onChange={(on) => (setKinds((all) => (on ? [...all, kind] : all.filter((one) => one !== kind))), setSaid(undefined))} />
          ))}
        </fieldset>
        <p>{WORDS[WORDS_NOW]!.only}</p>
        <p className="quiet small">
          Nothing is sent until you press the button. Then your browser opens a small page of our website, {new URL(WEBSITE).host}, where Cloudflare checks that you're not a bot. For that, Cloudflare gets your IP address and signals of your browser and device. After that your browser sends us what you typed and ticked, and says that it came from a copy. As with any website, it also shows us your IP address and the address of this copy. We don't store those two. Nothing else in your copy is sent.
        </p>
        {row(
          <>
            <Button type="submit" kind="main" busy={busy} failed={!!said && said !== "none"}>Put me on the list</Button>
            {skip}
          </>,
        )}
        <div className="robots" ref={box} />
        <div role="status">{busy && <p className="quiet small">{WORKING}</p>}</div>
        {said && <Wrong>{SAID[said]}{(said === "closed" || said === "failed") && <> <OnWebsite /></>}</Wrong>}
        <p className="small"><a href={`${WEBSITE}/privacy#list`} target="_blank" rel="noreferrer">Privacy notice</a></p>
      </form>
    </>
  );
}
