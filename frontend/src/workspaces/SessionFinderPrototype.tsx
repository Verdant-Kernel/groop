// PROTOTYPE: Session Finder row layouts, switchable via ?variant=.
// Question: what should a Session Finder row look like with Group Status, Standing Interest,
// Session Signals, per-Member attribution, and primary Pick / signed Boost and Veto?
// D is the requested mix: A's own-status badge, B's other-Member chips, C's summary badges.
// E is D with zero-count summary badges hidden. E is the chosen look.

import type { GroupDetailBody, GroupSessionBody, SessionFinderItem } from "../api/gen/types.gen";
import { formatDomainLabel, formatTimestamp, GameBadges } from "../ui";

export const SESSION_FINDER_PROTOTYPE_VARIANTS = [
  { key: "A", name: "Scan row" },
  { key: "B", name: "Member chips" },
  { key: "C", name: "Action rail" },
  { key: "D", name: "Combined" },
  { key: "E", name: "Hide zero counts" },
] as const;

type PrototypeGame = SessionFinderItem;

interface RowProps {
  game: PrototypeGame;
  userId: number;
  session: GroupSessionBody | null;
  groupDetail: GroupDetailBody | null;
  rosterIds: number[];
  proposedId: number | undefined;
  onRoster: boolean;
  signal: string | undefined;
  onBoost: () => void;
  onVeto: () => void;
  onPick: () => void;
}

interface Mark {
  userId: number;
  name: string;
  interest?: string;
  signal?: string;
}

function memberName(groupDetail: GroupDetailBody | null, userId: number): string {
  return (
    (groupDetail?.members ?? []).find((member) => member.id === userId)?.displayName ?? "Member"
  );
}

function otherMarks(
  game: PrototypeGame,
  userId: number,
  session: GroupSessionBody | null,
  groupDetail: GroupDetailBody | null,
  rosterIds: number[],
): Mark[] {
  const interests = new Map((game.rosterInterests ?? []).map((row) => [row.userId, row.interest]));
  const signals = new Map(
    (session?.signals ?? [])
      .filter((row) => row.gameId === game.id)
      .map((row) => [row.userId, row.signal]),
  );
  return rosterIds
    .filter((id) => id !== userId)
    .map((id) => ({
      userId: id,
      name: memberName(groupDetail, id),
      interest: interests.get(id),
      signal: signals.get(id),
    }))
    .filter((mark) => mark.interest || mark.signal);
}

function consensusLine(game: PrototypeGame): string {
  return `${game.boostCount} Boost · ${game.keenCount} Keen · ${game.okayCount ?? 0} Okay · ${game.vetoCount} Veto · ${game.passCount} Pass`;
}

