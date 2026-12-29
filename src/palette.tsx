import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { Rewards } from "../worker/contract";
import { useData } from "./api";
import { type Hit, type Home, type Place, SECRET_REFUSED, isSecret, marked, search } from "./find";
import "./palette.css";
import { SIGN, signOfGoal } from "./signs";
import { Button, Icon, Logo } from "./ui";
import { mayLeave } from "./unsaved";

const KINDS = { streaks: ["Streak", SIGN.streak], currencies: ["Currency", SIGN.currency], goals: ["Achievement", SIGN.achievement], leagues: ["League", SIGN.league], counters: ["Counter", SIGN.counter], rules: ["Rule", SIGN.rule] } as const;
/** The rewards of an app, each with the word and the sign for its kind. */
const rewardsOf = (at: string, app: string, data: Rewards): Place[] =>
  (Object.keys(KINDS) as (keyof typeof KINDS)[]).flatMap((kind) => data[kind].map((one) => ({ ...one, icon: kind === "goals" ? signOfGoal(one as Rewards["goals"][number]) : KINDS[kind][1] })).map(({ key, title, icon }) => ({ id: `${kind} ${key}`, label: title, also: `${key} reward`, kind: `${KINDS[kind][0]}, ${app}`, icon, to: `${at}/rewards/${kind}/${key}` })));

/**
 * The search over everything. The keyboard stays in the field, and `aria-activedescendant` says which line is chosen.
 * `places`: what the page knows already. `last`: where the person was, the latest first. `app`: the open app, whose rewards are read now. `homes`: where a key or a player can be: the open app, else every app.
 */
