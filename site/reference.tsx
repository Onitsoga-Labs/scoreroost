import { z } from "zod";
import { ALL_CALLS, CALLS_DOC, type By, type Call, EXAMPLE_NOW, FIELDS, APP, alwaysOf, keyOfCall } from "../worker/reference";
import { count } from "./features";
import { Code, Json, type Page, T } from "./layout";
import { slug, terminal } from "./pages";

type Schema = z.core.JSONSchema.BaseSchema;
export const jsonOf = (schema: z.ZodType) => {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  return json as Schema;
};

/** The items of a list. One that can also be null keeps them one step deeper. */
export const itemsOf = (schema: Schema) => (schema.items ?? (schema.anyOf as Schema[] | undefined)?.find(({ items }) => items)?.items) as Schema | undefined;

export type Field = { name: string; schema: Schema; required: boolean; about: string };
/** The inputs of one object, with what each means. A list of objects brings its own fields, as `scores.board`. */
export function fieldsOf(call: Call, object: Schema, before = ""): Field[] {
  return Object.entries((object.properties ?? {}) as Record<string, Schema>).flatMap(([key, schema]) => {
    const name = `${before}${key}`;
    const about = call.notes?.[name] ?? call.notes?.[key] ?? FIELDS[key];
    if (!about) throw new Error(`No words for ${name} of ${call.id}.`);
    const items = itemsOf(schema);
    return [{ name, schema, required: !!object.required?.includes(key), about }, ...(items?.properties ? fieldsOf(call, items, `${name}.`) : [])];
  });
}

const code = (values: readonly unknown[]) => values.map((value) => `\`${value}\``).join(", ");

/** A schema in a few words. Every number and value comes from the schema itself. */
export function typeOf(schema: Schema): string {
  // A condition is a list or an object that has its own table: Fields links to it.
  if (schema.title === "condition") return "condition";
  if (schema.const !== undefined) return `\`${schema.const}\``;
  if (schema.anyOf) return (schema.anyOf as Schema[]).map(typeOf).join(" or ");
  if (schema.enum) return `one of ${code(schema.enum)}`;
  if (schema.type === "null") return "`null`";
  if (schema.type === "boolean") return "boolean";
  if (schema.type === "integer") {
    const { minimum, maximum } = schema;
    if (maximum === undefined || Math.abs(maximum) >= 1e15) return "whole number";
    return `whole number from ${count(minimum!)} to ${count(maximum)}`;
  }
  if (schema.type === "number") return "number";
  if (schema.type === "array") {
    const items = schema.items as Schema;
    return `list of ${schema.maxItems ? `${count(schema.minItems ?? 0)} to ${count(schema.maxItems)} ` : ""}${items.properties || items.oneOf || items.anyOf?.some(({ properties }) => properties) ? "objects" : items.enum ? `of ${code(items.enum)}` : items.type === "integer" ? "whole numbers" : items.pattern ? "ids" : "strings"}`;
  }
  if (schema.type === "object") return schema.properties ? `object with ${code(Object.keys(schema.properties))}` : "object of small values";
  if (schema.format === "date") return "date, as `2026-12-22`";
  if (schema.format === "date-time") return "time, as `2026-12-22T18:30:00Z`";
  if (schema.maxLength) return `string of up to ${schema.maxLength} characters`;
  const coded = schema.pattern && /^\^\[(.+)\]\{1,(\d+)\}\$$/.exec(schema.pattern);
  // The signs stay on one line: a no-break space holds them together.
  if (coded) return `code of 1 to ${coded[2]}: letters, numbers and\u00a0${[...coded[1]!.replace("A-Za-z0-9", "").replaceAll("\\", "")].join("\u00a0")}`;
  return "string";
}

export const BY: Record<By, string> = { secret: "secret key", public: "public key", player: "player token", guest: "player secret", copy: "export key", ticket: "ticket" };
/** A board can be read without a token. The other reads of a page are about one player, and need one. */
export const needsToken = ({ by, path }: Call) => by.includes("player") && !path.includes("/boards/");
const who = (call: Call) =>
  call.by.includes("ticket") ? "Needs a ticket" : call.by.includes("copy") ? "Needs a studio's export key" : needsToken(call) ? `Needs a public key and a player token${call.by.includes("guest") ? " or the player secret" : ""}` : call.by.includes("guest") ? "Needs a public key and the player secret" : call.by.includes("player") ? "Needs a public key, plus a player token to get the player's own place" : call.by.includes("public") ? "Needs a public key" : `Needs ${keyOfCall(call)}`;

