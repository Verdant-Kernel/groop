import { useCallback, useEffect, useRef, useState } from "react";
import { errorDetail } from "../api/client";
import {
  clearGroupSessionProposal,
  clearGroupSessionSignal,
  closeGroupSession,
  confirmGroupSession,
  getGroup,
  getGroupSession,
  listSessionFinder,
  proposeGroupSessionGame,
  putGroupSessionSignal,
  startGroupSession,
  updateGroupSession,
} from "../api/gen/sdk.gen";
import type {
  GroupListItem,
  GroupMemberBody,
  GroupSessionBody,
  SessionFinderItem,
} from "../api/gen/types.gen";
import { formatDomainLabel, formatTimestamp, GameBadges, GROUP_STATUSES } from "../ui";

export const SESSION_POLL_MS = 4000;

export interface SessionFinderClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof globalThis.setTimeout> | number;
  clearTimeout(id: ReturnType<typeof globalThis.setTimeout> | number): void;
}

export interface SessionFinderVisibility {
  hidden(): boolean;
  subscribe(onChange: () => void): () => void;
}

export const defaultSessionFinderClock: SessionFinderClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (id) => {
    window.clearTimeout(id as number);
  },
};

export const defaultSessionFinderVisibility: SessionFinderVisibility = {
  hidden: () => document.hidden,
  subscribe: (onChange) => {
    document.addEventListener("visibilitychange", onChange);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
    };
  },
};

export interface SessionFinderWorkspaceProps {
  userId: number;
  activeGroup: GroupListItem | null;
  onOpenGame?: (gameId: number) => void;
  hidden?: boolean;
  onError: (message: string | null) => void;
  onUnauthorized: () => void;
  clock?: SessionFinderClock;
  visibility?: SessionFinderVisibility;
}

type SessionFinderFilters = {
  playerCountOverride: string;
  mode: "any" | "coop" | "pvp" | "singleplayer";
  ownership: "everyone" | "at_most_one_missing" | "any";
  statuses: string[];
  excludePlaying: boolean;
  excludePlayed: boolean;
  showDismissed: boolean;
  tags: string[];
  includeUnknownPlayerCount: boolean;
};

const defaultFilters: SessionFinderFilters = {
  playerCountOverride: "",
  mode: "any",
  ownership: "any",
  statuses: [],
  excludePlaying: false,
  excludePlayed: false,
  showDismissed: false,
  tags: [],
  includeUnknownPlayerCount: false,
};

function mySignal(
  session: GroupSessionBody | null,
  userId: number,
  gameId: number,
): string | undefined {
  return (session?.signals ?? []).find(
    (signal) => signal.userId === userId && signal.gameId === gameId,
  )?.signal;
}

function standingInterestLabel(interest?: string): string {
  return interest ? formatDomainLabel(interest) : "Unset";
}

function summaryCounts(
  game: SessionFinderItem,
): { count: number; label: string; className: string }[] {
  return [
    { count: game.boostCount, label: "Boost", className: "badge" },
    { count: game.keenCount, label: "Keen", className: "badge interest-keen" },
    { count: game.okayCount, label: "Okay", className: "badge interest-okay" },
    { count: game.vetoCount, label: "Veto", className: "badge interest-pass" },
    { count: game.passCount, label: "Pass", className: "badge interest-pass" },
  ].filter((item) => item.count > 0);
}

function memberName(members: GroupMemberBody[], memberId: number): string {
  return members.find((member) => member.id === memberId)?.displayName ?? "Member";
}

function keepCurrentRosterMembers(rosterIds: number[], members: GroupMemberBody[]): number[] {
  const currentIds = new Set(members.map((member) => member.id));
  const kept = rosterIds.filter((id) => currentIds.has(id));
  if (kept.length === rosterIds.length) {
    return rosterIds;
  }
  return kept.length > 0 ? kept : members.map((member) => member.id);
}

