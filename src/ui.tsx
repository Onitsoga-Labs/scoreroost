import { type ButtonHTMLAttributes, Component, type InputHTMLAttributes, type ReactNode, createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, Route, useLocation } from "react-router";
import { drawn } from "../worker/drawn";
import { DAY } from "../worker/app-object/day";
import { type Problem, SIGNED_OUT, tellBroken } from "./api";
import { closeTo, go, keyToList, openFrom, roll, useMark } from "./motion";
import { SIGN, type Thing } from "./signs";
import { type Faced, faceOf } from "./studios";
import { Mark } from "./mark";
import { type Told, endTold, leavePage, tell, useTold } from "./tell";
import type { View } from "./views";

/* Phosphor icons (MIT, src/icons/LICENSE), built into the page. */
const ICONS = drawn(import.meta.glob<string>("./icons/*.svg", { query: "?raw", import: "default", eager: true }));
const SHADES = drawn(import.meta.glob<string>("./shades/*.svg", { query: "?raw", import: "default", eager: true }));
const LOGOS = drawn(import.meta.glob<string>("./logos/*.svg", { query: "?raw", import: "default", eager: true }));
/** The desk brings the icons that only it uses, so that they are not in the bundle of the app. */
export const moreIcons = (icons: Record<string, string>) => Object.assign(ICONS, drawn(icons));
export const Icon = ({ name }: { name: string }) => <svg className="icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] ?? "" }} />;
/** The sign of a thing or an action, beside its word. */
export const Sign = ({ of }: { of: Thing }) => <Icon name={SIGN[of]} />;
/** A word with its sign, which never part: a role, or a kind in a table. */
export const Signed = ({ of, children }: { of: Thing; children: ReactNode }) => <span className="signed"><Sign of={of} />{children}</span>;
/** The same sign, large and with a shade (src/shades). Only for a part that is empty. */
const Drawing = ({ of }: { of: Thing }) => <svg className="drawing" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: `${SHADES[SIGN[of]] ?? ""}${ICONS[SIGN[of]]}` }} />;

/** The face of a studio or an app: its picture, one of our drawings, or its first letter. The name stands beside it, so a screen reader hears nothing. `picture`: one that is not saved yet, in place of its own. */
export function Logo({ of, size = 24, picture }: { of: Faced; size?: 24 | 40 | 96; picture?: string }) {
  const [failed, setFailed] = useState<string>(); // Another picture gets its own try.
  const face = picture && picture !== failed ? { picture } : faceOf(of.logo === failed ? { ...of, logo: null } : of);
  return (
    <i className="logo" aria-hidden="true" style={{ "--size": `${size}px`, ...("ground" in face && { "--ground": `var(--${face.ground})` }) } as React.CSSProperties}>
      {"picture" in face ? (
        <img src={face.picture} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(face.picture)} />
      ) : "drawing" in face ? (
        <svg viewBox="0 0 256 256" fill="currentColor" dangerouslySetInnerHTML={{ __html: LOGOS[face.drawing] ?? "" }} />
      ) : (
        face.letter
      )}
    </i>
  );
}

/** A check that draws itself when what is around it is done. */
export const Drawn = () => <svg className="icon drawn" viewBox="0 0 256 256" aria-hidden="true"><path d="M40 144l56 56L224 72" pathLength="1" /></svg>;

/** The home page is no page of the app, so the browser loads it. */
export const Brand = ({ to = "/" }: { to?: string }) => (
  <Link className="brand" to={to} reloadDocument={to === "/"}>
    <Mark />
    ScoreRoost
  </Link>
);

/** For an address that does not exist, and for one that this person may not know about. */
export const Lost = () => (
  <div className="door">
    <header>
      <Brand />
    </header>
    <main>
      <h1>No page here</h1>
      <p className="quiet">The address may be old or mistyped.</p>
      <div>
        <a className="button" href="/app">Go to your apps</a>
      </div>
    </main>
  </div>
);

/** The same beside the rail, where the name and the ways out stand already. */
export const NoPage = () => (
  <Page title="No page here" logo={null} about="The address may be old or mistyped.">
    <div><Go to="/app">Go to your apps</Go></div>
  </Page>
);

/** What a person sees when a page of ours breaks, or when a file of it is gone after a new version. Without it the page would be empty. `at`: beside the rail, the address of the page. The rail then stays, and another page starts anew. */
export class Broken extends Component<{ at?: string; children: ReactNode }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  componentDidCatch(error: unknown) {
    tellBroken(error);
  }
  componentDidUpdate({ at }: { at?: string }) {
    if (this.state.broken && at !== this.props.at) this.setState({ broken: false });
  }
  render() {
    if (!this.state.broken) return this.props.children;
    const says = "What you saved is safe. There may also be a new version, and trying again gets it.";
    const again = <Button kind="main" onClick={() => location.reload()}>Try again</Button>;
    if (this.props.at !== undefined)
      return (
        <div role="alert">
          <Page title="This page stopped working" logo={null} about={says}>
            <div>{again}</div>
          </Page>
        </div>
      );
    return (
      <div className="door">
        <header>
          <Brand />
        </header>
        <main role="alert">
          <h1>This page stopped working</h1>
          <p className="quiet">{says}</p>
          <div className="row">
            {again}
            <a className="button" href="/app">Go to your apps</a>
          </div>
        </main>
      </div>
    );
  }
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "main" | "danger" | "danger sure" | "plain"; icon?: string; busy?: boolean; failed?: boolean };
/**
 * While it is busy it keeps its place, its width and its focus, and a second press does nothing. A short wait shows no sign.
 * With `failed`, which is whether the last try went wrong, it also shows how that try ended: a check, or a shove and "Try again".
 */
