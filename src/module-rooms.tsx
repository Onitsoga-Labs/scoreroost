import { useRef, useState } from "react";
import { Link } from "react-router";
import type { ModuleLine, ModuleRoomKindLine, ModuleRooms, Rewards, RulesModule, Webhooks } from "../worker/contract";
import { MODULE, MODULE_ROOMS } from "../worker/numbers";
import { Words, useApp } from "./app";
import { type Problem, api, useAct, useData } from "./api";
import { mayRooms, useNamed, useOnOff, whyNoRooms } from "./live-rooms";
import { CheckFirst, Need } from "./privacy";
import { Ask, Button, Figure, Go, Loaded, Part, Pick, State, When, Wrong, count, useTell, useWayTo } from "./ui";
import { advice } from "./webhook-health";
import { whatFailed } from "./what-failed";

/* The developer's module on the page Rooms: the upload, and the rooms that the module runs alone (worker/module-room.ts). Their kinds are made in room-forms.tsx. */

type Read<T> = { data?: T; problem?: Problem; reload: () => Promise<void> };

const MINUTE = 60_000;
const RESULTS = "room.result";

export function ModuleParts({ setup, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  const { at } = useApp();
  const kinds = setup.module_rooms;
  const module = useData<RulesModule>(`${at}/rules-module`);
  const numbers = useData<ModuleRooms>(kinds.length ? `${at}/module-rooms` : null, MINUTE);
  const judges = setup.rooms.some(({ referee, off }) => referee === "rules" && !off);
  useWayTo("rules", "module-rooms");
  return (
    <>
      {(judges || kinds.length > 0 || module.data?.module) && <YourModule data={module} open={numbers.data?.open ?? 0} />}
      <RoomsOfModule kinds={kinds} module={module} numbers={numbers} live={setup.rooms.length > 0} reload={reload} />
    </>
  );
}

/** Takes a file. `older`: what the module rooms that are open do. */
function Upload({ label, older, reload }: { label: string; older?: "keep" | "follow"; reload: () => Promise<void> }) {
  const { at } = useApp();
  const tell = useTell();
  const input = useRef<HTMLInputElement>(null);
  const send = useAct(async (file: File) => {
    if (file.size > MODULE.bytes.code) throw { code: "too_large", message: "This file is larger than 1 MB. Leave out what the module doesn't need." } satisfies Problem;
    const { result, module } = await api<{ result: "same" | "saved"; module: ModuleLine }>(`${at}/rules-module${older === "follow" ? "?older=follow" : ""}`, { method: "PUT", body: file });
    await reload();
    const said = ["The module is uploaded.", module.can.judge && "It judges each match that starts from now on.", module.can.room && (older === "follow" ? "Open module rooms move to it." : "New module rooms use it.")];
    tell(result === "same" ? "This version is here already." : said.filter(Boolean).join(" "));
  });
  return (
    <div className="stack tight">
      <div>
        <Button icon="upload-simple" {...send.button} onClick={() => input.current!.click()}>{label}</Button>
        <input ref={input} type="file" accept=".js,.mjs,text/javascript" hidden onChange={(e) => (e.target.files?.[0] && void send.act(e.target.files[0]), (e.target.value = ""))} />
      </div>
      {send.problem && <Wrong>{send.problem.message}</Wrong>}
    </div>
  );
}

/** The file of the developer: what it can do, its last bad answer in a match, and a new version. */
function YourModule({ data, open }: { data: Read<RulesModule>; open: number }) {
  const { app, at } = useApp();
  const tell = useTell();
  const [older, setOlder] = useState<"keep" | "follow">("keep");
  const [asked, setAsked] = useState(false);
  const remove = useAct(async () => {
    await api(`${at}/rules-module`, { method: "DELETE" });
    await data.reload();
    setAsked(false);
    tell("The module is removed.");
  });
  return (
    <Part sign="rulesModule" title="Your module" id="rules" side={<a href="/docs/match-rules#module">How to write a module</a>}>
      <p className="quiet">One JavaScript file of yours that runs in this copy, so your game needs no server for it. With a default export it judges moves instead of your webhook, and with a function <code>room</code> it runs module rooms. So far this has only run in our own tests.</p>
      <Loaded from={data} height="6rem">
        {({ possible, module }) => (
          <>
            {!possible && <p><State is={module ? "warn" : "none"} icon={module ? undefined : "minus-circle"}>{module ? "This copy can't run your module" : "Not turned on"}</State> It needs Cloudflare's Workers Paid plan and a line in the settings of this copy. <a href="/docs/match-rules#module">How to turn it on</a>{module && " Until then, it judges no match and runs no room."}</p>}
            {module && (
              <dl className="facts small-facts">
                <div><dt>Version</dt><dd className="mono">{module.hash.slice(0, 8)}</dd></div>
                <div><dt>Uploaded</dt><dd><When time={module.uploaded_at} /></dd></div>
                <div><dt>Size</dt><dd>{count(Math.ceil(module.bytes / 1024))} KB</dd></div>
                <div><dt>Judges moves</dt><dd>{module.can.judge ? "yes" : "no"}</dd></div>
                <div><dt>Runs rooms</dt><dd>{module.can.room ? "yes" : "no"}</dd></div>
                <div><dt>Rules version</dt><dd className="mono long">{module.can.rules ?? "none"}</dd></div>
              </dl>
            )}
            {module?.fault && (
              <div className="stack tight">
                <State is="warn">An answer in a match failed</State>
                <p className="small">{whatFailed(module.fault, "module")}</p>
                <p className="quiet small">That was <When time={module.fault.at} />. We don't keep what was in an answer. Play the match on your computer to find it.</p>
              </div>
            )}
            {mayRooms(app) ? (
              <>
                {possible && (module?.can.room || open > 0) && (
                  <Pick
                    label="Module rooms that are open when you upload"
                    value={older}
                    onChange={setOlder}
                    options={[
                      { value: "keep", label: "Keep their version", about: "They finish with the version they started with." },
                      { value: "follow", label: "Move to the new one", about: "Pages with other rules get your close code for old pages. A match the new file can't go on with ends without a result." },
                    ]}
                  />
                )}
                <div className="row">
                  {possible && <Upload label={module ? "Upload a new version" : "Upload a module"} older={older} reload={data.reload} />}
                  {module && app.may.clear && <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Remove</Button>}
                </div>
              </>
            ) : (
              <p className="quiet small">{whyNoRooms(app)}</p>
            )}
            {module && <p className="quiet small">Matches that are being played keep the version they started with. The code can't be shown here again, so keep your own copy.</p>}
          </>
        )}
      </Loaded>
      {asked && (
        <Ask sign="delete" title="Remove the module?" yes="Remove the module" busy={remove.busy} problem={remove.problem} onYes={() => remove.act()} onNo={() => (setAsked(false), remove.clear())}>
          <p>New matches ask your webhook again. Without one that judges the moves, no match of those room kinds can start. No new module room opens. Matches and rooms that are open keep the module until they end.</p>
        </Ask>
      )}
    </Part>
  );
}

/** What last went wrong: with a result on its way to the developer's server, or with the module in a room. */
function faultWords({ because }: { because: string }) {
  if (because === "no_webhook") return <>No webhook takes the results. Give one the event <code>{RESULTS}</code>, and turn it on.</>;
  const [, answer] = /^webhook_(no_answer|\d+)$/.exec(because) ?? [];
  if (answer) return `We sent a result to your webhook. ${advice(Number(answer) || null)}`;
  const field = ({ state: `It was missing or larger than ${MODULE.bytes.state / 1024} KB.`, send: "Give pairs of a player and what they get.", close: "Give pairs of a player and a code: 1000, or from 3000 to 4999.", timer: "Give a number of milliseconds, or null for no timer." } as Record<string, string>)[because.split(".")[0]!];
  return field ? <>The field <code>{because}</code> didn't fit. {field}</> : whatFailed({ because }, "module");
}

function RoomsOfModule({ kinds, module, numbers, live, reload }: { kinds: ModuleRoomKindLine[]; module: Read<RulesModule>; numbers: Read<ModuleRooms>; live: boolean; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const may = mayRooms(app);
  const beside = useOnOff("module_rooms", reload);
  const hooks = useData<Webhooks>(kinds.length ? `${at}/webhooks` : null);
  const webhooks = <Link to={`/app/${app.id}/keys#webhooks`}>Go to the webhooks</Link>;
  const add = may && kinds.length < MODULE_ROOMS.kinds && <Go to="+new?module" icon="plus">New module room kind</Go>;
  const on = kinds.some(({ off }) => !off);
  const found = module.data;
  return (
    <Part sign="room" title="Rooms your module runs" id="module-rooms" side={<a href="/docs/module-rooms">How module rooms work</a>}>
      {!kinds.length ? (
        <>
          <p className="quiet">In a module room your module decides who gets what and when a match is over, and we tell players nothing on our own. First you need a module with a function <code>room</code>, a webhook with the event <code>{RESULTS}</code> and Cloudflare's Workers Paid plan.</p>
          {may ? (
            <div className="row">
              {add}
              {found?.possible && !found.module && <Upload label="Upload a module" reload={module.reload} />}
            </div>
          ) : (
            <p className="quiet small">{whyNoRooms(app)}</p>
          )}
        </>
      ) : (
        <>
          <p className="quiet">Your module decides everything in these rooms, and we tell players nothing on our own. Your server opens each room and makes a ticket for each player. So far this has only run in our own tests, so play whole matches before you release.</p>
          {on && found && !found.module?.can.room && <p><State is="warn">No module runs rooms yet</State> Upload one with a function <code>room</code>. Until then no room opens.</p>}
          {on && hooks.data && !hooks.data.webhooks.some(({ events, off }) => !off && events.includes(RESULTS)) && <p><State is="warn">No webhook takes results</State> Give one the event <code>{RESULTS}</code>. Until then no room opens. {webhooks}</p>}
          <Loaded from={numbers} height="6rem">
            {({ open, results, fault }) => (
              <>
                <dl className="facts">
                  <div><dt>Open now</dt><dd><Figure n={open} /></dd></div>
                  <div><dt>Results waiting</dt><dd><Figure n={results.waiting} /></dd></div>
                  {results.since && <div><dt>Oldest waits since</dt><dd><When time={results.since} /></dd></div>}
                </dl>
                {results.waiting > 0 && <p className="quiet small">Your server hasn't taken these yet. We send each one again for {MODULE_ROOMS.owed} days, and then it's deleted. {webhooks}</p>}
                {fault && (
                  <div className="stack tight">
                    <State is="warn">The last fault</State>
                    <p className="small">{faultWords(fault)}</p>
                    <p className="quiet small">That was <When time={fault.at} />.</p>
                  </div>
                )}
              </>
            )}
          </Loaded>
          <ul className="holds">{kinds.map((one) => <KindLine key={one.key} one={one} beside={may ? beside(one) : undefined} />)}</ul>
          <Need of="module_rooms" />
          {!live && <CheckFirst of="rooms" />}
          {add && <div>{add}</div>}
          <p className="quiet small">{kinds.length} of {MODULE_ROOMS.kinds} module room kinds. A kind can't be deleted, only turned off. {!may && whyNoRooms(app)}</p>
        </>
      )}
    </Part>
  );
}

function KindLine({ one, beside }: { one: ModuleRoomKindLine; beside?: ReturnType<ReturnType<typeof useOnOff>> }) {
  return (
    <li {...useNamed(`module-room-${one.key}`)}>
      <div className="stack tight">
        <h3 className="long">{one.title} <code className="quiet">{one.key}</code></h3>
        <p className="quiet small long"><Words>{one.reads}</Words></p>
        {one.place === "near" && <State is="none" icon="globe">near its players</State>}
        {!beside && one.off && <State is="none" icon="minus-circle">off</State>}
        {beside?.wrong}
      </div>
      {beside && <div className="row">{beside.turn}<Go to={`${one.key}?module`}>Change<span className="sr"> {one.title}</span></Go></div>}
    </li>
  );
}
