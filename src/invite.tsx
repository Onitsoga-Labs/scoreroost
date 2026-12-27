import { type ReactNode, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { Door, InviteInfo, Me } from "../worker/contract";
import { REASONS } from "../worker/reasons";
import { api, isProblem, useAct, useData } from "./api";
import { Gate, OPEN, RunBy } from "./gate";
import { ROLES } from "./people";
import { signOut } from "./shell";
import { atStudio } from "./studios";
import { Button, Go, Loaded, Sign, Trouble, When, Wrong, focusIt } from "./ui";

/* The code of an invite waits here while the person signs in. It is the only thing that we put into browser storage, and test/browser.test.ts keeps it so. */
const KEPT = "invite";
export const keptInvite = () => sessionStorage.getItem(KEPT);
const forget = () => sessionStorage.removeItem(KEPT);

/** The code stands after the #, which a browser never sends. It leaves the address bar before anything else happens. */
export function Invite() {
  const { hash } = useLocation();
  const go = useNavigate();
  const [code, setCode] = useState(keptInvite);
  const [joined, setJoined] = useState<string>(); // The id of the studio.
  useEffect(() => void (document.title = "Your invite | ScoreRoost"), []);
  useEffect(() => {
    if (hash.length < 2) return;
    sessionStorage.setItem(KEPT, hash.slice(1));
    setCode(hash.slice(1));
    go("/invite", { replace: true });
  }, [hash, go]);
  return (
    <Gate open={joined ? OPEN : 0} long={!!code}>
      {hash.length > 1 ? null : code ? (
        <Answer key={code} code={code} joined={joined} onJoined={setJoined} />
      ) : (
        <Says title="This address holds no invite">
          <p className="quiet">Open the whole link that you got. If you accepted it already, the studio is with your apps.</p>
        </Says>
      )}
    </Gate>
  );
}

/** One thing to know, and the way on. `studio`: the one that the person is in now. */
const Says = ({ title, action, studio, children }: { title: string; action?: ReactNode; studio?: string; children?: ReactNode }) => (
  <>
    <h1 ref={focusIt} tabIndex={-1}>{title}</h1>
    {children}
    <div className="row">
      {action}
      <Go to={studio ? atStudio(studio) : "/app"} kind={action ? "plain" : "main"}>{studio ? "Go to the studio" : "Go to your apps"}</Go>
    </div>
  </>
);

/** Ends this session, so that somebody can sign in with another address. Cloudflare would name the same person again, so its sign-in ends too. It is sure to send people back to the address that it guards, and to no other. */
export const signInAsOther = (team?: string | null) => signOut(team ? `https://${team}/cdn-cgi/access/logout?returnTo=${encodeURIComponent(`${location.origin}/auth/cloudflare?next=/invite`)}` : "/signin?next=/invite");

function Answer({ code, joined, onJoined }: { code: string; joined?: string; onJoined: (studio: string) => void }) {
  const go = useNavigate();
  const [invite, setInvite] = useState<InviteInfo>();
  const me = useData<Me>("/api/me");
  /** An invite that is used or gone has no more use for its code. */
  const ask = async <T,>(path: string) => {
    try {
      return await api<T>(path, { method: "POST", body: { code } });
    } catch (problem) {
      if (isProblem(problem) && ["no_invite", "already_here"].includes(problem.code)) forget();
      throw problem;
    }
  };
  const look = useAct(async () => setInvite(await ask<InviteInfo>("/api/people/invite")));
  const accept = useAct(async () => {
    const { workspace } = await ask<{ workspace: string }>("/api/people/invite/accept");
    forget();
    onJoined(workspace);
  });
  const door = useData<Door>("/api/door").data;
  const team = door?.cloudflare?.team;
  const change = useAct(() => signInAsOther(team));
  useEffect(() => void look.act(), []);

  if (joined)
    return (
      <Says title={`You are in ${invite!.workspace}`} studio={joined}>
        <p className="quiet">Your role is {ROLES[invite!.role].label.toLowerCase()}.</p>
      </Says>
    );
  const problem = accept.problem ?? look.problem;
  switch (problem?.code) {
    case "no_invite":
      return (
        <Says title="This invite no longer works">
          <p className="quiet">{REASONS.no_invite} If you accepted it already, the studio is with your apps.</p>
        </Says>
      );
    case "already_here":
      return (
        <Says title="You are in this studio already">
          <p className="quiet">Its apps are in your list.</p>
        </Says>
      );
    case "other_address":
      return (
        <>
          <Says title="This invite is for another address" action={<Button kind="main" busy={change.busy} onClick={change.act}>Sign in with that address</Button>}>
            <p className="quiet">{me.data && <>You are signed in as <span className="mono long">{me.data.email}</span>. </>}Sign in with the address that the invite was made for, or ask for a new invite.</p>
            {change.problem && <Wrong>{change.problem.message}</Wrong>}
          </Says>
          {team && <p className="quiet">Do you come back as the same person? Then Cloudflare's own login still knows you. Sign out at <a href="https://dash.cloudflare.com/">dash.cloudflare.com</a>, or choose the code by email on Cloudflare's page.</p>}
        </>
      );
  }
  if (!invite)
    // Signed out: the browser is on its way to the sign-in page, and comes back here after it.
    return <Loaded from={{ data: undefined as InviteInfo | undefined, problem: problem?.code === "signed_out" ? undefined : problem, reload: look.act }} height="22rem">{() => null}</Loaded>;
  const { label, about } = ROLES[invite.role];
  return (
    <>
      <h1>Join {invite.workspace}?</h1>
      <dl className="asks">
        <div>
          <dt><Sign of="player" />Who invites you</dt>
          <dd className="mono">{invite.by}</dd>
        </div>
        <div>
          <dt><Sign of={invite.role} />Your role</dt>
          <dd>{label}. <span className="quiet">{about}</span></dd>
        </div>
        <div>
          <dt><Sign of="email" />You are</dt>
          <dd className="mono">{me.data?.email}</dd>
        </div>
        <div>
          <dt><Sign of="clock" />The invite ends</dt>
          <dd><When time={invite.expires} /></dd>
        </div>
      </dl>
      <p>The owner and the admins of the studio see your email address. You can leave it at any time.</p>
      <RunBy by={door?.run_by} />
      {problem && <Trouble problem={problem} />}
      <div className="row">
        <Button kind="main" busy={accept.busy} onClick={accept.act}>Join the studio</Button>
        <Button kind="plain" onClick={() => (forget(), go("/app"))}>Not now</Button>
      </div>
    </>
  );
}