export function Button({ kind, icon, busy, failed, children, onClick, className = "", ...rest }: ButtonProps) {
  const [done, setDone] = useState(false);
  const was = useRef(busy);
  useEffect(() => {
    const ended = was.current && !busy;
    was.current = busy;
    if (!ended || failed !== false) return setDone(false);
    setDone(true);
    const timer = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(timer);
  }, [busy, failed]);
  return (
    <button type="button" className={`button ${kind ?? ""} ${children ? "" : "square"} ${className}`} aria-busy={busy || undefined} data-is={busy ? "busy" : failed ? "failed" : done ? "done" : undefined} onClick={busy ? (e) => e.preventDefault() : onClick} {...rest}>
      <span className="face">
        {icon && <Icon name={icon} />}
        {children}
      </span>
      {/* They lie on each other, so the widest sets the width and nothing beside the button moves. */}
      {busy !== undefined && <span className="face" data-face="busy" aria-hidden="true"><i className="runs" /></span>}
      {failed !== undefined && (
        <>
          <span className="face" data-face="done"><Drawn /></span>
          <span className="face" data-face="failed">{children ? "Try again" : <Icon name="arrows-clockwise" />}</span>
        </>
      )}
    </button>
  );
}
export const Go = ({ to, kind, icon, children }: { to: string; kind?: "main" | "plain"; icon?: string; children: ReactNode }) => (
  <Link to={to} className={`button ${kind ?? ""}`}>
    <span className="face">
      {icon && <Icon name={icon} />}
      {children}
    </span>
  </Link>
);

/** What stands under the head of every page inside it: the strip of a studio. */
export const UnderHead = createContext<ReactNode>(null);
/** The icon of the page that is open, as the rail and the search have it (src/shell.tsx). */
export const Here = createContext<string | undefined>(undefined);
/** `logo` stands in place of the page's own icon, and null leaves it out. */
export function Page({ title, logo, about, action, children }: { title: string; logo?: ReactNode; about?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const under = useContext(UnderHead);
  const here = useContext(Here);
  const [view, setView] = useState("");
  useEffect(() => void (document.title = `${view && `${view}, `}${title} | ScoreRoost`), [title, view]);
  return (
    <div className="page">
      <header className="title">
        <h1>{logo === undefined ? here && <Icon name={here} /> : logo}{title}</h1>
        {action}
        {about && <p>{about}</p>}
      </header>
      {under}
      <NameView value={setView}>{children}</NameView>
    </div>
  );
}
/** A view tells its page how it is called, for the title of the browser's tab. */
const NameView = createContext<(name: string) => void>(() => {});

/** The links to the views of one page, with the mark that slides to the open one. `of`: how many things wait or are in each. `side`: beside the content where there is room, for a page with many. */
export function ViewLinks({ label, views, now, to, side, of = {} }: { label: string; views: View[]; now: string; to: (at: string) => string | { search: string; hash: string }; side?: boolean; of?: Record<string, number | undefined> }) {
  const mark = useMark<HTMLSpanElement>((row) => row.querySelector<HTMLElement>("[aria-current]"));
  const row = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const [box, link] = [row.current, row.current?.querySelector<HTMLElement>("[aria-current]")];
    if (box && link) box.scrollTo({ left: link.offsetLeft - (box.clientWidth - link.offsetWidth) / 2 }); // On a phone the row is wider than the screen.
  }, [now]);
  return (
    <nav className={`views ${side ? "side" : ""}`} aria-label={label} ref={row}>
      {views.map(({ at, label, sign }) => (
        <Link key={at} to={to(at)} state={{ view: true }} aria-current={at === now ? "page" : undefined}>
          <Sign of={sign} />
          {label}
          {of[at] !== undefined && <span className="much">{count(of[at])}</span>}
        </Link>
      ))}
      <span className="views-at" ref={mark} aria-hidden="true" />
    </nav>
  );
}
/** The routes of such a page: one for each view. The page stays as it is from one to the other. */
export const viewRoutes = (path: string, views: View[], page: ReactNode) => views.map(({ at }) => <Route key={at} path={at ? `${path}/${at}` : path} element={page} />);
/** A page of several views, each at an address of its own (views.ts). `show` has what stands in each one, and a view without an entry is not there for this person. */
export function Views({ label, base, views, show, side, of }: { label: string; base: string; views: View[]; show: Record<string, (() => ReactNode) | false | undefined>; side?: boolean; of?: Record<string, number | undefined> }) {
  const now = useLocation().pathname.slice(base.length + 1).replace(/\/$/, "");
  const there = views.filter(({ at }) => show[at]);
  const place = there.findIndex(({ at }) => at === now);
  const open = there[place];
  const name = useContext(NameView);
  useEffect(() => name((now && open?.label) || ""), [now, open?.label]); // The first view is the page itself.
  const last = useRef(place);
  const way = place < last.current ? -1 : 1; // From the side on which its link stands.
  useEffect(() => void (last.current = place), [place]);
  return (
    <div className={`viewed ${side ? "side" : ""}`}>
      {there.length > 1 && <ViewLinks label={label} views={there} now={now} to={(at) => (at ? `${base}/${at}` : base)} side={side} of={of} />}
      <div className="view" key={now} style={{ "--way": way } as React.CSSProperties}>
        {open ? (show[now] as () => ReactNode)() : <Empty title="No page here"><p className="quiet">The address may be old, or this part is not open to you.</p></Empty>}
      </div>
    </div>
  );
}
/** What only some people need, such as how something works: one line that opens. `side`: what must show while it is closed. */
export const Fold = ({ title, icon, side, open, children }: { title: ReactNode; icon?: string; side?: ReactNode; open?: boolean; children: ReactNode }) => {
  const was = useRef(open);
  was.current ||= open; // A mistake in it opens it, and once that is put right it stays open under the person's hands.
  return (
    <details className="fold" open={was.current}>
      <summary>{icon && <Icon name={icon} />}<span>{title}</span>{side}<Icon name="caret-down" /></summary>
      <div>{children}</div>
    </details>
  );
};
/**
 * The petrol field of a page: what is live there, or what can be played. All else on a page stands on brown and is still.
 * One on a page at most: it goes along from page to page, and changes its size there. Controls and text inside take colors that fit (style.css).
 */
