import { type ReactNode, useState } from "react";
import type { Account, CopyKeyLine } from "../worker/contract";
import { COPIES_A_DAY, MOST_COPY_KEYS } from "../worker/plan-words";
import { api, useAct, useData } from "./api";
import { KeyHint, makeKey } from "./make-key";
import { useStudio } from "./shell";
import { Ask, Button, Code, Fresh, Loaded, Part, SignInAgain, When, Wrong } from "./ui";

/** A download that asks for the sign-in first. A file with every player needs a sign-in of the last 10 minutes, so the server refuses an older one. The file comes as a download, so a refusal leaves the app open. */
export function ExportButton({ href, children }: { href: string; children: ReactNode }) {
  const [old, setOld] = useState(false);
  const fetch = useAct(async () => {
    const { fresh } = await api<Account>("/api/account");
    setOld(!fresh);
    if (fresh && href.endsWith("/export")) await api(`${href}?check=1`); // Any other refusal shows here too, and not in a file.
    if (fresh) Object.assign(document.createElement("a"), { href, download: "" }).click();
    return fresh;
  }, (started) => (started ? "Your export is downloading." : undefined));
  if (old) return <div className="stack tight" role="alert"><SignInAgain /></div>;
  return (
    <>
      <Button icon="download-simple" busy={fetch.busy} onClick={fetch.act}>{children}</Button>
      {fetch.problem && <Wrong>{fetch.problem.message}</Wrong>}
    </>
  );
}

/** Everything in the studio as one file, and the keys that fetch it without a person. */
export function TakeWithYou({ at }: { at: string }) {
  return (
    <>
      <Part sign="export" title="Take your data with you">
        <p className="quiet">One file with every app of the studio, its boards, players and entries, as lines of JSON. It holds your player ids, so keep it safe.</p>
        <div className="row">
          <ExportButton href={`${at}/export`}>Export the studio</ExportButton>
          <a href="/docs/your-data">What is in the file</a>
        </div>
      </Part>
      <CopyKeys at={at} />
    </>
  );
}

function CopyKeys({ at }: { at: string }) {
  const { may } = useStudio().studio!;
  const from = useData<{ keys: CopyKeyLine[] }>(`${at}/copy-keys`);
  const [made, setMade] = useState<string>(); // Only here, and only until the person has it.
  const [asked, setAsked] = useState<CopyKeyLine>();
  const make = useAct(async () => {
    const { key, prefix, hash } = await makeKey("ck");
    await api(`${at}/copy-keys`, { method: "POST", body: { prefix, hash } });
    setMade(key);
    from.reload();
  }, "The export key is made. Copy it now, because we can't show it again.");
  const stop = useAct(async ({ prefix }: CopyKeyLine) => {
    await api(`${at}/copy-keys/revoke`, { method: "POST", body: { prefix } });
    await from.reload();
    setAsked(undefined);
  }, "The export key is stopped. Whatever used it is refused now.");
  return (
    <Part sign="key" title="Export keys">
      <p className="quiet">With an export key, a script can download this same file without signing in, up to {COPIES_A_DAY} times a day. It opens nothing else. A studio can have up to {MOST_COPY_KEYS}, and they stop working when it gets another owner.</p>
      {made && (
        <Fresh title="Copy the export key now" onDone={() => setMade(undefined)}>
          <p>We keep its first 12 characters and a hash, so nobody can show it again. Whoever has it can fetch all your players, so keep it like a password.</p>
          <Code what="the export key" wrap>{made}</Code>
        </Fresh>
      )}
      <Loaded from={from} height="4rem">
        {({ keys }) => (
          <>
            {keys.length ? (
              <ul className="holds">
                {keys.map((key) => (
                  <li key={key.prefix}>
                    <div className="stack tight">
                      <h3><code>{key.prefix}</code></h3>
                      <p className="quiet small">Made <When time={key.created} />, last used <When time={key.last_used} /></p>
                      <KeyHint of={key} />
                    </div>
                    <Button kind="danger" aria-label={`Stop the export key ${key.prefix}`} onClick={() => setAsked(key)}>Stop</Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="quiet">No export key yet.{!may.own && " Only the owner can make one."}</p>
            )}
            {may.own && may.manage && !made && (keys.length < MOST_COPY_KEYS ? <div><Button icon="key" {...make.button} onClick={make.act}>Make an export key</Button></div> : <p className="quiet">You have {MOST_COPY_KEYS}, and that is the limit. Stop one to make a new one.</p>)}
          </>
        )}
      </Loaded>
      {make.problem && (make.problem.code === "sign_in_again" ? <div className="stack" role="alert"><SignInAgain /></div> : <Wrong>{make.problem.message}</Wrong>)}
      {asked && (
        <Ask sign="stop" title="Stop this export key?" yes="Stop the key" busy={stop.busy} problem={stop.problem} onYes={() => stop.act(asked)} onNo={() => (setAsked(undefined), stop.clear())}>
          <p>Whatever uses it is refused from its next request on. A stopped key cannot start again.</p>
          <p className="quiet">It starts with <code>{asked.prefix}</code>. Last used: <When time={asked.last_used} />.</p>
        </Ask>
      )}
    </Part>
  );
}
