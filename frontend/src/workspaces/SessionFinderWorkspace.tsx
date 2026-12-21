import { useCallback, useEffect, useRef, useState } from "react";
import { errorDetail } from "../api/client";
import {
  clearGroupSessionProposal,
  clearGroupSessionSignal,
  closeGroupSession,
  confirmGroupSession,
  getGroupSession,
  listSessionFinder,
  proposeGroupSessionGame,
  putGroupSessionSignal,
  startGroupSession,
  updateGroupSession,
} from "../api/gen/sdk.gen";
import type {
  GroupDetailBody,
  GroupListItem,
  GroupSessionBody,
  SessionFinderItem,
} from "../api/gen/types.gen";
import {
  PrototypeSwitcher,
  prototypeChromeEnabled,
  readPrototypeVariant,
} from "../PrototypeSwitcher";
import { formatDomainLabel, formatTimestamp, GameBadges, GROUP_STATUSES } from "../ui";
import {
  SESSION_FINDER_PROTOTYPE_VARIANTS,
  VariantA,
  VariantB,
  VariantC,
  VariantD,
} from "./SessionFinderPrototype";

export const SESSION_POLL_MS = 4000;

export interface SessionFinderWorkspaceProps {
  userId: number;
  activeGroup: GroupListItem | null;
  groupDetail: GroupDetailBody | null;
  onError: (message: string | null) => void;
}

function mySignal(
  session: GroupSessionBody | null,
  userId: number,
  gameId: number,
): string | undefined {
  return (session?.signals ?? []).find(
    (signal) => signal.userId === userId && signal.gameId === gameId,
  )?.signal;
}