export const Stage = ({ title, sign, side, className = "", children }: { title: ReactNode; sign?: Thing; side?: ReactNode; className?: string; children: ReactNode }) => (
  <section className={`stage ${className}`}>
    <header>
      <h2>{sign && <Sign of={sign} />}{title}</h2>
      {side}
    </header>
    {children}
  </section>
);
/** Puts the keyboard and the screen reader at something new. Used as a `ref`, so it runs once, when the thing arrives. */
export const focusIt = (it: HTMLElement | null) => {
  it?.focus({ preventScroll: true }); // Left alone, a browser puts the middle of a tall thing in view.
  it?.scrollIntoView({ block: "nearest" }); // The start of a tall one.
};
/** The same for a heading that was there before. */
export const goTo = (heading: HTMLElement) => ((heading.tabIndex = -1), focusIt(heading));
/** Brings something to the top, and keeps it there while what is above still loads and pushes it down: until the person does something, or for 4 seconds. */
export function keepAtTop(it: HTMLElement) {
  it.scrollIntoView();
  const over = new AbortController();
  const stays = new ResizeObserver(() => it.scrollIntoView());
  const end = () => (stays.disconnect(), over.abort());
  stays.observe(document.body);
  for (const on of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(on, end, { signal: over.signal, passive: true });
  setTimeout(end, 4000);
}
/** Brings a part of this page into view, and the keyboard to its heading. Says whether the part is there. */
function goToPart(id: string) {
  const part = document.getElementById(id);
  const heading = part?.querySelector<HTMLElement>("h2, h3");
  if (!part || !heading) return false;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  keepAtTop(part);
  return true;
}
/** An address with a # leads to that part of a page. Call it with the ids that it may name, in the component that draws again when the part arrives. */
export function useWayTo(...ids: string[]) {
  const { hash, key } = useLocation();
  const went = useRef("");
  // After each drawing, because the part may come with the data. Once it is there, the same link moves nobody again.
  useEffect(() => {
    if (went.current === key + hash) return;
    if (ids.includes(hash.slice(1)) && goToPart(hash.slice(1))) went.current = key + hash;
  });
}
/**
 * For a list in which an answer takes its line away, with the button that had the keyboard. The keyboard goes on at the line that is now in its place,
 * or at the last one, and to the heading of the part `id` when none is left. Give `list` to the list, and call `from` with the index of the line at each answer.
 */
export function useNextLine(id: string, busy: boolean) {
  const list = useRef<HTMLUListElement>(null);
  const place = useRef<number>(undefined);
  useEffect(() => {
    if (busy || place.current === undefined) return;
    const at = place.current;
    place.current = undefined;
    // After the dialog of the question, which gives the focus to #work when its opener is gone. Whoever went on by themself stays there.
    const timer = setTimeout(() => {
      const work = document.getElementById("work");
      if (document.activeElement !== document.body && document.activeElement !== work) return;
      const lines = list.current?.children;
      const button = lines && (lines[at] ?? lines[lines.length - 1])?.querySelector("button");
      if (button) button.focus();
      else if (!goToPart(id)) work?.focus();
    });
    return () => clearTimeout(timer);
  }, [busy]);
  return { list, from: (at: number) => void (place.current = at) };
}
/** Something to copy now, because it does not show again. A key then goes to its line in the list, and the keyboard to a field that took it, to the next step or to the part around. */
export const Fresh = ({ title, sign, onDone, children }: { title: string; sign?: Thing; onDone: () => void; children: ReactNode }) => (
  <section className="fresh stack" ref={focusIt} tabIndex={-1} aria-label={title}>
    <h2>{sign && <Sign of={sign} />}{title}</h2>
    {children}
    <div>
      <Button
        onClick={(e) => {
          const box = e.currentTarget.closest("section")!;
          const around = box.parentElement!.closest("ol, section");
          keyToList(box, onDone);
          if (document.activeElement !== document.body) return;
          const next = around?.isConnected && (around.querySelector<HTMLElement>('[aria-current="step"] > :is(h3, h4)') ?? around.querySelector<HTMLElement>("h2, h3"));
          if (next) goTo(next);
          else document.getElementById("work")?.focus();
        }}
      >
        I have it
      </Button>
    </div>
  </section>
);
/** `alone`: the only part of a view. The link to the view says its title already, so only a screen reader gets it again. */
export const Part = ({ title, sign, side, id, alone, children }: { title: string; sign?: Thing; side?: ReactNode; id?: string; alone?: boolean; children: ReactNode }) => (
  <section className="part" id={id}>
    <header className={alone && !side ? "sr" : undefined}>
      <h2 className={alone ? "sr" : undefined}>{sign && <Sign of={sign} />}{title}</h2>
      {side}
    </header>
    {children}
  </section>
);

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { label: string; hideLabel?: boolean; hint?: ReactNode; wrong?: string; value: string; onChange: (value: string) => void; rows?: number };
/**
 * One line of text. With `rows` it is a field for several lines. A mistake shows when the person stops typing, or presses Enter.
 * Once it is right again the line says so and stays, so that the button below does not move away. It goes when the form is sent.
 */
export function Field({ label, hideLabel, hint, wrong, value, onChange, rows, className = "", onKeyDown, ...rest }: FieldProps) {
  const id = useId();
  const [said, setSaid] = useState<{ text?: string; right?: boolean }>({ text: wrong });
  const before = useRef(value);
  useEffect(() => {
    const typed = before.current !== value;
    before.current = value;
    if (wrong) {
      const timer = setTimeout(() => setSaid({ text: wrong }), typed ? 500 : 0);
      return () => clearTimeout(timer);
    }
    setSaid((old) => (old.text && typed && value ? { ...old, right: true } : old.right && !typed ? old : {}));
  }, [wrong, value]);
  const bad = !!said.text && !said.right;
  const about = `${hint ? `${id}h ` : ""}${said.text ? `${id}w` : ""}`.trim() || undefined;
  const both = { id, className: `input ${className}`, value, onChange: (e: { target: { value: string } }) => onChange(e.target.value), "aria-invalid": bad ? true : undefined, "aria-describedby": about } as const;
  const keys = (e: React.KeyboardEvent<HTMLInputElement>) => (e.key === "Enter" && wrong && setSaid({ text: wrong }), onKeyDown?.(e));
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? "sr" : undefined}>{label}</label>
      {hint && <p className="hint" id={`${id}h`}>{hint}</p>}
      {rows ? <textarea rows={rows} spellCheck={false} disabled={rest.disabled} {...both} /> : <input {...rest} {...both} onKeyDown={keys} />}
      <div className="line" id={`${id}w`} data-is={bad ? "wrong" : said.text ? "right" : undefined} aria-live="polite">
        <div>
          {said.text && (
            <p>
              {bad ? <Icon name="warning-circle" /> : <Drawn />}
              <span>{bad ? said.text : "That works."}{bad && wayIn(said.text)}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
/** After the words for an ended sign-in: the way to sign in again, in a new tab, so that what is typed here stays. */
const wayIn = (said: ReactNode) => said === SIGNED_OUT && <> <a href="/signin" target="_blank">Sign in</a></>;
export const Wrong = ({ id, children }: { id?: string; children: ReactNode }) => (
  <p className="wrong" id={id} role="alert">
    <Icon name="warning-circle" />
    <span>{children}{wayIn(children)}</span>
  </p>
);

export type Choice = { value: string; about?: string };
const inView = (item: HTMLElement | null) => item?.scrollIntoView({ block: "nearest" });
/** The letters that the person typed, marked in a choice. */
const lit = (text: string, typed: string) => {
  const at = typed ? text.toLowerCase().indexOf(typed) : -1;
  return at < 0 ? text : <>{text.slice(0, at)}<mark>{text.slice(at, at + typed.length)}</mark>{text.slice(at + typed.length)}</>;
};
/** Whether a list opens over its field, because there is no room under it. */
function useRoom(shown: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    if (!shown) return;
    const { top, bottom } = box.current!.querySelector(".input")!.getBoundingClientRect();
    setUp(innerHeight - bottom < 250 && top > innerHeight - bottom);
  }, [shown]);
  return [box, up] as const;
}
/** A field with our own list of what fits under it, or over it when there is no room. The person may also write something else. */
export function Suggest({ choices, ...field }: FieldProps & { choices: Choice[] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const typed = field.value.trim().toLowerCase();
  // With a whole choice written, all of them show again, so that another one is one press away.
  const all = !typed || choices.some((one) => one.value.toLowerCase() === typed);
  const list = all ? choices : choices.filter(({ value, about }) => `${value} ${about ?? ""}`.toLowerCase().includes(typed));
  const shown = open && list.length > 0 && !field.disabled;
  const [box, up] = useRoom(shown);
  const take = (value: string) => (field.onChange(value), setOpen(false), setAt(-1));
  const keys = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step) {
      e.preventDefault();
      setOpen(true);
      setAt(shown ? (Math.max(at, step > 0 ? -1 : 0) + step + list.length) % list.length : 0);
    } else if (shown && e.key === "Enter" && list[at]) (e.preventDefault(), take(list[at].value));
    else if (shown && e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setOpen(false));
  };
  return (
    <div className="suggest" ref={box}>
      <Field
        {...field}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={shown}
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={shown && list[at] ? `${id}-${at}` : undefined}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => (setOpen(false), setAt(-1))}
        onKeyDown={keys}
        onChange={(value) => (field.onChange(value), setOpen(true), setAt(-1))}
      />
      {/* The press must not take the focus from the field, or the list would be gone before the click. A list that scrolls is a stop for Tab in Chrome, and it hides at that moment: the focus would be lost. */}
      <ul role="listbox" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} id={id} className={up ? "up" : undefined} aria-label={`What fits: ${field.label}`} hidden={!shown}>
        {shown &&
          list.map(({ value, about }, i) => (
            <li key={value} id={`${id}-${i}`} role="option" aria-selected={i === at} ref={i === at ? inView : undefined} onClick={() => take(value)}>
              <code>{lit(value, all ? "" : typed)}</code>
              {about && <span>{lit(about, all ? "" : typed)}</span>}
            </li>
          ))}
      </ul>
    </div>
  );
}