/** The example of a file of JSON lines. */
export const linesOf = ({ example }: Call) => (example.answer as object[]).map((line) => JSON.stringify(line)).join("\n");

/** A call for a terminal, with the example data. */
export function curl(call: Call) {
  const { params = {}, query = {}, headers = {}, body } = call.example;
  const path = call.path.replace(/:(\w+)/g, (_, name) => (name === "key" && call.path.startsWith("/v1/public/") ? "PUBLIC_KEY" : params[name]!));
  const search = new URLSearchParams(Object.entries(query).map(([name, value]) => [name, String(value)])).toString().replaceAll("%3A", ":");
  if (call.socket) return `new WebSocket("${APP.replace("http", "ws")}${path}", ["scoreroost", ${call.by.includes("ticket") ? "TICKET" : "PLAYER_TOKEN"}]);`;
  const sent = [
    ...(call.by.includes("secret") ? ["Authorization: Bearer $SCOREROOST_KEY"] : []),
    ...(call.by.includes("copy") ? ["Authorization: Bearer $SCOREROOST_COPY_KEY"] : []),
    ...(call.by.includes("player") ? ["Authorization: Bearer $PLAYER_TOKEN"] : []),
    ...(call.by.includes("guest") && !call.by.includes("player") ? ["Authorization: Bearer $PLAYER_SECRET"] : []),
    ...(body ? ["Content-Type: application/json"] : call.file ? ["Content-Type: text/javascript"] : []),
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
  ];
  return terminal({ method: call.method, url: `${APP}${path}${search && `?${search}`}`, headers: sent, body, file: call.file && "rules.js" });
}

/** The words of `typeOf`, with a link where a type has a table of its own. */
function Type({ schema }: { schema: Schema }) {
  const words = typeOf(schema);
  if (!words.startsWith("condition")) return <T>{words}</T>;
  return (
    <>
      <a href="/docs/rules#conditions">condition</a>
      <T>{words.slice("condition".length)}</T>
    </>
  );
}

/** Every field of one input, from its schema. `before` finds the words of a part, such as `streaks.`, and is not printed. */
export const Fields = ({ call, schema, before = "" }: { call: Call; schema: z.ZodType; before?: string }) => (
  <dl className="fields">
    {fieldsOf(call, jsonOf(schema), before).map(({ name, schema, required, about }) => (
      <div key={name}>
        <dt>
          <code>{name.slice(before.length)}</code>
          <span>
            <Type schema={schema} />
            {required ? ", required" : ""}
            {schema.default !== undefined && schema.default !== null && typeof schema.default !== "object" && (
              <>
                , default <code>{String(schema.default)}</code>
              </>
            )}
          </span>
        </dt>
        <dd>
          <T>{about}</T>
        </dd>
      </div>
    ))}
  </dl>
);

function Inputs({ call, title, schema }: { call: Call; title: string; schema: z.ZodType | undefined }) {
  if (!schema) return null;
  return (
    <>
      <h4>{title}</h4>
      <Fields call={call} schema={schema} />
    </>
  );
}

const Codes = ({ of }: { of: readonly string[] }) => (
  <>
    {of.map((reason, i) => (
      <span key={reason}>
        {i > 0 && ", "}
        <a href={`/docs/errors#${reason}`}>
          <code>{reason}</code>
        </a>
      </span>
    ))}
  </>
);