export function SessionFinderWorkspace({
  userId,
  activeGroup,
  groupDetail,
  onError,
}: SessionFinderWorkspaceProps) {
  const [finderGames, setFinderGames] = useState<SessionFinderItem[]>([]);
  const [rosterIds, setRosterIds] = useState<number[]>([]);
  const [rosterGroupId, setRosterGroupId] = useState<number | null>(null);
  const [playerCountOverride, setPlayerCountOverride] = useState("");
  const [finderMode, setFinderMode] = useState<"any" | "coop" | "pvp" | "singleplayer">("any");
  const [finderOwnership, setFinderOwnership] = useState<
    "everyone" | "at_most_one_missing" | "any"
  >("any");
  const [finderStatuses, setFinderStatuses] = useState<string[]>([]);
  const [excludePlaying, setExcludePlaying] = useState(false);
  const [excludePlayed, setExcludePlayed] = useState(false);
  const [finderShowDismissed, setFinderShowDismissed] = useState(false);
  const [finderTags, setFinderTags] = useState<string[]>([]);
  const [knownFinderTags, setKnownFinderTags] = useState<string[]>([]);
  const [includeUnknownPlayerCount, setIncludeUnknownPlayerCount] = useState(false);
  const [session, setSession] = useState<GroupSessionBody | null>(null);
  const mountedRef = useRef(true);
  const groupIdRef = useRef<number | null>(activeGroup?.id ?? null);
  const sessionGenRef = useRef(0);
  const sessionPollGenRef = useRef(0);
  const sessionWritesRef = useRef(0);
  const finderGenRef = useRef(0);
  groupIdRef.current = activeGroup?.id ?? null;

  function beginSessionWrite() {
    sessionGenRef.current += 1;
    sessionWritesRef.current += 1;
  }

  function endSessionWrite() {
    sessionWritesRef.current = Math.max(0, sessionWritesRef.current - 1);
  }

  const applySession = useCallback((next: GroupSessionBody) => {
    setSession(next);
    if (next.active) {
      setRosterIds((prev) => {
        const roster = next.roster ?? [];
        return prev.length === roster.length && prev.every((id, index) => id === roster[index])
          ? prev
          : roster;
      });
    }
  }, []);

  const loadSession = useCallback(
    async (groupId: number) => {
      const gen = sessionGenRef.current;
      sessionPollGenRef.current += 1;
      const pollGen = sessionPollGenRef.current;
      const writes = sessionWritesRef.current;
      const result = await getGroupSession({ path: { id: groupId } });
      if (
        !mountedRef.current ||
        groupIdRef.current !== groupId ||
        sessionGenRef.current !== gen ||
        sessionPollGenRef.current !== pollGen ||
        writes > 0 ||
        sessionWritesRef.current > 0
      ) {
        return null;
      }
      if (result.data) {
        applySession(result.data);
        return result.data;
      }
      if (result.error) {
        onError(errorDetail(result.error, "Could not load Session"));
      }
      return null;
    },
    [applySession, onError],
  );

  const loadSessionFinder = useCallback(
    async (
      groupId: number,
      members: number[],
      playerCount: string,
      mode: string,
      ownership: string,
      statuses: string[],
      playing: boolean,
      played: boolean,
      dismissed: boolean,
      tags: string[],
      unknown: boolean,
    ) => {
      const override = Number(playerCount);
      finderGenRef.current += 1;
      const gen = finderGenRef.current;
      if (members.length === 0) {
        setFinderGames([]);
        return;
      }
      const result = await listSessionFinder({
        path: { id: groupId },
        query: {
          memberIds: members.join(",") || undefined,
          playerCount: Number.isInteger(override) && override > 0 ? override : undefined,
          mode,
          ownership,
          statuses: statuses.join(",") || undefined,
          excludePlaying: playing,
          excludePlayed: played,
          showDismissed: dismissed,
          tags: tags.join(",") || undefined,
          includeUnknownPlayerCount: unknown,
        },
      });
      if (!mountedRef.current || groupIdRef.current !== groupId || finderGenRef.current !== gen) {
        return;
      }
      if (result.data) {
        onError(null);
        setFinderGames(result.data);
        const nextTags = [
          ...new Set(
            result.data.flatMap((game) => [...(game.tags ?? []), ...(game.customTags ?? [])]),
          ),
        ].sort();
        setKnownFinderTags((prev) => [...new Set([...prev, ...nextTags])].sort());
        return;
      }
      setFinderGames([]);
      if (result.error) {
        onError(errorDetail(result.error, "Could not load Session Finder"));
      }
    },
    [onError],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!groupDetail) {
      setRosterIds([]);
      setRosterGroupId(null);
      setSession(null);
      return;
    }
    if (rosterGroupId !== groupDetail.id) {
      setRosterIds((groupDetail.members ?? []).map((member) => member.id));
      setRosterGroupId(groupDetail.id);
      setPlayerCountOverride("");
      setFinderTags([]);
      setKnownFinderTags([]);
      setSession(null);
    }
  }, [groupDetail, rosterGroupId]);

  useEffect(() => {
    if (!activeGroup || rosterIds.length === 0) {
      return;
    }
    void loadSession(activeGroup.id);
    void loadSessionFinder(
      activeGroup.id,
      rosterIds,
      playerCountOverride,
      finderMode,
      finderOwnership,
      finderStatuses,
      excludePlaying,
      excludePlayed,
      finderShowDismissed,
      finderTags,
      includeUnknownPlayerCount,
    );
  }, [
    activeGroup,
    rosterIds,
    playerCountOverride,
    finderMode,
    finderOwnership,
    finderStatuses,
    excludePlaying,
    excludePlayed,
    finderShowDismissed,
    finderTags,
    includeUnknownPlayerCount,
    loadSession,
    loadSessionFinder,
  ]);

  useEffect(() => {
    if (!activeGroup) {
      return;
    }
    const groupId = activeGroup.id;
    const timer = window.setInterval(() => {
      void loadSession(groupId);
      if (rosterIds.length > 0) {
        void loadSessionFinder(
          groupId,
          rosterIds,
          playerCountOverride,
          finderMode,
          finderOwnership,
          finderStatuses,
          excludePlaying,
          excludePlayed,
          finderShowDismissed,
          finderTags,
          includeUnknownPlayerCount,
        );
      }
    }, SESSION_POLL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [
    activeGroup,
    rosterIds,
    playerCountOverride,
    finderMode,
    finderOwnership,
    finderStatuses,
    excludePlaying,
    excludePlayed,
    finderShowDismissed,
    finderTags,
    includeUnknownPlayerCount,
    loadSession,
    loadSessionFinder,
  ]);

  async function refreshFinder() {
    if (!activeGroup || rosterIds.length === 0) {
      return;
    }
    await loadSessionFinder(
      activeGroup.id,
      rosterIds,
      playerCountOverride,
      finderMode,
      finderOwnership,
      finderStatuses,
      excludePlaying,
      excludePlayed,
      finderShowDismissed,
      finderTags,
      includeUnknownPlayerCount,
    );
  }

  async function startSession() {
    if (!activeGroup) {
      return;
    }
    onError(null);
    beginSessionWrite();
    try {
      const result = await startGroupSession({
        path: { id: activeGroup.id },
        body: { memberIds: rosterIds },
      });
      if (!result.data) {
        onError(errorDetail(result.error, "Could not start Session"));
        return;
      }
      applySession(result.data);
    } finally {
      endSessionWrite();
    }
    await refreshFinder();
  }

  async function closeSession() {
    if (!activeGroup) {
      return;
    }
    onError(null);
    beginSessionWrite();
    try {
      const result = await closeGroupSession({ path: { id: activeGroup.id } });
      if (result.error) {
        onError(errorDetail(result.error, "Could not close Session"));
        return;
      }
      setSession({ active: false, roster: [], signals: [] });
    } finally {
      endSessionWrite();
    }
    await refreshFinder();
  }

  async function toggleRoster(memberId: number) {
    const next = rosterIds.includes(memberId)
      ? rosterIds.length === 1
        ? rosterIds
        : rosterIds.filter((id) => id !== memberId)
      : [...rosterIds, memberId];
    setRosterIds(next);
    if (!activeGroup || !session?.active) {
      return;
    }
    beginSessionWrite();
    try {
      const result = await updateGroupSession({
        path: { id: activeGroup.id },
        body: next.includes(memberId) ? { addUserId: memberId } : { removeUserId: memberId },
      });
      if (!result.data) {
        onError(errorDetail(result.error, "Could not update Session roster"));
        return;
      }
      applySession(result.data);
    } finally {
      endSessionWrite();
    }
    await refreshFinder();
  }

  async function toggleSignal(gameId: number, signal: "boost" | "veto") {
    if (!activeGroup || !session?.active) {
      return;
    }
    onError(null);
    beginSessionWrite();
    try {
      const current = mySignal(session, userId, gameId);
      const result =
        current === signal
          ? await clearGroupSessionSignal({ path: { id: activeGroup.id, gameId } })
          : await putGroupSessionSignal({
              path: { id: activeGroup.id, gameId },
              body: { signal },
            });
      if (result.error) {
        onError(errorDetail(result.error, "Could not update Session Signal"));
        return;
      }
    } finally {
      endSessionWrite();
    }
    await loadSession(activeGroup.id);
    await refreshFinder();
  }

  async function pickGame(gameId: number) {
    if (!activeGroup || !session?.active) {
      return;
    }
    onError(null);
    beginSessionWrite();
    try {
      const result = await proposeGroupSessionGame({
        path: { id: activeGroup.id },
        body: { gameId },
      });
      if (!result.data) {
        onError(errorDetail(result.error, "Could not pick Game"));
        return;
      }
      applySession(result.data);
    } finally {
      endSessionWrite();
    }
  }

  async function clearProposal() {
    if (!activeGroup) {
      return;
    }
    onError(null);
    beginSessionWrite();
    try {
      const result = await clearGroupSessionProposal({ path: { id: activeGroup.id } });
      if (!result.data) {
        onError(errorDetail(result.error, "Could not clear pick"));
        return;
      }
      applySession(result.data);
    } finally {
      endSessionWrite();
    }
  }

  async function confirmProposal() {
    if (!activeGroup) {
      return;
    }
    onError(null);
    beginSessionWrite();
    try {
      const result = await confirmGroupSession({ path: { id: activeGroup.id } });
      if (!result.data) {
        onError(errorDetail(result.error, "Could not confirm Game"));
        return;
      }
      applySession(result.data);
    } finally {
      endSessionWrite();
    }
    await refreshFinder();
  }

  const proposedId = session?.active ? session.proposedGameId : undefined;
  const onRoster = Boolean(session?.active && (session.roster ?? []).includes(userId));
  const prototypeOn = prototypeChromeEnabled();
  const prototypeKeys = SESSION_FINDER_PROTOTYPE_VARIANTS.map((variant) => variant.key);
  const [prototypeVariant, setPrototypeVariant] = useState(() =>
    typeof window === "undefined" ? "E" : readPrototypeVariant(prototypeKeys, "E"),
  );

  function choosePrototypeVariant(key: string) {
    setPrototypeVariant(key);
    const url = new URL(window.location.href);
    url.searchParams.set("variant", key);
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
  }

  return (
    <section className="card wide" data-testid="view-session-finder">
      <h1>Session Finder</h1>
      {!activeGroup ? (
        <p>Create or join a Group to pick tonight&apos;s Game.</p>
      ) : (
        <>
          <div className="session-roster" data-testid="session-roster">
            <p className="game-meta" data-testid="session-status">
              {session?.active
                ? `Active Session · ${rosterIds.length} players`
                : "No active Session"}
            </p>
            {(groupDetail?.members ?? []).map((member) => {
              const selected = rosterIds.includes(member.id);
              return (
                <button
                  key={member.id}
                  type="button"
                  className={selected ? "chip roster-pill active" : "chip roster-pill"}
                  aria-pressed={selected}
                  data-testid={`roster-member-${member.id}`}
                  onClick={() => void toggleRoster(member.id)}
                >
                  <span className="owner-avatar">{member.displayName.slice(0, 1)}</span>
                  {member.displayName}
                </button>
              );
            })}
            <p className="game-meta" data-testid="session-player-count">
              {playerCountOverride.trim() || String(rosterIds.length)} players
            </p>
            <label className="player-override">
              Player count
              <input
                data-testid="session-player-count-override"
                inputMode="numeric"
                value={playerCountOverride}
                placeholder={String(rosterIds.length)}
                onChange={(event) => setPlayerCountOverride(event.target.value)}
              />
            </label>
            {session?.active && (session.roster ?? []).includes(userId) ? (
              <button
                type="button"
                className="btn"
                data-testid="close-session"
                onClick={() => void closeSession()}
              >
                Close session
              </button>
            ) : (
              <button
                type="button"
                className="btn primary"
                data-testid={session?.active ? "join-session" : "start-session"}
                onClick={() => void startSession()}
              >
                {session?.active ? "Join Session" : "Start Session"}
              </button>
            )}
          </div>
          {session?.active && proposedId ? (
            <div className="session-proposal" data-testid="session-proposal" aria-live="polite">
              <p>
                {session.proposedByDisplayName ?? "A Member"} picked{" "}
                {session.proposedGameName ?? "a Game"} — ready to lock it in?
              </p>
              {onRoster ? (
                <>
                  <button
                    type="button"
                    className="btn primary"
                    data-testid="session-confirm"
                    onClick={() => void confirmProposal()}
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    className="btn"
                    data-testid="session-clear"
                    onClick={() => void clearProposal()}
                  >
                    Clear
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
          <div className="filter-bar" data-testid="session-filters">
            <div className="filter-row">
              {(
                [
                  ["any", "Any multiplayer"],
                  ["coop", "Co-op"],
                  ["pvp", "PvP / Competitive"],
                  ["singleplayer", "Single-player"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={finderMode === mode ? "chip active" : "chip"}
                  aria-pressed={finderMode === mode}
                  data-testid={`session-mode-${mode}`}
                  onClick={() => setFinderMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="filter-row">
              {(
                [
                  ["everyone", "Everyone owns"],
                  ["at_most_one_missing", "At most 1 missing"],
                  ["any", "Any"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={finderOwnership === value ? "chip active" : "chip"}
                  aria-pressed={finderOwnership === value}
                  data-testid={`session-ownership-${value}`}
                  onClick={() => setFinderOwnership(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="filter-row">
              {GROUP_STATUSES.filter((status) => status !== "dismissed").map((status) => (
                <button
                  key={status}
                  type="button"
                  className={`${finderStatuses.includes(status) ? "chip active" : "chip"} status-${status}`}
                  aria-pressed={finderStatuses.includes(status)}
                  data-testid={`session-status-${status}`}
                  onClick={() =>
                    setFinderStatuses((prev) =>
                      prev.includes(status)
                        ? prev.filter((item) => item !== status)
                        : [...prev, status],
                    )
                  }
                >
                  {formatDomainLabel(status)}
                </button>
              ))}
              <button
                type="button"
                className={finderStatuses.includes("unset") ? "chip active" : "chip"}
                aria-pressed={finderStatuses.includes("unset")}
                data-testid="session-status-unset"
                onClick={() =>
                  setFinderStatuses((prev) =>
                    prev.includes("unset")
                      ? prev.filter((item) => item !== "unset")
                      : [...prev, "unset"],
                  )
                }
              >
                Untracked
              </button>
              <button
                type="button"
                className={excludePlaying ? "chip exclude active" : "chip exclude"}
                aria-pressed={excludePlaying}
                data-testid="session-exclude-playing"
                onClick={() => setExcludePlaying((open) => !open)}
              >
                Exclude Playing
              </button>
              <button
                type="button"
                className={excludePlayed ? "chip exclude active" : "chip exclude"}
                aria-pressed={excludePlayed}
                data-testid="session-exclude-played"
                onClick={() => setExcludePlayed((open) => !open)}
              >
                Exclude Played
              </button>
              <button
                type="button"
                className="btn"
                role="switch"
                aria-checked={finderShowDismissed}
                data-testid="session-show-dismissed"
                onClick={() => setFinderShowDismissed((open) => !open)}
              >
                Show dismissed: {finderShowDismissed ? "on" : "off"}
              </button>
              <button
                type="button"
                className="btn"
                role="switch"
                aria-checked={includeUnknownPlayerCount}
                data-testid="session-include-unknown"
                onClick={() => setIncludeUnknownPlayerCount((open) => !open)}
              >
                Include unknown player count: {includeUnknownPlayerCount ? "on" : "off"}
              </button>
            </div>
            <div className="filter-row">
              {knownFinderTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={finderTags.includes(tag) ? "chip active" : "chip"}
                  aria-pressed={finderTags.includes(tag)}
                  data-testid={`session-tag-${tag}`}
                  onClick={() =>
                    setFinderTags((prev) =>
                      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
                    )
                  }
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
          {finderGames.length === 0 ? (
            <p className="lede" data-testid="session-finder-empty">
              No Games match tonight&apos;s roster and filters.
            </p>
          ) : (
            <ul className="games-list" data-testid="session-finder-list">
              {finderGames.map((game) => {
                const signal = mySignal(session, userId, game.id);
                if (prototypeOn) {
                  const rowProps = {
                    game,
                    userId,
                    session,
                    groupDetail,
                    rosterIds,
                    proposedId,
                    onRoster,
                    signal,
                    onBoost: () => void toggleSignal(game.id, "boost"),
                    onVeto: () => void toggleSignal(game.id, "veto"),
                    onPick: () => void pickGame(game.id),
                  };
                  if (prototypeVariant === "B") {
                    return <VariantB key={game.id} {...rowProps} />;
                  }
                  if (prototypeVariant === "C") {
                    return <VariantC key={game.id} {...rowProps} />;
                  }
                  if (prototypeVariant === "A") {
                    return <VariantA key={game.id} {...rowProps} />;
                  }
                  if (prototypeVariant === "E") {
                    return <VariantD key={game.id} {...rowProps} hideZeros />;
                  }
                  return <VariantD key={game.id} {...rowProps} />;
                }
                const rowClass = [
                  "game-row",
                  "session-row",
                  game.vetoCount > 0 ? "vetoed" : "",
                  proposedId === game.id ? "proposed" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <li key={game.id} className={rowClass} data-testid={`session-row-${game.id}`}>
                    <span className="session-rank" data-testid={`session-rank-${game.id}`}>
                      {game.rank}
                    </span>
                    {game.coverUrl ? (
                      <img className="game-cover" src={game.coverUrl} alt="" />
                    ) : (
                      <span className="game-cover placeholder" />
                    )}
                    <span className="game-row-body">
                      <span className="game-title">
                        {game.name}
                        {game.groupStatus ? (
                          <span className={`badge status-${game.groupStatus}`}>
                            {formatDomainLabel(game.groupStatus)}
                          </span>
                        ) : null}
                        <GameBadges game={game} />
                      </span>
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
                      <span className="owner-row" data-testid={`session-coverage-${game.id}`}>
                        {(game.owners ?? []).map((owner) => (
                          <span
                            key={owner.userId}
                            className="owner-avatar"
                            title={owner.displayName}
                          >
                            {owner.displayName.slice(0, 1)}
                          </span>
                        ))}
                        <span>
                          {game.rosterCoverage}/{game.rosterSize} own
                        </span>
                      </span>
                      <span className="game-meta" data-testid={`session-consensus-${game.id}`}>
                        {game.boostCount} Boost · {game.keenCount} Keen · {game.vetoCount} Veto ·{" "}
                        {game.passCount} Pass
                      </span>
                    </span>
                    {onRoster ? (
                      <span className="session-actions">
                        <button
                          type="button"
                          className={signal === "boost" ? "chip active" : "chip"}
                          aria-pressed={signal === "boost"}
                          data-testid={`session-boost-${game.id}`}
                          onClick={() => void toggleSignal(game.id, "boost")}
                        >
                          Boost
                        </button>
                        <button
                          type="button"
                          className={signal === "veto" ? "chip exclude active" : "chip"}
                          aria-pressed={signal === "veto"}
                          data-testid={`session-veto-${game.id}`}
                          onClick={() => void toggleSignal(game.id, "veto")}
                        >
                          Veto
                        </button>
                        <button
                          type="button"
                          className="btn"
                          data-testid={`session-pick-${game.id}`}
                          onClick={() => void pickGame(game.id)}
                        >
                          Pick
                        </button>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {prototypeOn ? (
        <PrototypeSwitcher
          variants={[...SESSION_FINDER_PROTOTYPE_VARIANTS]}
          current={prototypeVariant}
          onChange={choosePrototypeVariant}
        />
      ) : null}
    </section>
  );
}
