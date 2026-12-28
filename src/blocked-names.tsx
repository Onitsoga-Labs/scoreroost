import { type ReactNode, useState } from "react";
import type { Rewards } from "../worker/contract";
import { NAME_WORDS } from "../worker/numbers";
import { BLOCKED, DEFAULTS_COUNT, checkName, isDefault, plainOf } from "../worker/player-name";
import { useApp } from "./app";
import { useData } from "./api";
import { Button, Field, Icon, Loaded, Part, State, count, takeOut } from "./ui";

/* The names that nobody can choose: our defaults and the developer's own words in one list. The words are ugly, so each group is closed until somebody opens it or searches. */

export const linesOf = (text: string) => [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];
/** What is wrong with a list of words, one on each line. */
export const wrongWords = (text: string, longest: number) => {
  const lines = linesOf(text);
  const [long, empty] = [lines.find((line) => line.length > longest), lines.find((line) => !/[\p{L}\p{Nd}]/u.test(line))];
  if (lines.length > NAME_WORDS) return `Use ${NAME_WORDS} lines or fewer. These are ${count(lines.length)}.`;
  return long ? `“${long.slice(0, 24)}…” is too long. Use ${longest} characters or fewer.` : empty ? `“${empty}” has no letter or digit.` : undefined;
};

/** `own`: the words that the developer added. `out`: the defaults that they took out. */
type Lists = { own: string[]; out: string[] };
const many = (n: number, one: string) => `${count(n)} ${one}${n === 1 ? "" : "s"}`;

/** One word. A default stays in the list when it is taken out, and a word of the developer goes. */
function Word({ word, own, out, onPress }: { word: string; own?: boolean; out?: boolean; onPress?: (from: HTMLElement) => void }) {
  const does = own ? "Remove" : out ? "Put back" : "Take out";
  return (
    <li className="blocked-word" data-out={out || undefined}>
      {out ? <s>{word}</s> : <span>{word}</span>}
      {out && <span className="sr">, taken out</span>}
      {onPress && (
        <button type="button" aria-label={`${does} ${word}`} title={does} onClick={(e) => onPress(e.currentTarget)}>
          <Icon name={own ? "trash" : out ? "plus" : "minus-circle"} />
        </button>
      )}
    </li>
  );
}

/** A default that is refused only as a whole word or name, and that would count anywhere as an own word, which takes 4 letters. */
const countsMore = (word: string) => word.length > 3 && "name" in checkName(`qq${word}qq`, { longest: 60 });