export function Palette({ places, last, app, homes, onGo, onClose }: { places: Place[]; last: Place[]; app?: { id: string; name: string }; homes: Home[]; onGo: () => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [refused, setRefused] = useState(false);
  const [chosen, setChosen] = useState<string>(); // By its id: the rewards arrive later, and must not move the choice.
  const box = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const setup = useData<Rewards>(app ? `/api/apps/${encodeURIComponent(app.id)}/setup` : null);
  const at = app && `/app/${app.id}`;

  useLayoutEffect(() => {
    const dialog = box.current!;
    if (!dialog.open) dialog.showModal(); // The browser gives the focus back when it closes.
    // The keyboard of a phone covers the lower part of the page. This is the part that is left.
    const view = window.visualViewport;
    const fit = () => {
      dialog.style.setProperty("--view", `${view?.height ?? innerHeight}px`);
      dialog.style.setProperty("--view-top", `${view?.offsetTop ?? 0}px`);
    };
    fit();
    view?.addEventListener("resize", fit);
    view?.addEventListener("scroll", fit);
    return () => (view?.removeEventListener("resize", fit), view?.removeEventListener("scroll", fit));
  }, []);

  const asked = text.trim();
  const plain = (place: Place): Hit => ({ ...place, score: 0, marks: [] });
  const all = at && setup.data ? [...places, ...rewardsOf(at, app.name, setup.data)] : places;
  const groups: [title: string, lines: Hit[]][] = asked
    ? [["Results", search(all, asked, homes)]]
    : [["Where you were", last.map(plain)], ...[...new Set(places.flatMap(({ group }) => group ?? []))].map((group): [string, Hit[]] => [group, places.filter((place) => place.group === group && !last.some(({ id }) => id === place.id)).map(plain)])];
  const lines = groups.flatMap(([, some]) => some);
  const now = Math.max(0, lines.findIndex(({ id }) => id === chosen));
  const lineId = (i: number) => `found-${i}`;

  const choose = (i: number) => {
    setChosen(lines[i]?.id);
    // The first line goes along with the title above it.
    if (i === 0) list.current!.scrollTop = 0;
    else document.getElementById(lineId(i))?.scrollIntoView({ block: "nearest" });
  };
  const type = (value: string) => {
    const secret = isSecret(value);
    setRefused(secret);
    setText(secret ? "" : value);
    setChosen(undefined);
    list.current!.scrollTop = 0;
  };
  const take = (place?: Place) => {
    if (!place) return;
    box.current!.close(); // First: the browser gives the focus back, and then the new page takes it.
    onGo();
    if (place.docs) window.open(place.docs, "_blank", "noopener");
    // On that page already, a player is perhaps open: the player stays behind the #.
    else {
      const to = place.job && location.pathname === place.to ? place.to + location.hash : place.to!;
      if (mayLeave(to)) navigate(to);
    }
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const to = { ArrowDown: (now + 1) % lines.length, ArrowUp: (now + lines.length - 1) % lines.length, Home: 0, End: lines.length - 1 }[e.key];
    if (e.key === "Enter") (e.preventDefault(), take(lines[now]));
    else if (to !== undefined && !e.shiftKey) (e.preventDefault(), lines.length && choose(to));
  };

  const said = refused ? "" : !asked ? "" : lines.length ? `${lines.length} ${lines.length === 1 ? "result" : "results"}` : "Nothing found";
  const [heard, setHeard] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setHeard(said), 400); // Not at every letter.
    return () => clearTimeout(timer);
  }, [said]);

  let i = -1;
  return (
    <dialog className="palette" ref={box} aria-label="Search or go to" onClose={onClose} onMouseDown={(e) => e.target === box.current && box.current!.close()}>
      <div className="palette-ask">
        <Icon name="magnifying-glass" />
        <input
          type="text"
          role="combobox"
          aria-expanded={lines.length > 0}
          aria-controls="found"
          aria-autocomplete="list"
          aria-activedescendant={lines.length ? lineId(now) : undefined}
          aria-label="Search or go to"
          aria-describedby={refused ? "found-refused" : undefined}
          placeholder={app ? "A page, a board, a player's id, an error code" : homes.length ? "A page, an app, a player's id, an error code" : "A page, an error code"}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          autoFocus
          value={text}
          onChange={(e) => type(e.target.value)}
          onPaste={(e) => isSecret(e.clipboardData.getData("text")) && (e.preventDefault(), type(e.clipboardData.getData("text")))}
          onKeyDown={keys}
        />
        <Button kind="plain" icon="x" aria-label="Close the search" onClick={() => box.current!.close()} />
      </div>
      {refused && (
        <p className="wrong palette-refused" id="found-refused" role="alert">
          <Icon name="prohibit" />
          <span>{SECRET_REFUSED} A key is found by its first 12 characters.</span>
        </p>
      )}
      <div className="palette-list" ref={list}>
        <div id="found" role="listbox" aria-label="Results">
          {groups.map(([title, some]) =>
            some.length > 0 && (
              <div key={title} role="group" aria-label={title}>
                {!asked && <p aria-hidden="true">{title}</p>}
                {some.map((place) => {
                  const own = ++i;
                  return (
                    // The press must not take the focus from the field. Only a pointer that moves chooses, not one that the list scrolls under.
                    <div key={place.id} id={lineId(own)} role="option" aria-selected={own === now} onMouseDown={(e) => e.preventDefault()} onPointerMove={() => own !== now && setChosen(place.id)} onClick={() => take(place)}>
                      {place.logo ? <Logo of={place.logo} /> : <Icon name={place.icon} />}
                      <span className={place.mono ? "mono" : undefined}>{marked(place.label, place.marks).map((part, n) => (part.on ? <mark key={n}>{part.text}</mark> : part.text))}</span>
                      <small>{place.docs ? "Docs, in a new tab" : place.kind}</small>
                      {place.about && <p>{place.about.split("`").map((part, n) => (n % 2 ? <code key={n}>{part}</code> : part))}</p>}
                    </div>
                  );
                })}
              </div>
            ),
          )}
        </div>
        {asked && !lines.length && <p className="palette-none">Nothing fits “{asked}”. Try the name of a page or a board{homes.length ? ", a player's id" : ""}, or a code such as <code>tiebreak_missing</code>.</p>}
        {setup.problem && <p className="palette-none">The rewards of {app!.name} are missing here. {setup.problem.message}</p>}
      </div>
      <p className="sr" role="status">{heard}</p>
      <footer>
        <span><kbd>↑</kbd> <kbd>↓</kbd> choose</span>
        <span><kbd>Enter</kbd> open</span>
        <span><kbd>Esc</kbd> close</span>
        <span className="open-with"><kbd>Ctrl K</kbd> <kbd>Cmd K</kbd> or <kbd>/</kbd> search from any page</span>
      </footer>
    </dialog>
  );
}
