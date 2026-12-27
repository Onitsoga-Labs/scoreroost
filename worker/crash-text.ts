import { CRASHES } from "./numbers";
import { type GameCrash, isAddress } from "./schemas";

/**
 * The texts of a crash, before anything is stored. A program wrote them, so nobody can correct one: what looks personal is masked, and nothing is refused.
 * A mask cannot see a real name. So the message stands in no title and in no webhook, and leaves with its report.
 * Whoever changes a pattern: each has to look at a letter only a few times, or one long text stops the object. test/crash-text.test.ts measures it.
 */

const LOOKED_AT = 8000; // Characters. What comes after them is dropped before the first pattern runs.
const UNSEEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{DI}\u2028\u2029]/gu;
/** The scheme, a user, the place, and what comes after it. */
const WEB = /\b([a-z][a-z0-9+.-]{0,20}:\/\/)(?:[^\s/?#@]{0,200}@)?([^\s?#"'<>)]*)([?#][^\s"'<>)]*)?/gi;
const SECRETS = /\bsr_[a-z]{2}_[\w-]{20,}|-----BEGIN [A-Z ]{0,40}PRIVATE KEY[^]*?(?:-----END[^\n]{0,60}|$)|\b[sr]k_live_\w+|\beyJ[\w-]{5,}(?:\.[\w-]+){0,2}/g;
const LONG = /[A-Za-z0-9]{24,}/g;
/** An id of 36 characters, or the address of a network card. */
const IDS = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;
const EMAIL = /[^\s@<>"'(),:;[\]]{1,64}(?:@|%40)((?:[\p{L}\p{Nd}-]{1,63}\.){1,8}[\p{L}\p{Nd}-]{2,63})(:\d)?/gu;
/** A frame of a browser has an `@` between the function and the file. */
const CODE = /\.(?:[cm]?jsx?|tsx?|bundle|html?|wasm|cs|gd|so|lua|py|c|cc|cpp|h|kt|java|swift|mm|rs|go|dll|exe)$/i;
const IPV6 = /(?<![\w:])[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}(?:(?:\.\d{1,3}){3})?(?![\w:])/gi;
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\.?\d)/g;
/** Where a system keeps the files of one person: the next name is theirs. */
const HOME = /(\/(?:home|users)\/|\b[a-z]:(?:\/|\\{1,2})users(?:\/|\\{1,2})|\/data\/user\/\d{1,4}\/|\/var\/mobile\/Containers\/\w{1,20}\/\w{1,20}\/)[^/\\\n:"'<>|]{1,64}/gi;
const NUMBER = /\p{Nd}{7,}/gu;

/** Letters and digits mixed, or a long hex number. `2D` and `3D` stand in the names of functions. */
const isToken = (text: string) => /^[0-9a-f]{32,}$/i.test(text) || (/[a-z]/i.test(text) && /\d/.test(text.replace(/[23]D/g, "")));

/** The text without what looks personal, and at most so long. */
export function maskText(text: string, most: number): string {
  return text
    .slice(0, LOOKED_AT)
    .normalize("NFKC")
    .slice(0, LOOKED_AT)
    .replace(/\r\n?/g, "\n")
    .replace(UNSEEN, "")
    .replace(WEB, (_, scheme: string, place: string, more = "") => scheme + place + (/(?::\d{1,7}){1,2}$/.exec(more.slice(-16))?.[0] ?? "")) // The line and the column stay.
    .replace(SECRETS, "<token>")
    .replace(LONG, (found) => (isToken(found) ? "<token>" : found))
    .replace(IDS, "<id>")
    .replace(EMAIL, (found, domain: string, port?: string) => (port && CODE.test(domain) ? found : `<email>${port ?? ""}`))
    .replace(IPV6, (found) => (/\d/.test(found) && isAddress(found) ? "<ip>" : found))
    .replace(IPV4, "<ip>")
    .replace(HOME, "$1<user>")
    .replace(NUMBER, "<number>")
    .slice(0, most)
    .toWellFormed()
    .trim();
}

export type CleanCrash = { kind: GameCrash["kind"]; name: string | null; message: string | null; stack: string | null; version: string; platform: GameCrash["platform"]; engine: string | null;
  /** The lines of the stack without those that say the message again, also the part of it that is not kept. Never stored. */
  lines: string[];
};

/** A report as it may be stored. */
export function cleanCrash({ kind, name = "", message = "", stack = "", version, platform, engine = "" }: GameCrash): CleanCrash {
  const engineNow = maskText(engine, 200);
  const kindNow = maskText(name, 100).split(/\s/)[0]! || null; // The kind of the error. What follows it can be a sentence.
  const whole = maskText(message, LOOKED_AT);
  const stackNow = maskText(stack, CRASHES.stack).split("\n", CRASHES.lines).join("\n").trimEnd() || null;
  return {
    kind,
    name: kindNow,
    message: whole.slice(0, CRASHES.message).toWellFormed().trim() || null,
    stack: stackNow,
    lines: linesOf(stackNow, kindNow, whole),
    version,
    platform,
    engine: (engineNow.includes("<") ? "" : engineNow.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40).toWellFormed().trim()) || null,
  };
}

const trimmed = (text: string | null) => (text?.split("\n") ?? []).map((line) => line.trim()).filter(Boolean);
/** The lines of a stack that say more than the error did. JavaScript puts the whole message before the first place, and no line of it may get into a title. */
function linesOf(stack: string | null, name: string | null, message: string) {
  const said = trimmed(message);
  const [first, last, all] = [said[0], said.at(-1), new Set(said)];
  const lines = trimmed(stack);
  // A game can cut a long message and not the stack. Then the rest of the message stands there, and nobody can say where it ends.
  if (last && message.length >= CRASHES.message && lines.some((line) => line !== last && !line.endsWith(`: ${last}`) && (line.startsWith(last) || line.includes(`: ${last}`)))) return [];
  const repeats = (line: string) =>
    all.has(line) || (!!first && line.includes(`: ${first}`)) || (name !== null && (line === name || line.startsWith(`${name}:`))) || /^(?:Uncaught )?[\w.$]{0,80}(?:Error|Exception)(?::|$)/.test(line);
  return lines.filter((line) => !repeats(line));
}
/** A place in the program: `at Enemy.Move ()`, `#0 …`, `File "…"`, or a file and a line at the end. */
const isFrame = (line: string) => /^(?:at |#\d|File )/.test(line) || (/:\d{1,7}\)?$/.test(line.slice(-12)) && /[@/]/.test(line));

/** What one build changes and the next one does not: addresses, numbers and masks. */
const steady = (text: string) =>
  text
    .replace(/0x[0-9a-f]+/gi, "#")
    .replace(/\b[0-9a-f]{6,}\b/gi, (found) => (/\d/.test(found) ? "#" : found))
    .replace(/<[^<>\n]{0,40}>/g, "#")
    .replace(/\d+/g, "#");
/** What makes two reports the same crash. The line numbers of a build are not in it. */
export function sameness(crash: CleanCrash): string {
  const lines = crash.lines.map(steady).filter((line) => /\p{L}/u.test(line)).slice(0, 5);
  // Without names of functions every line is the same, and only the message tells two crashes apart.
  return JSON.stringify([crash.kind, crash.name, lines, new Set(lines).size < 2 && crash.message !== null ? steady(crash.message) : null]);
}

/** The name of the error and the top line of the stack. Never the message. Null when that is all there is. */
export function titleOf(crash: CleanCrash): string | null {
  const frame = crash.lines.find(isFrame);
  return [crash.name, frame].filter(Boolean).join(": ").slice(0, 160).toWellFormed() || null;
}