/** Without `onChange` it only reads. The search works all the same. `unsaved`: the save button, while the form differs from what is saved. */
export function BlockedNames({ own, out, onChange, unsaved }: Lists & { onChange?: (next: Lists) => void; unsaved?: ReactNode }) {
  const [typed, setTyped] = useState("");
  const put = (next: Partial<Lists>) => onChange?.({ own, out, ...next });

  const words = [...new Set(typed.split(",").map((word) => word.trim()).filter(Boolean))];
  // Each word by itself, as the check reads it.
  const asked = words.map(plainOf).filter(Boolean);
  // The check reads a 1 as an i and as an l, so the search takes both for one.
  const alike = (plain: string) => plain.replaceAll("l", "i");
  // A word that is longer than a default can have it inside, such as "fuckyou".
  const finds = (word: string) => {
    const plain = alike(plainOf(word));
    return asked.map(alike).some((one) => plain.includes(one) || (plain.length > 3 && one.includes(plain)));
  };

  const back = out.filter((word) => asked.includes(word));
  // A default that is typed with digits, such as "s3rver", is added as the default itself.
  const fresh = [...new Set(words.map((word) => (isDefault(plainOf(word)) ? plainOf(word) : word)))].filter(
    (word) => !own.some((one) => one.toLowerCase() === word.toLowerCase()) && !out.includes(plainOf(word)) && (!isDefault(word) || countsMore(word)),
  );
  const stricter = fresh.filter(isDefault);
  const adds = fresh.length + back.length;
  const wrong = onChange && fresh.length ? wrongWords([...own, ...fresh].join("\n"), 60) : undefined;
  const add = () => {
    if (!adds || wrong) return;
    put({ own: [...own, ...fresh], out: out.filter((word) => !back.includes(word)) });
    setTyped("");
  };

  const ownWord = (word: string) => <Word key={`own ${word}`} word={word} own onPress={onChange && ((from) => takeOut(from, () => put({ own: own.filter((one) => one !== word) }), "[data-find]"))} />;
  const ours = (word: string) => {
    const gone = out.includes(word);
    return <Word key={word} word={word} out={gone} onPress={onChange && (() => put({ out: gone ? out.filter((one) => one !== word) : [...out, word] }))} />;
  };
  const found = asked.length ? [...own.filter(finds).map(ownWord), ...BLOCKED.flatMap((group) => group.words).filter(finds).map(ours)] : [];

  return (
    <div className="stack blocked">
      <div className="stack tight">
        <h4>Blocked names</h4>
        <p className="quiet small">
          Nobody can choose a name with one of these words. Take out what is fine in your game, and add what isn't. New names go by the list, and names that players have stay.
        </p>
        <p className="small" aria-live="polite">
          <b>{count(DEFAULTS_COUNT - out.length + own.length)} blocked:</b> {out.length ? `${count(DEFAULTS_COUNT - out.length)} of our ${count(DEFAULTS_COUNT)} defaults` : `all ${count(DEFAULTS_COUNT)} defaults`} and {many(own.length, "word")} of your own
        </p>
      </div>
      <div className="row bottom">
        <Field
          label={onChange ? "Find or add a word" : "Find a word"}
          hint={onChange && "Such as the name of your studio. Put a comma between several words."}
          value={typed}
          onChange={setTyped}
          wrong={wrong}
          autoComplete="off"
          spellCheck={false}
          data-find=""
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
        />
        {onChange && <Button icon="plus" disabled={!adds || !!wrong} onClick={add}>{adds > 1 ? `Add ${count(adds)} words` : "Add the word"}</Button>}
      </div>
      {onChange && stricter.length > 0 && <p className="small">In names that players choose, an own word counts anywhere, so adding “{stricter.join("”, “")}” blocks more than our default does.</p>}
      {/* Only this short line is read out, not the whole list. It is always there, so that a screen reader hears it change. */}
      <p role="status" className={asked.length ? "quiet small" : "sr"}>
        {asked.length > 0 && (found.length ? `${count(found.length)} found` : `${words.length > 1 ? "None of them is" : `“${words[0]}” isn't`} on the list.`)}
      </p>
      {asked.length ? (
        found.length > 0 && <ul className="blocked-words">{found}</ul>
      ) : (
        <>
          <div className="stack tight">
            <h5>Your own words</h5>
            {own.length ? <ul className="blocked-words">{own.map(ownWord)}</ul> : <p className="quiet small">You added none yet.</p>}
            <p className="quiet small">They count for names that players choose, and not for a name that your server sets itself. A word of 4 letters or more counts anywhere in a name, and a shorter one only as a whole word. You can add up to {NAME_WORDS}.</p>
          </div>
          <div className="stack tight">
            <h5>Our defaults</h5>
            <p className="quiet small">They count for every name of a player or a team, even with digits or underscores in the word. The groups are closed because many of the words are ugly.</p>
            {BLOCKED.map(({ key, title, whole, words }) => {
              const gone = words.filter((word) => out.includes(word)).length;
              return (
                <details key={key}>
                  <summary>
                    <span>{title}</span> <span className="quiet small">{many(words.length, "word")}</span> {gone > 0 && <State is="none">{count(gone)} taken out</State>}
                  </summary>
                  {whole && <p className="quiet small">These are blocked only as the whole name, so “Server” is refused and “ServerFox” isn't.</p>}
                  <ul className="blocked-words">{words.map(ours)}</ul>
                </details>
              );
            })}
            <p className="quiet small">Codes of hate groups, such as 1488, are always blocked. You can't take them out.</p>
            {onChange && out.length > 0 && (
              <div>
                <Button kind="plain" icon="arrows-clockwise" onClick={(e) => takeOut(e.currentTarget, () => put({ out: [] }), "[data-find]")}>Put all defaults back</Button>
              </div>
            )}
          </div>
        </>
      )}
      {onChange && (
        <div className={unsaved ? "note blocked-unsaved" : "sr"}>
          <p role="status">{unsaved && <State is="warn">Not saved yet</State>}</p>
          {unsaved}
        </div>
      )}
    </div>
  );
}

/** The list for people who can't change the settings. */
export function NamesSeen() {
  const { at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  return (
    <Loaded from={setup} height="12rem">
      {({ names }) => <Part sign="players" title="Player names" id="names">{names ? <BlockedNames own={names.refuse} out={names.unblock} /> : <p className="quiet">Player names are off.</p>}</Part>}
    </Loaded>
  );
}
