import { Link } from "react-router";
import { birdName } from "../worker/bird-name";
import type { BoardLine, Rewards, TeamInfo, TeamList, TeamTop } from "../worker/contract";
import { EMPTY_TEAM_DAYS } from "../worker/end-dates";
import { formatScore } from "../worker/app-object/format";
import { useApp } from "./app";
import { api, useData } from "./api";
import { useHashId } from "./boards";
import { SECRET_REFUSED } from "./find";
import { teamAt } from "./player-place";
import { Beside, PublicName } from "./players";
import { usePaged, usePost } from "./shared";
import { Empty, Figure, Go, Id, Loaded, Named, Page, Part, Stage, State, Trouble, When, Wrong, count } from "./ui";

const people = (n: number) => `${count(n)} ${n === 1 ? "member" : "members"}`;

/** The teams of one board, in the period that the board shows. A further page stops the reading, so that no line jumps. */
export function TeamsOfBoard({ board, base, period }: { board: BoardLine; base: string; period?: string }) {
  const { app } = useApp();
  const pages = usePaged<TeamTop, TeamTop["list"][number], HTMLTableSectionElement>((from) => `${base}/teams?${new URLSearchParams({ ...(period && { period }), ...(from && { from }) })}`, ({ list }) => list, ({ team }) => team, 10_000);
  return (
    <Part sign="team" title="Teams">
      <Loaded from={pages.first} height="10rem">
        {(data) => {
          const list = pages.list(data);
          if (!list.length) return <p className="quiet">No team has a score here yet. A team gets one when a member sends a result.</p>;
          return (
            <>
              <table className="table teams">
                <caption className="sr">Teams of {board.title}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="n">Place</th>
                    <th scope="col">Team</th>
                    <th scope="col" className="n">Members</th>
                    <th scope="col" className="n">Score</th>
                  </tr>
                </thead>
                <tbody ref={pages.rows}>
                  {list.map((line) => (
                    <tr key={line.team}>
                      <td data-name="Place" className="n"><Figure n={line.place} /></td>
                      <td data-name="Team" className="who">
                        <span className="row">
                          <Link className="whole mono" to={teamAt(app.id, line.team)}>{line.team}</Link>
                          {line.name && <Named name={line.name} tag={line.tag} label={line.label} />}
                        </span>
                      </td>
                      <td data-name="Members" className="n">{count(line.members)}</td>
                      <td data-name="Score" className="n"><Figure n={line.score} text={formatScore(line.score, board.shown)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pages.foot(data)}
            </>
          );
        }}
      </Loaded>
    </Part>
  );
}

/** All teams of the app, or the one whose id stands in the address. */
export function Teams() {
  const { app } = useApp();
  const { id, refused } = useHashId();
  return (
    <Page
      title="Teams"
      about={!id && "Your server makes the teams and says who is in one. A board can rank them beside the players, and they can earn achievements together."}
      action={id && <Go to={`/app/${app.id}/players/teams`} icon="arrow-left">All teams</Go>}
    >
      {refused && <Wrong>{SECRET_REFUSED}</Wrong>}
      {id ? <Team key={id} id={id} /> : <Beside now="teams"><Every /></Beside>}
    </Page>
  );
}

function Every() {
  const { app, at } = useApp();
  const pages = usePaged((from) => `${at}/teams${from ? `?${new URLSearchParams({ from })}` : ""}`, ({ teams }: TeamList) => teams, ({ team }) => team);
  const setup = useData<Rewards>(`${at}/setup`).data; // The empty list says whether teams are on.
  return (
    <Loaded from={pages.first} height="18rem">
      {(data) => {
        const teams = pages.list(data);
        if (!teams.length)
          return (
            <Empty sign="team" title="No team yet">
              {setup &&
                (setup.teams ? (
                  <p className="quiet">Teams are on. Your server makes the first one with a call. To rank teams on a board, turn on “Rank teams too” in its settings. <Link to={`/app/${app.id}/boards`}>Go to the boards</Link></p>
                ) : app.may.manage ? (
                  <p className="quiet">Teams are off. <Link to={`/app/${app.id}/settings/players#teams`}>Turn them on in the settings</Link>, then your server can make the first one.</p>
                ) : (
                  <p className="quiet">Teams are off. An owner or an admin of {app.workspace.name} can turn them on in the settings.</p>
                ))}
              <p><a href="/docs/teams">How teams work</a></p>
            </Empty>
          );
        return (
          <>
            <ul className="holds" ref={pages.rows}>
              {teams.map((team) => (
                <li key={team.team}>
                  <div className="stack tight">
                    <Link className="whole mono long" to={teamAt(app.id, team.team)}>{team.team}</Link>
                    {team.name && <Named name={team.name} tag={team.tag} label={team.label} />}
                  </div>
                  <span className="quiet small">{people(team.members)}, made <When time={team.created_at} ahead={app.ahead} /></span>
                </li>
              ))}
            </ul>
            {pages.foot(data)}
          </>
        );
      }}
    </Loaded>
  );
}

function Team({ id }: { id: string }) {
  const { app, at } = useApp();
  const find = usePost(() => api<TeamInfo>(`${at}/teams/find`, { method: "POST", body: { team: id } }));
  const team = find.data;
  if (find.problem?.code === "no_team") return <Empty title="No team has this ID"><p className="quiet">Check the letters: capital letters count. A team without members goes after {EMPTY_TEAM_DAYS} days.</p></Empty>;
  if (!team) return <Loaded from={find} height="18rem">{() => null}</Loaded>;
  return (
    <>
      {find.problem && <Trouble problem={find.problem} retry={find.reload} />}
      <Stage title={<Id what="team id">{team.team}</Id>} side={(team.no_name && <State is="none" icon="prohibit">names stopped</State>) || (team.waiting_name && <State is="wait">a name waits for the check</State>)}>
        <p className="p-named">
          {team.name ? <Named name={team.name} tag={team.tag} label={team.label} /> : <b>{birdName(team.handle)}</b>} <span className="quiet">to players,</span> <code>{team.handle}</code> <span className="quiet">in public answers</span>
        </p>
        <p className="quiet">{people(team.members)}, made <When time={team.created_at} ahead={app.ahead} /></p>
      </Stage>
      <Part sign="players" title="Members">
        {team.players.length ? (
          <ul className="holds">
            {team.players.map((one) => (
              <li key={one.player}>
                <div className="stack tight">
                  <Link className="whole mono long" to={`/app/${app.id}/players#${encodeURIComponent(one.player)}`}>{one.player}</Link>
                  {one.name && <Named name={one.name} tag={one.tag} label={one.label} />}
                </div>
                <span className="row">
                  {one.hidden && <State is="none" icon="eye-slash">hidden from {one.hidden === "public" ? "the public" : "everyone"}</State>}
                  <span className="quiet small">{one.role}, joined <When time={one.joined_at} ahead={app.ahead} /></span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="quiet">Nobody is in this team. It goes after {EMPTY_TEAM_DAYS} days without a member.</p>
        )}
      </Part>
      {app.may.manage && app.status === "live" && <PublicName of={{ team: id }} info={team} after={find.reload} />}
    </>
  );
}
