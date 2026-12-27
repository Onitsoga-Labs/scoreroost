import { useState } from "react";
import type { NewsLine, Rewards, TemplateLine } from "../worker/contract";
import { TRIGGER, isAwaited, needsNews, type On, USUAL } from "../worker/messages";
import type { Texts } from "../worker/texts";
import { useApp } from "./app";
import { useData } from "./api";
import { inUtc, languageName, local, wrongText } from "./message-draft";
import { Check, Field, Num, Pick, Wrong, count, wrongNumber } from "./ui";

/* What rings, in the forms for news and for the texts that the app sends by itself: src/message-forms.tsx. */

const isOn = (setup: Rewards) => !!setup.messages?.push;
const FRIEND = 40; // Letters. The words stand for a name on a phone.

type When = "no" | "start" | "at" | "local";

export const Sound = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) => <Check label="With a sound" about="On Android, the notification channel in your game decides this." checked={on} onChange={onChange} />;

/** How news rings. `push` and `shown` go into the save: without `push`, a save takes it away. `gift`: news with one is always in the inbox. */
export function useNewsPush(setup: Rewards, gift: boolean, ends: string, old?: NewsLine) {
  const now = old?.push;
  const rang = old?.state === "live" && !!now && now.next === null; // It never rings twice, so its push stays as it was.
  const [when, setWhen] = useState<When>(!now ? "no" : now.local ? "local" : now.at ? "at" : "start");
  const [time, setTime] = useState(now?.local ?? (now?.at ? local(Date.parse(now.at)) : ""));
  const [inbox, setInbox] = useState(old?.shown ?? true);
  const [sound, setSound] = useState(old?.message.sound !== false);
  const set = when === "at" || when === "local";
  const late = when === "at" && !!time && !!ends && new Date(time).getTime() >= new Date(ends).getTime();
  const shown = when === "no" || gift || inbox;
  const push = when === "no" ? null : when === "start" ? {} : when === "at" ? { at: time && new Date(time).toISOString() } : { local: time };
  return {
    sent: isOn(setup) || now ? { push, shown } : {},
    look: sound ? {} : { sound: false as const }, // It is a part of the message.
    rings: when !== "no" && !rang,
    onlyRings: !shown,
    lacks: rang || !set ? undefined : !time ? "Choose when it rings." : late ? "One of the times is not right yet." : undefined,
    fields: rang ? (
      <p className="quiet">{old.sent ? `It rang on ${count(old.sent)} ${old.sent === 1 ? "device" : "devices"}` : "It has had its push"}, and news rings only once.</p>
    ) : !isOn(setup) && !now ? null : (
      <>
        <Pick
          label="Push"
          hint="It rings on the devices of players who said yes to news, and never in their quiet hours."
          value={when}
          onChange={setWhen}
          options={[
            { value: "no", label: "Don't ring", about: "Players find it in the inbox." },
            { value: "start", label: "When it starts" },
            { value: "at", label: "At a set time", about: "At the same moment everywhere." },
            { value: "local", label: "At an hour where the player is", about: "At six in Lisbon, and at six in Tokyo." },
          ]}
        />
        {set && <Field label={when === "at" ? "When it rings" : "Day and hour on the player's clock"} hint={when === "at" && time ? `This is ${inUtc(new Date(time).getTime())}.` : when === "at" ? "In your time zone." : "The first ones hear it up to 14 hours before it is that hour in UTC."} type="datetime-local" value={time} onChange={setTime} wrong={late ? "It has to ring before the news ends." : undefined} />}
        {when !== "no" && !gift && <Check label="Also show it in the inbox" about="Without this it only rings, and nobody can read it again." checked={inbox} onChange={setInbox} />}
        {when !== "no" && <Sound on={sound} onChange={setSound} />}
        {!isOn(setup) && when !== "no" && <Wrong>Push is off in this app, so this news can't ring. Turn push on first, or choose “Don't ring”.</Wrong>}
      </>
    ),
  };
}

/** In the question before news goes out. The app reads every player for it, so only here. */
export function Reach() {
  const { at } = useApp();
  const { data, problem } = useData<{ players: number; devices: number }>(`${at}/push/reach`);
  if (problem) return <p className="quiet">We couldn't count how many devices it rings on.</p>;
  if (!data) return <p role="status" className="quiet">Counting who said yes to news…</p>;
  return <p>{data.players ? `${count(data.players)} ${data.players === 1 ? "player" : "players"} of this app said yes to news by push, on ${count(data.devices)} ${data.devices === 1 ? "device" : "devices"}. It can ring on those only, and you can't call it back.` : "No player has said yes to news by push yet, so it rings nowhere for now."}</p>;
}