function otherRosterMarks(
  game: SessionFinderItem,
  userId: number,
  session: GroupSessionBody | null,
  members: GroupMemberBody[],
  rosterIds: number[],
): { userId: number; name: string; interest?: string; signal?: string }[] {
  const interests = new Map((game.rosterInterests ?? []).map((row) => [row.userId, row.interest]));
  const signals = new Map(
    (session?.active ? (session.signals ?? []) : [])
      .filter((row) => row.gameId === game.id)
      .map((row) => [row.userId, row.signal]),
  );
  const roster = session?.active ? (session.roster ?? rosterIds) : rosterIds;
  return roster
    .filter((id) => id !== userId)
    .map((id) => ({
      userId: id,
      name: memberName(members, id),
      interest: interests.get(id),
      signal: signals.get(id),
    }))
    .filter((mark) => mark.interest || mark.signal);
}

export function SessionFinderWorkspace({
  userId,
  activeGroup,
  onOpenGame,
  hidden = false,
  onError,
  onUnauthorized,
  clock = defaultSessionFinderClock,
  visibility = defaultSessionFinderVisibility,
}: SessionFinderWorkspaceProps) {
  const [finderGames, setFinderGames] = useState<SessionFinderItem[]>([]);
  const [members, setMembers] = useState<GroupMemberBody[]>([]);
  const [rosterIds, setRosterIds] = useState<number[]>([]);
  const [rosterGroupId, setRosterGroupId] = useState<number | null>(null);
  const [filters, setFilters] = useState<SessionFinderFilters>(defaultFilters);
  const [knownFinderTags, setKnownFinderTags] = useState<string[]>([]);
  const [session, setSession] = useState<GroupSessionBody | null>(null);
  const mountedRef = useRef(true);
  const groupIdRef = useRef<number | null>(activeGroup?.id ?? null);
  const sessionGenRef = useRef(0);
  const sessionPollGenRef = useRef(0);
  const sessionWritesRef = useRef(0);
  const finderGenRef = useRef(0);
  const membersGenRef = useRef(0);
  const pollStoppedRef = useRef(false);
  const sessionActiveRef = useRef(false);
  const rosterGroupIdRef = useRef<number | null>(null);
  const rosterIdsRef = useRef<number[]>([]);
  const filtersRef = useRef(filters);
  const memberLoadFailedRef = useRef(false);
  const membersReadyRef = useRef(false);
  const sessionRef = useRef<GroupSessionBody | null>(null);
  const membersRef = useRef<GroupMemberBody[]>([]);
  groupIdRef.current = activeGroup?.id ?? null;
  sessionActiveRef.current = Boolean(session?.active);
  sessionRef.current = session;
  membersRef.current = members;
  rosterIdsRef.current = rosterIds;
  filtersRef.current = filters;
  rosterGroupIdRef.current = rosterGroupId;
  membersReadyRef.current = Boolean(activeGroup && rosterGroupId === activeGroup.id);

  const playerCountOverride = filters.playerCountOverride;
  const finderMode = filters.mode;
  const finderOwnership = filters.ownership;
  const finderStatuses = filters.statuses;
  const excludePlaying = filters.excludePlaying;
  const excludePlayed = filters.excludePlayed;
  const finderShowDismissed = filters.showDismissed;
  const finderTags = filters.tags;
  const includeUnknownPlayerCount = filters.includeUnknownPlayerCount;

  function beginSessionWrite() {
    sessionGenRef.current += 1;
    sessionWritesRef.current += 1;
  }

  function endSessionWrite() {
    sessionWritesRef.current = Math.max(0, sessionWritesRef.current - 1);
  }

  const applySession = useCallback((next: GroupSessionBody) => {
    sessionActiveRef.current = next.active;
    sessionRef.current = next;
    setSession(next);
    if (next.active && membersReadyRef.current) {
      setRosterIds((prev) => {
        const roster = next.roster ?? [];
        return prev.length === roster.length && prev.every((id, index) => id === roster[index])
          ? prev
          : roster;
      });
      return;
    }
    if (!next.active && membersReadyRef.current) {
      setRosterIds((prev) => keepCurrentRosterMembers(prev, membersRef.current));
    }
  }, []);

  const loadMembers = useCallback(
    async (groupId: number) => {
      const gen = membersGenRef.current + 1;
      membersGenRef.current = gen;
      const result = await getGroup({ path: { id: groupId } });
      if (result.response?.status === 401) {
        pollStoppedRef.current = true;
        onUnauthorized();
        return;
      }
      if (!mountedRef.current || groupIdRef.current !== groupId || membersGenRef.current !== gen) {
        return;
      }
      if (result.data) {
        const nextMembers = result.data.members ?? [];
        membersRef.current = nextMembers;
        setMembers(nextMembers);
        memberLoadFailedRef.current = false;
        membersReadyRef.current = true;
        onError(null);
        if (rosterGroupIdRef.current !== groupId) {
          rosterGroupIdRef.current = groupId;
          setRosterGroupId(groupId);
          if (sessionActiveRef.current) {
            setRosterIds(sessionRef.current?.roster ?? []);
          } else {
            setRosterIds(nextMembers.map((member) => member.id));
          }
          return;
        }
        if (!sessionActiveRef.current) {
          setRosterIds((prev) => keepCurrentRosterMembers(prev, nextMembers));
        }
        return;
      }
      if (result.error) {
        memberLoadFailedRef.current = true;
        onError(errorDetail(result.error, "Could not load Group"));
      }
    },
    [onError, onUnauthorized],
  );

  const loadSession = useCallback(
    async (groupId: number) => {
      const gen = sessionGenRef.current;
      sessionPollGenRef.current += 1;
      const pollGen = sessionPollGenRef.current;
      const writes = sessionWritesRef.current;
      const result = await getGroupSession({ path: { id: groupId } });
      if (result.response?.status === 401) {
        pollStoppedRef.current = true;
        onUnauthorized();
        return null;
      }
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
    [applySession, onError, onUnauthorized],
  );

  const loadSessionFinder = useCallback(
    async (groupId: number, roster: number[]) => {
      const snapshot = filtersRef.current;
      const override = Number(snapshot.playerCountOverride);
      finderGenRef.current += 1;
      const gen = finderGenRef.current;
      if (roster.length === 0) {
        setFinderGames([]);
        return;
      }
      const result = await listSessionFinder({
        path: { id: groupId },
        query: {
          memberIds: roster.join(",") || undefined,
          playerCount: Number.isInteger(override) && override > 0 ? override : undefined,
          mode: snapshot.mode,
          ownership: snapshot.ownership,
          statuses: snapshot.statuses.join(",") || undefined,
          excludePlaying: snapshot.excludePlaying,
          excludePlayed: snapshot.excludePlayed,
          showDismissed: snapshot.showDismissed,
          tags: snapshot.tags.join(",") || undefined,
          includeUnknownPlayerCount: snapshot.includeUnknownPlayerCount,
        },
      });
      if (result.response?.status === 401) {
        pollStoppedRef.current = true;
        onUnauthorized();
        return;
      }
      if (!mountedRef.current || groupIdRef.current !== groupId || finderGenRef.current !== gen) {
        return;
      }
      if (result.data) {
        if (!memberLoadFailedRef.current) {
          onError(null);
        }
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
    [onError, onUnauthorized],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!activeGroup) {
      setMembers([]);
      membersRef.current = [];
      memberLoadFailedRef.current = false;
      membersReadyRef.current = false;
      setRosterIds([]);
      setRosterGroupId(null);
      rosterGroupIdRef.current = null;
      setSession(null);
      sessionRef.current = null;
      return;
    }
    if (rosterGroupId !== activeGroup.id) {
      setMembers([]);
      membersRef.current = [];
      memberLoadFailedRef.current = false;
      membersReadyRef.current = false;
      setRosterIds([]);
      setRosterGroupId(null);
      rosterGroupIdRef.current = null;
      sessionRef.current = null;
      setFilters(defaultFilters);
      setKnownFinderTags([]);
      setSession(null);
      sessionActiveRef.current = false;
    }
  }, [activeGroup, rosterGroupId]);

  useEffect(() => {
    if (hidden || !activeGroup) {
      return;
    }
    void loadMembers(activeGroup.id);
    void loadSession(activeGroup.id);
  }, [activeGroup, loadMembers, loadSession, hidden]);

  useEffect(() => {
    if (hidden || !activeGroup || rosterGroupId !== activeGroup.id || rosterIds.length === 0) {
      return;
    }
    void loadSessionFinder(activeGroup.id, rosterIds);
  }, [activeGroup, rosterGroupId, rosterIds, filters, loadSessionFinder, hidden]);

  useEffect(() => {
    if (hidden || !activeGroup) {
      return;
    }
    const groupId = activeGroup.id;
    let timer: ReturnType<SessionFinderClock["setTimeout"]> | undefined;

    function poll() {
      if (pollStoppedRef.current) {
        stopTimer();
        return;
      }
      void loadMembers(groupId);
      void loadSession(groupId);
      if (membersReadyRef.current && rosterIdsRef.current.length > 0) {
        void loadSessionFinder(groupId, rosterIdsRef.current);
      }
    }

    function startTimer() {
      if (timer !== undefined || pollStoppedRef.current || visibility.hidden()) {
        return;
      }
      timer = clock.setTimeout(() => {
        timer = undefined;
        poll();
        startTimer();
      }, SESSION_POLL_MS);
    }

    function stopTimer() {
      if (timer === undefined) {
        return;
      }
      clock.clearTimeout(timer);
      timer = undefined;
    }

    function onVisibility() {
      if (visibility.hidden()) {
        stopTimer();
        return;
      }
      poll();
      startTimer();
    }

    startTimer();
    const unsubscribe = visibility.subscribe(onVisibility);
    return () => {
      stopTimer();
      unsubscribe();
    };
  }, [activeGroup, clock, visibility, loadMembers, loadSession, loadSessionFinder, hidden]);

  async function refreshFinder() {
    if (!activeGroup || rosterIds.length === 0) {
      return;
    }
    await loadSessionFinder(activeGroup.id, rosterIds);
  }

  async function startSession() {
    if (!activeGroup || rosterGroupId !== activeGroup.id) {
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
      applySession({ active: false, roster: [], signals: [] });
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

  const membersReady = Boolean(activeGroup && rosterGroupId === activeGroup.id);
  const proposedId = session?.active ? session.proposedGameId : undefined;
  const onRoster = Boolean(
    membersReady && session?.active && (session.roster ?? []).includes(userId),
  );

  if (hidden) {
    return null;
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
            {members.map((member) => {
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
                onChange={(event) =>
                  setFilters((prev) => ({ ...prev, playerCountOverride: event.target.value }))
                }
              />
            </label>
            {!membersReady ? null : session?.active && (session.roster ?? []).includes(userId) ? (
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
                  onClick={() => setFilters((prev) => ({ ...prev, mode }))}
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
                  onClick={() => setFilters((prev) => ({ ...prev, ownership: value }))}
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
                    setFilters((prev) => ({
                      ...prev,
                      statuses: prev.statuses.includes(status)
                        ? prev.statuses.filter((item) => item !== status)
                        : [...prev.statuses, status],
                    }))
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
                  setFilters((prev) => ({
                    ...prev,
                    statuses: prev.statuses.includes("unset")
                      ? prev.statuses.filter((item) => item !== "unset")
                      : [...prev.statuses, "unset"],
                  }))
                }
              >
                Untracked
              </button>
              <button
                type="button"
                className={excludePlaying ? "chip exclude active" : "chip exclude"}
                aria-pressed={excludePlaying}
                data-testid="session-exclude-playing"
                onClick={() =>
                  setFilters((prev) => ({ ...prev, excludePlaying: !prev.excludePlaying }))
                }
              >
                Exclude Playing
              </button>
              <button
                type="button"
                className={excludePlayed ? "chip exclude active" : "chip exclude"}
                aria-pressed={excludePlayed}
                data-testid="session-exclude-played"
                onClick={() =>
                  setFilters((prev) => ({ ...prev, excludePlayed: !prev.excludePlayed }))
                }
              >
                Exclude Played
              </button>
              <button
                type="button"
                className="btn"
                role="switch"
                aria-checked={finderShowDismissed}
                data-testid="session-show-dismissed"
                onClick={() =>
                  setFilters((prev) => ({ ...prev, showDismissed: !prev.showDismissed }))
                }
              >
                Show dismissed: {finderShowDismissed ? "on" : "off"}
              </button>
              <button
                type="button"
                className="btn"
                role="switch"
                aria-checked={includeUnknownPlayerCount}
                data-testid="session-include-unknown"
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    includeUnknownPlayerCount: !prev.includeUnknownPlayerCount,
                  }))
                }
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
                    setFilters((prev) => ({
                      ...prev,
                      tags: prev.tags.includes(tag)
                        ? prev.tags.filter((item) => item !== tag)
                        : [...prev.tags, tag],
                    }))
                  }
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
          {!membersReady ? null : finderGames.length === 0 ? (
            <p className="lede" data-testid="session-finder-empty">
              No Games match tonight&apos;s roster and filters.
            </p>
          ) : (
            <ul className="games-list" data-testid="session-finder-list">
              {finderGames.map((game) => {
                const signal = mySignal(session, userId, game.id);
                const rowClass = [
                  "game-row",
                  "session-row",
                  game.vetoCount > 0 || game.passCount > 0 ? "vetoed" : "",
                  proposedId === game.id ? "proposed" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const myInterest = game.standingInterest ?? "unset";
                const summary = summaryCounts(game);
                const marks = otherRosterMarks(game, userId, session, members, rosterIds);
                return (
                  <li key={game.id} className={rowClass} data-testid={`session-row-${game.id}`}>
                    <button
                      type="button"
                      className="session-open"
                      data-testid={`session-open-${game.id}`}
                      onClick={() => onOpenGame?.(game.id)}
                    >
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
                          <span
                            className={`badge interest-${myInterest}`}
                            data-testid={`session-my-interest-${game.id}`}
                          >
                            {standingInterestLabel(game.standingInterest)}
                          </span>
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
                        {marks.length > 0 ? (
                          <span className="session-member-strip">
                            {marks.map((mark) => (
                              <span
                                key={mark.userId}
                                className="session-member-chip"
                                data-testid={`session-member-chip-${game.id}-${mark.userId}`}
                              >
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
                        ) : null}
                        {summary.length > 0 ? (
                          <span
                            className="session-summary"
                            data-testid={`session-consensus-${game.id}`}
                          >
                            {summary.map((item) => (
                              <span key={item.label} className={item.className}>
                                {item.count} {item.label}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    {onRoster ? (
                      <span className="session-actions">
                        <button
                          type="button"
                          className={`chip session-boost${signal === "boost" ? " active" : ""}`}
                          aria-pressed={signal === "boost"}
                          data-testid={`session-boost-${game.id}`}
                          onClick={() => void toggleSignal(game.id, "boost")}
                        >
                          Boost
                        </button>
                        <button
                          type="button"
                          className={`chip session-veto${signal === "veto" ? " active" : ""}`}
                          aria-pressed={signal === "veto"}
                          data-testid={`session-veto-${game.id}`}
                          onClick={() => void toggleSignal(game.id, "veto")}
                        >
                          Veto
                        </button>
                        <button
                          type="button"
                          className="btn primary"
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
    </section>
  );
}