/** `says` is what a sign as the label means, for a pointer and a screen reader. */
type Option<T> = { value: T; label: string; logo?: Faced; sign?: Thing; says?: string; about?: string; disabled?: boolean };
/** More of them than this would be a wall of words, so they are a menu. */
const IN_ROW = 12;
/** One of a few. With a sentence for each it is a list, else a row, and a menu when there are many. */
export function Pick<T extends string>({ label, hint, options, value, onChange, hideLabel }: PickProps<T>) {
  const name = useId();
  const radio = ({ value: own, disabled }: Option<T>) => <input type="radio" name={name} value={own} checked={own === value} disabled={disabled} onChange={() => onChange(own)} />;
  const long = options.some(({ about }) => about);
  if (!long && options.length > IN_ROW) return <Menu {...{ label, hint, options, value, onChange, hideLabel }} />;
  return (
    <fieldset className="field">
      <legend className={hideLabel ? "sr" : ""}>{label}</legend>
      {hint && <p className="hint">{hint}</p>}
      {long ? (
        <div>
          {options.map((option) => (
            <label key={option.value} className="choice">
              {radio(option)}
              <b>{option.logo && <Logo of={option.logo} />}{option.sign && <Sign of={option.sign} />}{option.label}</b>
              <span>{option.about}</span>
            </label>
          ))}
        </div>
      ) : (
        <div className="seg">
          {options.map((option) => (
            <label key={option.value} title={option.says}>
              {radio(option)}
              {option.says ? (
                <>
                  <span className="sr">{option.says}</span>
                  <span aria-hidden="true">{option.label}</span>
                </>
              ) : (
                <>{option.sign && <Sign of={option.sign} />}{option.label}</>
              )}
            </label>
          ))}
          <Chosen options={options} />
        </div>
      )}
    </fieldset>
  );
}
type PickProps<T> = { label: string; hint?: ReactNode; options: Option<T>[]; value: T; onChange: (value: T) => void; hideLabel?: boolean };
/** One of many: a button that opens our own list. Letters go to the next one that starts with them, as in every menu. */
function Menu<T extends string>({ label, hint, options, value, onChange, hideLabel }: PickProps<T>) {
  const id = useId();
  const [at, setAt] = useState(-1); // Where the keyboard is while the list is open.
  const shown = at >= 0;
  const [box, up] = useRoom(shown);
  const typed = useRef({ text: "", at: 0 });
  const chosen = Math.max(0, options.findIndex((one) => one.value === value));
  const says = (one: Option<T>) => one.says ?? one.label;
  const take = (i: number) => {
    if (options[i]!.disabled) return;
    if (i !== chosen) onChange(options[i]!.value);
    setAt(-1);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const last = options.length - 1;
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 5, PageUp: at - 5, Home: 0, End: last }[e.key];
    if (to !== undefined) (e.preventDefault(), setAt(shown || e.key === "Home" || e.key === "End" ? Math.min(last, Math.max(0, to)) : chosen));
    else if (shown && (e.key === "Enter" || e.key === " ")) (e.preventDefault(), take(at));
    else if (shown && e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setAt(-1));
    else if (e.key.length === 1 && e.key !== " ") {
      e.preventDefault();
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase(), at: now };
      const text = typed.current.text.replace(/^(.)\1+$/, "$1"); // The same letter again goes on.
      const from = shown ? at : chosen;
      // One letter goes on to the next, and more letters stay where they fit.
      const order = options.map((_, i) => (from + i + (text.length === 1 ? 1 : 0)) % options.length);
      const found = order.find((i) => says(options[i]!).toLowerCase().startsWith(text));
      setAt(found ?? from);
    }
  };
  return (
    <div className="field">
      <label htmlFor={id} id={`${id}l`} className={hideLabel ? "sr" : undefined}>{label}</label>
      {hint && <p className="hint" id={`${id}h`}>{hint}</p>}
      <div className="suggest menu" ref={box}>
        <button
          type="button"
          id={id}
          className="input"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={shown}
          aria-controls={`${id}o`}
          aria-describedby={hint ? `${id}h` : undefined}
          aria-activedescendant={shown ? `${id}-${at}` : undefined}
          onClick={() => setAt(shown ? -1 : chosen)}
          onBlur={() => setAt(-1)}
          onKeyDown={keys}
        >
          {says(options[chosen]!)}
          <Icon name="caret-up-down" />
        </button>
        <ul role="listbox" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} id={`${id}o`} className={up ? "up" : undefined} aria-labelledby={`${id}l`} hidden={!shown}>
          {shown &&
            options.map((one, i) => (
              <li key={one.value} id={`${id}-${i}`} role="option" aria-selected={i === chosen} aria-disabled={one.disabled || undefined} data-at={i === at || undefined} ref={i === at ? inView : undefined} onClick={() => take(i)}>
                {says(one)}
                {i === chosen && <Icon name="check" />}
              </li>
            ))}
        </ul>
      </div>
    </div>
  );
}
/** Any of a few, as a row of short words. A chosen one has a tick, so that color does not say it alone. `most`: how many can be chosen. */
export function Picks<T extends string | number>({ label, hint, options, value, onChange, most = Infinity, hideLabel }: { label: string; hint?: ReactNode; options: { value: T; label: string; says: string }[]; value: T[]; onChange: (value: T[]) => void; most?: number; hideLabel?: boolean }) {
  return (
    <fieldset className="field">
      <legend className={hideLabel ? "sr" : ""}>{label}</legend>
      {hint && <p className="hint">{hint}</p>}
      <div className="seg many">
        {options.map((option) => {
          const on = value.includes(option.value);
          return (
            <label key={option.value}>
              <input type="checkbox" checked={on} disabled={!on && value.length >= most} onChange={(e) => onChange(e.target.checked ? [...value, option.value] : value.filter((one) => one !== option.value))} />
              <span className="sr">{option.says}</span>
              <span aria-hidden="true">
                {on && <Icon name="check" />}
                {option.label}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
/** The mark of the row: a window over a second, lit copy of the words, so a letter changes color where the edge passes it. */
function Chosen({ options }: { options: Option<string>[] }) {
  const mark = useMark<HTMLSpanElement>((row) => row.querySelector<HTMLElement>("label:has(:checked)"));
  return (
    <span className="mark" ref={mark} aria-hidden="true">
      {options.map(({ label, sign }) => <span key={label}>{sign && <Sign of={sign} />}{label}</span>)}
    </span>
  );
}
export const Check = ({ label, about, checked, onChange, disabled }: { label: string; about?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) => (
  <label className="choice many">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <i><Drawn /></i>
    <b>{label}</b>
    <span>{about}</span>
  </label>
);

/** On or off, for what works at once. The message after it says what is true now, with an Undo. */
export const Switch = ({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) => (
  <label className="switch">
    <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <i />
    {label}
  </label>
);

const STATES = { good: "check-circle", warn: "warning-circle", bad: "prohibit", none: "minus-circle", wait: "clock" };
export const State = ({ is, icon, children }: { is: keyof typeof STATES; icon?: string; children: ReactNode }) => (
  <span className={`state ${is}`}>
    <Icon name={icon ?? STATES[is]} />
    {children}
  </span>
);
/** A player on a board, or on the way to a goal: the egg on its wire. `at` goes from 0 to 1. A screen reader gets the number beside it instead. */
export function Wire({ at, lit }: { at: number; lit?: boolean }) {
  return (
    <span className={`wire ${lit ? "lit" : ""}`} aria-hidden="true" style={{ "--at": Math.min(1, Math.max(0, at)) } as React.CSSProperties}>
      <svg viewBox="0 0 100 10" preserveAspectRatio="none">
        <path d="M0 0L100 10" />
        <path d="M0 0L100 10" />
      </svg>
      <b><i /></b>
    </span>
  );
}
/** The steps of a goal that a player did. One egg is one step, and the page says so beside it. With the last step the wire lights up. Many steps are a way along one wire. */
export function Steps({ done, of }: { done: number; of: number }) {
  const row = useRef<HTMLSpanElement>(null);
  const was = useRef(done);
  const whole = done >= of;
  useLayoutEffect(() => {
    if (whole && was.current < of) [...(row.current?.children ?? [])].forEach((step, i) => go(step, { rotate: ["-14deg", "0deg"] }, "ring", { delay: i * 64 }));
    was.current = done;
  }, [done, of]);
  if (of > 12) return <Wire at={done / of} lit={whole} />;
  return (
    <span ref={row} className={`eggs ${whole ? "lit" : ""}`} aria-hidden="true">
      {Array.from({ length: of }, (_, i) => <i key={i} className={i < done ? "did" : ""} />)}
    </span>
  );
}
/** How much of the most, as a plain bar. For a count that is no player's. The number stands beside it. */
export const Meter = ({ at }: { at: number }) => <span className="meter" aria-hidden="true"><i style={{ "--at": Math.min(1, Math.max(0, at)) } as React.CSSProperties} /></span>;

export function Copy({ text, what, square }: { text: string; what: string; square?: boolean }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => (setDone(true), clearTimeout(timer.current), (timer.current = setTimeout(() => setDone(false), 1500))),
      () => tell("Your browser did not let us copy. Select the text and copy it.", undefined, "bad"),
    );
  const label = done ? "Copied" : `Copy ${what}`;
  return (
    // The light over the copied text is in style.css. It falls on the text right before this button.
    <button type="button" className={square ? "copy button plain square" : "copy"} data-is={done ? "done" : undefined} aria-label={label} title={label} onClick={copy}>
      <Icon name="copy" />
      <Drawn />
      <span className="sr" role="status">{done && "Copied"}</span>
    </button>
  );
}
export const Id = ({ children, what = "id" }: { children: string; what?: string }) => (
  <span className="id">
    <code title={children}>{children}</code>
    <Copy text={children} what={what} />
  </span>
);
export const Code = ({ children, what, wrap }: { children: string; what: string; wrap?: boolean }) => (
  <div className="code">
    <pre className={wrap ? "wrap" : ""} tabIndex={0}>{children}</pre>
    <Copy text={children} what={what} square />
  </div>
);

/** A player's public name as others see it: with its number only where `label` has one. A name can run from right to left, and must not turn the words around it. */
export const Named = ({ name, tag, label }: { name: string; tag?: number; label: string }) => <span className="called"><bdi>{name}</bdi>{label.endsWith(`#${tag}`) && <span className="mono quiet">#{tag}</span>}</span>;

const STEPS: [number, Intl.RelativeTimeFormatUnit][] = [[60, "second"], [60, "minute"], [24, "hour"], [30, "day"], [12, "month"], [Infinity, "year"]];
const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export function since(time: number | string, ahead = 0) {
  let n = (new Date(time).getTime() - Date.now() - ahead) / 1000;
  if (Math.abs(n) < 45) return "just now";
  for (const [size, unit] of STEPS) {
    if (Math.abs(n) < size) return ago.format(Math.round(n), unit);
    n /= size;
  }
  return "";
}
/** How long ago. The full time, in UTC as the boards count it, is one hover or one focus away. `ahead`: the clock of a test app. */
export const When = ({ time, never = "never", ahead }: { time: number | string | null | undefined; never?: string; ahead?: number }) => {
  if (time === null || time === undefined) return <span className="quiet">{never}</span>;
  const iso = new Date(time).toISOString();
  return <time dateTime={iso} title={`${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`}>{since(time, ahead)}</time>;
};
/**
 * When the last event of an app came, in words. Once it is out of the log, or when a game sent it, the app knows only its day: a midnight in UTC, by the real clock
 * (`lastEvent` in worker/app-object/person.ts). Then no hour is said.
 */
export function lastCame(time: string, ahead = 0) {
  const days = Math.floor(Date.now() / DAY) - Date.parse(time) / DAY;
  return !Number.isInteger(days) ? since(time, ahead) : days < 30 ? ago.format(-days, "day") : since(time);
}
export const LastCame = ({ time, ahead }: { time: string | null; ahead?: number }) =>
  time && Date.parse(time) % DAY === 0 ? <time dateTime={time.slice(0, 10)} title={`${time.slice(0, 10)}, in UTC`}>{lastCame(time)}</time> : <When time={time} ahead={ahead} />;
export const count = (n: number) => n.toLocaleString("en");
/** A KB is 1,024 bytes, as in the limits that we publish. */
export const inKb = (bytes: number) => (bytes < 1024 ? `${count(bytes)} bytes` : `${(bytes / 1024).toLocaleString("en", { maximumFractionDigits: 1 })} KB`);
/** A number that may change while it is on screen. Only the figures that changed roll: up when it grows, down when it falls. `text` is how it is written. */
export function Figure({ n, text = count(n) }: { n: number; text?: string }) {
  const [now, setNow] = useState<{ n: number; way: 1 | -1 }>({ n, way: 1 });
  if (now.n !== n) setNow({ n, way: n < now.n ? -1 : 1 });
  const signs = [...text];
  return (
    <span className="figure">
      <span className="sr">{text}</span>
      <span aria-hidden="true">
        {signs.map((sign, i) => <Cell key={signs.length - i} sign={sign} way={now.way} delay={(signs.length - 1 - i) * 25} />)}
      </span>
    </span>
  );
}
function Cell({ sign, way, delay }: { sign: string; way: 1 | -1; delay: number }) {
  const cell = useRef<HTMLSpanElement>(null);
  const was = useRef(sign);
  useLayoutEffect(() => {
    if (was.current !== sign) roll(cell.current!, was.current, way, delay);
    was.current = sign;
  }, [sign]);
  return <span className="cell" ref={cell}><span>{sign}</span></span>;
}
/** A word that marks a whole thing, such as TEST. */
export const Tag = ({ children }: { children: string }) => <span className="tag">{children}</span>;

/** What is wrong with a whole number in a field, or nothing. With `optional`, an empty field is fine. */
export const wrongNumber = (text: string, least: number, most: number, optional = false) => {
  const value = text.trim();
  if (!value) return optional ? undefined : "Write a number.";
  return /^-?\d+$/.test(value) && Number(value) >= least && Number(value) <= most ? undefined : `Use a whole number from ${count(least)} to ${count(most)}.`;
};
/** The number of a field that can be empty. */
export const numberOr = (text: string) => (text.trim() ? Number(text) : null);
/** A field for a whole number. An empty one is not called wrong while the person is on the way; the button waits for it. */
export const Num = ({ least, most, optional, ...rest }: { least: number; most: number; optional?: boolean; label: string; hint?: ReactNode; value: string; onChange: (value: string) => void; disabled?: boolean }) => (
  <Field className="mono" inputMode="numeric" autoComplete="off" wrong={rest.value.trim() ? wrongNumber(rest.value, least, most, optional) : undefined} {...rest} />
);

/** Shows the data, or the reason why there is none, or empty rows of the right height. */
export function Loaded<T>({ from: { data, problem, reload }, height = "12rem", children }: { from: { data?: T; problem?: Problem; reload: () => void }; height?: string; children: (data: T) => ReactNode }) {
  if (data !== undefined)
    return (
      <>
        {problem && <Trouble problem={problem} retry={reload} />}
        {children(data)}
      </>
    );
  if (problem) return <Trouble problem={problem} retry={reload} />;
  return (
    <div role="status" className="loading" style={{ height }}>
      <span className="sr">Loading</span>
    </div>
  );
}
export const Trouble = ({ problem, retry }: { problem: Problem; retry?: () => void }) => (
  <div className="note bad" role="alert">
    <Icon name="warning-circle" />
    <div className="stack tight">
      <p>{problem.message}{wayIn(problem.message)}</p>
      {retry && (
        <div>
          <Button icon="arrows-clockwise" onClick={retry}>Try again</Button>
        </div>
      )}
    </div>
  </div>
);
/** Nothing is here yet. `sign`: what will be here. */
export const Empty = ({ title, sign, children }: { title: string; sign?: Thing; children: ReactNode }) => (
  <div className="empty">
    {sign && <Drawing of={sign} />}
    <h3>{title}</h3>
    {children}
  </div>
);

/** For what the server does only in the 10 minutes after a sign-in. The person comes back to this page. */
export function SignInAgain() {
  const { pathname } = useLocation();
  return (
    <>
      <p className="quiet">For this we need to know that it is you. Sign in again, then you have 10 minutes.</p>
      <div><a className="button" href={`/signin?again&next=${encodeURIComponent(pathname)}`}>Sign in again</a></div>
    </>
  );
}

/** A question before something final. With `typed`, the person writes the name first. With `calm` it is a small change that nobody has to fear. */
export function Ask({ title, sign, children, yes, typed, calm, disabled, busy, problem, onYes, onNo }: { title: string; sign?: Thing; children: ReactNode; yes: string; typed?: string; calm?: boolean; disabled?: boolean; busy?: boolean; problem?: Problem; onYes: () => void; onNo: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const id = useId();
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  const old = problem?.code === "sign_in_again";
  useLayoutEffect(() => {
    const dialog = ref.current!;
    return () => closeTo(dialog, from);
  }, []);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    openFrom(dialog, from);
    dialog.querySelector<HTMLElement>("input:checked")?.focus(); // The browser takes the first choice, not the chosen one.
    // The dialog leaves the page without closing, so the browser does not give the focus back. What opened it may be gone by now.
    return () => void setTimeout(() => dialog.isConnected || (from?.isConnected ? from : document.getElementById("work"))?.focus());
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => (e.preventDefault(), busy || onNo())} onClose={onNo}>{/* Chrome closes it at a second Escape, whatever we say. */}
      <form className="stack" onSubmit={(e) => (e.preventDefault(), !busy && !disabled && !old && (!typed || text === typed) && onYes())}>
        <h2 id={id}>{sign && <Sign of={sign} />}{title}</h2>
        {children}
        {typed && <Field label={`Write ${typed} to go on`} value={text} onChange={setText} autoComplete="off" spellCheck={false} />}
        {old ? <div className="stack" role="alert"><SignInAgain /></div> : problem && <Wrong>{problem.message}</Wrong>}
        <div className="actions">
          <Button onClick={onNo} disabled={busy}>Cancel</Button>
          <Button type="submit" kind={calm ? "main" : "danger sure"} busy={!!busy} failed={!!problem && !old} disabled={disabled || old || (!!typed && text !== typed)}>{yes}</Button>
        </div>
      </form>
    </dialog>
  );
}

/** A remove button takes itself away. The keyboard goes to the "Add" button of its list: the nearest one around that is still there. */
export function takeOut(from: HTMLElement, remove: () => void, add = "[data-add]") {
  const around: Element[] = [];
  for (let it = from.parentElement; it; it = it.parentElement) around.push(it);
  flushSync(remove); // The "Add" of a full list comes back only now.
  around.find((it) => it.isConnected && it.querySelector(add))?.querySelector<HTMLElement>(add)!.focus();
}

/** An "Add" button goes away when its list is full. The keyboard goes to the first field of what it added. */
export function putIn(add: () => void) {
  const fields = () => document.querySelectorAll<HTMLElement>("#work input:not([type=radio]:not(:checked))");
  const old = new Set(fields());
  flushSync(add);
  [...fields()].find((it) => !old.has(it))?.focus();
}
/** Moves one line of a list up or down, and gives the new list. At an end the pressed button stops working, so the keyboard goes to the other one. */
export function moved<T>(list: T[], i: number, by: 1 | -1, button: HTMLElement) {
  const end = i + by === (by > 0 ? list.length - 1 : 0);
  const target = end ? button.parentElement!.querySelector<HTMLElement>(by > 0 ? "[data-back]" : "[data-on]")! : button;
  requestAnimationFrame(() => target.focus()); // Once it is drawn: the other one may be off until then, and an element that moved can lose the focus.
  const next = [...list];
  next.splice(i + by, 0, ...next.splice(i, 1));
  return next;
}
/** "Show more" goes away after the last page. The keyboard goes on at the first new line. */
export function addTo(list: HTMLElement | null, add: () => void) {
  const at = list?.childElementCount ?? 0;
  flushSync(add);
  const line = list?.children[at] as HTMLElement | undefined;
  if (!line || document.activeElement !== document.body) return;
  line.tabIndex = -1;
  (line.querySelector<HTMLElement>("a, button") ?? line).focus();
}

/* One short message at a time, at the bottom. With an action, such as Undo, or with the way to sign in, it stays until it is closed or a newer one comes. An action goes when the page changes. */
export function Teller({ children }: { children: ReactNode }) {
  const told = useTold();
  const { pathname } = useLocation();
  useEffect(leavePage, [pathname]);
  return (
    <>
      {children}
      <div role="status">{told && <Message key={told.n} told={told} />}</div>
    </>
  );
}
/** Without an action it leaves by itself. The line under it is the time that is left, and it waits while a pointer or the keyboard is on the message. */
function Message({ told }: { told: Told }) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  const time = useRef<Animation>(null);
  const held = useRef({ pointer: false, keys: false });
  const from = useRef<HTMLElement>(null);
  const close = () => {
    if (box.current?.contains(document.activeElement)) (from.current?.isConnected ? from.current : document.getElementById("work"))?.focus();
    const leaving = box.current && go(box.current, { opacity: [1, 0], translate: ["0 0", "0 0.5rem"] }, "leave", { fill: "both" });
    if (leaving) leaving.finished.then(() => endTold(told), () => endTold(told));
    else endTold(told);
  };
  const stays = !!told.action || told.text === SIGNED_OUT; // It holds something to press.
  useEffect(() => {
    if (stays) return; // Nobody has to hurry to reach it.
    // The line is the clock itself, so the picture and the time cannot disagree. With less motion it is not seen.
    const run = (time.current = line.current!.animate({ transform: ["scaleX(1)", "scaleX(0)"] }, { duration: 5000, fill: "forwards" }));
    run.onfinish = close;
    return () => ((run.onfinish = null), run.cancel());
  }, []);
  const hold = (who: "pointer" | "keys", on: boolean) => {
    held.current[who] = on;
    if (time.current?.playState === "finished") return;
    if (held.current.pointer || held.current.keys) time.current?.pause();
    else time.current?.play();
  };
  const inside = (e: React.FocusEvent) => e.currentTarget.contains(e.relatedTarget);
  return (
    <div
      className="told"
      data-is={told.is}
      ref={box}
      onPointerEnter={() => hold("pointer", true)}
      onPointerLeave={() => hold("pointer", false)}
      onFocus={(e) => inside(e) || ((from.current = e.relatedTarget as HTMLElement | null), hold("keys", true))}
      onBlur={(e) => inside(e) || hold("keys", false)}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      {told.is === "good" ? <Drawn /> : <Icon name="warning-circle" />}
      <span>{told.text}{wayIn(told.text)}</span>
      {told.action && <Button onClick={() => (told.action!.run(), close())}>{told.action.label}</Button>}
      <Button kind="plain" icon="x" aria-label="Close this message" onClick={close} />
      {!stays && <i ref={line} aria-hidden="true" />}
    </div>
  );
}