function One({ call }: { call: Call }) {
  return (
    <section className="call" aria-labelledby={call.id}>
      <h3 id={call.id}>{call.title}</h3>
      <p className="route">
        <code>
          <b>{call.method}</b> {call.path}
        </code>
      </p>
      <p>
        <T>{call.does}</T>
      </p>
      <p className="quiet">
        {who(call)}.{call.maxKb ? ` The body can be up to ${call.maxKb} KB.` : ""}
      </p>
      <div className="shows">
        <Code what="Request" said>{curl(call)}</Code>
        {call.lines ? <Code what="Response, some of its lines">{linesOf(call)}</Code> : call.example.answer === null ? <p>The response is status 204, with no body.</p> : <Json what={call.socket ? "First message" : "Response"}>{call.example.answer}</Json>}
      </div>
      <Inputs call={call} title="Path parameters" schema={call.params} />
      <Inputs call={call} title="Headers" schema={call.headers} />
      <Inputs call={call} title="Query parameters" schema={call.query} />
      <Inputs call={call} title="Request body" schema={call.body} />
      {call.reasons.length > 0 && (
        <p>
          Errors: <Codes of={call.reasons} />.
        </p>
      )}
      {call.boardReasons && (
        <p>
          Errors for a single board, while the other boards still count: <Codes of={call.boardReasons} />.
        </p>
      )}
    </section>
  );
}

const always = (by: "secret" | "public" | "copy") => alwaysOf(ALL_CALLS.find((call) => call.by.includes(by))!);

const Intro = () => (
  <>
    <p>
      Every call starts with the address of <a href="/docs/your-own-copy">your own copy</a>, written here as <code>{APP}/v1</code>. Use https, and send and expect JSON. A request with a field that isn't listed for the call is refused.
    </p>
    <p>
      Send a secret key as <code>Authorization: Bearer $SCOREROOST_KEY</code>. A public key is part of the address. The player secret, which a game keeps for a guest or a signed-in player, is sent the same way as a secret key.
    </p>
    <p>
      Any call with a secret key can also return <Codes of={always("secret").filter((reason) => !reason.startsWith("key_only"))} />. <a href="/docs#keys">A key for sending or for reading</a> gets <Codes of={["key_only_sends", "key_only_reads"]} /> from a call it doesn't open. Each call here says which key it needs.
    </p>
    <p>
      Any call with a public key can also return <Codes of={always("public")} />.
    </p>
    <p>
      Near a <a href="/docs/limits#day">spending limit</a>, reads can return <Codes of={["over_budget"]} /> too, sooner than events from your server do.
    </p>
    <p>
      <a href="/docs/your-data#weekly">An export key</a> only fetches the studio export, and that call can also return <Codes of={always("copy")} />.
    </p>
    <p className="quiet">
      The examples use made-up data from <code>{EXAMPLE_NOW.slice(0, 10)}</code>. Send the time of your own result, because one older than 7 days is refused.
    </p>
  </>
);
const Group = ({ title, calls }: (typeof CALLS_DOC)[number]) => (
  <div>
    <h2>{title}</h2>
    {calls.map((call) => (
      <One key={call.id} call={call} />
    ))}
  </div>
);

/** Each group of calls on its own, for the Markdown files that an agent reads in one go. `path` has no page of HTML. */
export const groups = CALLS_DOC.map(({ title, calls }) => ({
  path: `/docs/reference/${slug(title)}`,
  title,
  calls,
  body: (
    <>
      <h1>API reference</h1>
      <Intro />
      <Group title={title} calls={calls} />
    </>
  ),
}));

export const reference: Page = {
  path: "/docs/reference",
  nav: "API reference",
  title: "Leaderboard API reference | ScoreRoost docs",
  description: "Every endpoint of the leaderboard and gamification API, with its parameters, an example request and response, and the errors it can return.",
  body: (
    <>
      <h1>Leaderboard API reference</h1>
      <p>Look up any call here: what it does, its parameters, an example request and response, and the errors it can return.</p>
      <Intro />
      <p>
        Each group of calls is also available as a Markdown file, listed in <a href="/llms.txt">llms.txt</a>.
      </p>
      <nav className="contents" aria-label="Calls">
        {CALLS_DOC.map(({ title, calls }) => (
          <div key={title}>
            <p>
              <b>{title}</b>
            </p>
            <ul>
              {calls.map(({ id, title }) => (
                <li key={id}>
                  <a href={`#${id}`}>{title}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      {CALLS_DOC.map((group) => (
        <Group key={group.title} {...group} />
      ))}
    </>
  ),
};