/** On the line of a news: when it rings, or how it went. */
export function NewsRang({ one }: { one: NewsLine }) {
  if (!one.push) return null;
  const { sent, failed, opened, push } = one;
  const says = [
    ...(one.state === "draft" ? ["Rings when you publish it, or at its time"] : push.next ? [`Rings at ${inUtc(Date.parse(push.next))}`] : []),
    ...(sent || failed || (one.state !== "draft" && !push.next) ? [`rang on ${count(sent)} ${sent === 1 ? "device" : "devices"}`, `opened ${count(opened)} ${opened === 1 ? "time" : "times"}`] : []),
    ...(failed ? [`failed on ${count(failed)}`] : []),
    ...(one.shown ? [] : ["not in the inbox"]),
  ].join(", ");
  return <p className="quiet small">{says[0]!.toUpperCase() + says.slice(1)}.</p>;
}

/** Where a text goes, and what only a push needs. `sent` goes into the save. The person writes in one language at a time, which the form chose. */
export function useTextPush(setup: Rewards, on: On, { all: languages, language }: { all: string[]; language: string }, old?: TemplateLine) {
  const [to, setTo] = useState<"inbox" | "both" | "push">(!old?.to?.includes("push") ? "inbox" : old.to.includes("inbox") ? "both" : "push");
  const [friend, setFriend] = useState<Record<string, string>>(() => (old?.friend === undefined ? { [languages[0]!]: "A friend" } : typeof old.friend === "string" ? { [languages[0]!]: old.friend } : old.friend));
  const [sound, setSound] = useState(old?.sound !== false);
  const [rest, setRest] = useState(old?.every_hours === undefined ? "" : String(old.every_hours));
  const [away, setAway] = useState(String(old?.after_days ?? USUAL.after_days));
  const only = on === "come_back"; // Who is away reads no inbox.
  const never = on === "creation";
  const where = only ? "push" : never ? "inbox" : to;
  const rings = where !== "inbox";
  const named = !!TRIGGER[on].names?.includes("friend");
  const words = Object.entries(friend).flatMap(([language, text]) => (text.trim() ? [[language, text.trim()] as const] : []));
  const texts: Texts | undefined = !words.length ? undefined : words.length === 1 && words[0]![0] === languages[0] ? words[0]![1] : Object.fromEntries(words);
  const long = rings && named ? words.find(([, text]) => text.length > FRIEND) : undefined;
  const wrong = (rings && named && !texts) || !!wrongNumber(rest, 0, 720, true) || (only && (!away.trim() || !!wrongNumber(away, 2, 60)));
  const usual = on === "server" ? `${USUAL.every_hours}, or no wait when your server sends it with awaited` : isAwaited(on) ? "no wait" : USUAL.every_hours;
  return {
    sent: {
      ...((rings || old?.to) && { to: where === "both" ? ["inbox", "push"] : [where] } satisfies Pick<TemplateLine, "to">),
      ...(named && (rings || old?.friend !== undefined) && texts && { friend: texts }),
      ...(!sound && { sound }),
      ...(rest.trim() && { every_hours: Number(rest) }),
      ...(only && { after_days: Number(away) }),
    },
    lacks: long ? `The words for a friend${languages.length > 1 ? ` in ${languageName(long[0])}` : ""} are too long.` : wrong ? "One part of the push is not right yet." : undefined,
    fields: never || (!isOn(setup) && !rings) ? null : (
      <>
        {only ? (
          <Num label="Days without playing" hint="From 2 to 60. It rings once for each time a player stays away." least={2} most={60} value={away} onChange={setAway} />
        ) : (
          <Pick
            label="Where it goes"
            value={to}
            onChange={setTo}
            options={[
              { value: "inbox", label: "The inbox" },
              { value: "both", label: "The inbox and push", about: "It also rings on the devices of players who said yes." },
              { value: "push", label: "Push only", about: "It isn't in the inbox, so nobody can read it again." },
            ]}
          />
        )}
        {rings && !isOn(setup) && <p>Push is off in this app, so nothing rings until you turn it on.</p>}
        {rings && needsNews(on) && <p className="quiet">It rings only for players who also said yes to news.</p>}
        {rings && named && (
          <Field key={language} label={`In place of the friend's name${languages.length > 1 ? `, in ${languageName(language)}` : ""}`} hint="Apple and Google get these words. A push in a browser is encrypted and shows the name, also on a locked screen." lang={language} autoComplete="off" value={friend[language] ?? ""} onChange={(text) => setFriend((now) => ({ ...now, [language]: text }))} wrong={wrongText(friend[language] ?? "", FRIEND)} />
        )}
        {rings && <Sound on={sound} onChange={setSound} />}
        {rings && <Num label="Hours until the same text can ring again" hint={`Optional, from 0 to 720, for one player. Empty means ${usual}.`} least={0} most={720} optional value={rest} onChange={setRest} />}
      </>
    ),
  };
}