function rowClass(game: PrototypeGame, proposedId: number | undefined, extra: string): string {
  return [
    "game-row",
    "session-row",
    extra,
    game.vetoCount > 0 || game.passCount > 0 ? "vetoed" : "",
    proposedId === game.id ? "proposed" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function Cover({ game }: { game: PrototypeGame }) {
  return game.coverUrl ? (
    <img className="game-cover" src={game.coverUrl} alt="" />
  ) : (
    <span className="game-cover placeholder" />
  );
}

function Title({ game }: { game: PrototypeGame }) {
  return (
    <span className="game-title prototype-title">
      {game.name}
      {game.groupStatus ? (
        <span className={`badge status-${game.groupStatus}`}>
          {formatDomainLabel(game.groupStatus)}
        </span>
      ) : null}
      <GameBadges game={game} />
    </span>
  );
}

function CapLine({ game }: { game: PrototypeGame }) {
  return (
    <span className="game-meta" data-testid={`session-cap-${game.id}`}>
      {game.cap.value
        ? `Up to ${game.cap.value} ${game.cap.kind ?? "players"} · ${game.cap.source}`
        : "Player cap unknown"}
      {game.lastPlayedAt ? (
        <span data-testid={`session-last-played-${game.id}`}>
          {` · Last played ${formatTimestamp(game.lastPlayedAt)}`}
        </span>
      ) : null}
    </span>
  );
}

function Owners({ game }: { game: PrototypeGame }) {
  return (
    <span className="owner-row" data-testid={`session-coverage-${game.id}`}>
      {(game.owners ?? []).map((owner) => (
        <span key={owner.userId} className="owner-avatar" title={owner.displayName}>
          {owner.displayName.slice(0, 1)}
        </span>
      ))}
      <span>
        {game.rosterCoverage}/{game.rosterSize} own
      </span>
    </span>
  );
}

function SummaryBadges({ game, hideZeros }: { game: PrototypeGame; hideZeros?: boolean }) {
  const okayCount = game.okayCount ?? 0;
  const items = [
    { count: game.boostCount, label: "Boost", className: "badge" },
    { count: game.keenCount, label: "Keen", className: "badge interest-keen" },
    { count: okayCount, label: "Okay", className: "badge interest-okay" },
    { count: game.vetoCount, label: "Veto", className: "badge interest-pass" },
    { count: game.passCount, label: "Pass", className: "badge interest-pass" },
  ].filter((item) => !hideZeros || item.count > 0);
  if (items.length === 0) {
    return <span data-testid={`session-consensus-${game.id}`} />;
  }
  return (
    <span className="prototype-count-badges" data-testid={`session-consensus-${game.id}`}>
      {items.map((item) => (
        <span key={item.label} className={item.className}>
          {item.count} {item.label}
        </span>
      ))}
    </span>
  );
}

function MemberChips({ marks }: { marks: Mark[] }) {
  if (marks.length === 0) {
    return null;
  }
  return (
    <span className="prototype-member-strip">
      {marks.map((mark) => (
        <span key={mark.userId} className="prototype-member-chip">
          <span className="owner-avatar">{mark.name.slice(0, 1)}</span>
          {mark.name}
          {mark.interest ? (
            <span className={`interest-label interest-${mark.interest}`}>
              {formatDomainLabel(mark.interest)}
            </span>
          ) : null}
          {mark.signal ? <span>{formatDomainLabel(mark.signal)}</span> : null}
        </span>
      ))}
    </span>
  );
}

function MyInterest({ game }: { game: PrototypeGame }) {
  const value = game.standingInterest ?? "unset";
  return (
    <span className={`badge interest-${value}`} data-testid={`session-my-interest-${game.id}`}>
      {value === "unset" ? "Unset" : formatDomainLabel(value)}
    </span>
  );
}

function Actions({
  game,
  signal,
  onBoost,
  onVeto,
  onPick,
  stacked,
}: {
  game: PrototypeGame;
  signal: string | undefined;
  onBoost: () => void;
  onVeto: () => void;
  onPick: () => void;
  stacked?: boolean;
}) {
  return (
    <span className={stacked ? "session-actions prototype-actions-rail" : "session-actions"}>
      <button
        type="button"
        className={signal === "boost" ? "btn prototype-boost active" : "btn prototype-boost"}
        aria-pressed={signal === "boost"}
        data-testid={`session-boost-${game.id}`}
        onClick={onBoost}
      >
        Boost
      </button>
      <button
        type="button"
        className={signal === "veto" ? "btn prototype-veto active" : "btn prototype-veto"}
        aria-pressed={signal === "veto"}
        data-testid={`session-veto-${game.id}`}
        onClick={onVeto}
      >
        Veto
      </button>
      <button
        type="button"
        className="btn primary prototype-pick"
        data-testid={`session-pick-${game.id}`}
        onClick={onPick}
      >
        Pick
      </button>
    </span>
  );
}

export function VariantA(props: RowProps) {
  const marks = otherMarks(
    props.game,
    props.userId,
    props.session,
    props.groupDetail,
    props.rosterIds,
  );
  return (
    <li
      className={rowClass(props.game, props.proposedId, "prototype-row-a")}
      data-testid={`session-row-${props.game.id}`}
    >
      <span className="session-rank" data-testid={`session-rank-${props.game.id}`}>
        {props.game.rank}
      </span>
      <Cover game={props.game} />
      <span className="game-row-body">
        <span className="prototype-title-line">
          <Title game={props.game} />
          <MyInterest game={props.game} />
        </span>
        <CapLine game={props.game} />
        <Owners game={props.game} />
        <span className="game-meta" data-testid={`session-consensus-${props.game.id}`}>
          {consensusLine(props.game)}
        </span>
        {marks.length > 0 ? (
          <span className="game-meta prototype-attribution">
            {marks
              .map((mark) =>
                [
                  mark.name,
                  mark.interest ? formatDomainLabel(mark.interest) : null,
                  mark.signal ? formatDomainLabel(mark.signal) : null,
                ]
                  .filter(Boolean)
                  .join(" · "),
              )
              .join("  ·  ")}
          </span>
        ) : null}
      </span>
      {props.onRoster ? (
        <Actions
          game={props.game}
          signal={props.signal}
          onBoost={props.onBoost}
          onVeto={props.onVeto}
          onPick={props.onPick}
        />
      ) : null}
    </li>
  );
}

export function VariantB(props: RowProps) {
  const marks = otherMarks(
    props.game,
    props.userId,
    props.session,
    props.groupDetail,
    props.rosterIds,
  );
  return (
    <li
      className={rowClass(props.game, props.proposedId, "prototype-row-b")}
      data-testid={`session-row-${props.game.id}`}
    >
      <span className="session-rank" data-testid={`session-rank-${props.game.id}`}>
        {props.game.rank}
      </span>
      <Cover game={props.game} />
      <span className="game-row-body">
        <Title game={props.game} />
        <CapLine game={props.game} />
        <span className="prototype-member-strip">
          <span className="prototype-me">
            Me <MyInterest game={props.game} />
            {props.signal ? <span className="badge">{formatDomainLabel(props.signal)}</span> : null}
          </span>
          {marks.map((mark) => (
            <span key={mark.userId} className="prototype-member-chip">
              <span className="owner-avatar">{mark.name.slice(0, 1)}</span>
              {mark.name}
              {mark.interest ? (
                <span className={`interest-label interest-${mark.interest}`}>
                  {formatDomainLabel(mark.interest)}
                </span>
              ) : null}
              {mark.signal ? <span>{formatDomainLabel(mark.signal)}</span> : null}
            </span>
          ))}
        </span>
        <Owners game={props.game} />
        <span className="game-meta" data-testid={`session-consensus-${props.game.id}`}>
          {consensusLine(props.game)}
        </span>
      </span>
      {props.onRoster ? (
        <Actions
          game={props.game}
          signal={props.signal}
          onBoost={props.onBoost}
          onVeto={props.onVeto}
          onPick={props.onPick}
        />
      ) : null}
    </li>
  );
}

export function VariantC(props: RowProps) {
  const marks = otherMarks(
    props.game,
    props.userId,
    props.session,
    props.groupDetail,
    props.rosterIds,
  );
  return (
    <li
      className={rowClass(props.game, props.proposedId, "prototype-row-c")}
      data-testid={`session-row-${props.game.id}`}
    >
      <span className="prototype-row-c-main">
        <span className="session-rank" data-testid={`session-rank-${props.game.id}`}>
          {props.game.rank}
        </span>
        <Cover game={props.game} />
        <span className="game-row-body">
          <Title game={props.game} />
          <CapLine game={props.game} />
          <Owners game={props.game} />
          <span
            className="prototype-count-badges"
            data-testid={`session-consensus-${props.game.id}`}
          >
            <span className="badge">{props.game.boostCount} Boost</span>
            <span className="badge interest-keen">{props.game.keenCount} Keen</span>
            <span className="badge interest-okay">{props.game.okayCount ?? 0} Okay</span>
            <span className="badge interest-pass">{props.game.vetoCount} Veto</span>
            <span className="badge interest-pass">{props.game.passCount} Pass</span>
            <MyInterest game={props.game} />
          </span>
          {marks.length > 0 ? (
            <span className="prototype-member-strip">
              {marks.map((mark) => (
                <span key={mark.userId} className="prototype-member-chip">
                  <span className="owner-avatar">{mark.name.slice(0, 1)}</span>
                  {mark.name}
                  {mark.interest ? ` · ${formatDomainLabel(mark.interest)}` : ""}
                  {mark.signal ? ` · ${formatDomainLabel(mark.signal)}` : ""}
                </span>
              ))}
            </span>
          ) : null}
        </span>
      </span>
      {props.onRoster ? (
        <Actions
          game={props.game}
          signal={props.signal}
          onBoost={props.onBoost}
          onVeto={props.onVeto}
          onPick={props.onPick}
          stacked
        />
      ) : null}
    </li>
  );
}

export function VariantD(props: RowProps & { hideZeros?: boolean }) {
  const marks = otherMarks(
    props.game,
    props.userId,
    props.session,
    props.groupDetail,
    props.rosterIds,
  );
  return (
    <li
      className={rowClass(props.game, props.proposedId, "prototype-row-d")}
      data-testid={`session-row-${props.game.id}`}
    >
      <span className="session-rank" data-testid={`session-rank-${props.game.id}`}>
        {props.game.rank}
      </span>
      <Cover game={props.game} />
      <span className="game-row-body">
        <span className="prototype-title-line">
          <Title game={props.game} />
          <MyInterest game={props.game} />
        </span>
        <CapLine game={props.game} />
        <Owners game={props.game} />
        <MemberChips marks={marks} />
        <SummaryBadges game={props.game} hideZeros={props.hideZeros} />
      </span>
      {props.onRoster ? (
        <Actions
          game={props.game}
          signal={props.signal}
          onBoost={props.onBoost}
          onVeto={props.onVeto}
          onPick={props.onPick}
        />
      ) : null}
    </li>
  );
}
