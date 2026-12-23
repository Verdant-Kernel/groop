import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { errorDetail, setOrClearGroupGameStatus, setOrClearStandingInterest } from "../api/client";
import {
  addGroupGameTag,
  addManualOwnership,
  getGroupGame,
  listGroupGames,
  listGroupUpcoming,
  refreshGameMetadata,
  removeGroupGameTag,
  removeManualOwnership,
  resetMetadataCorrection,
  upsertMetadataCorrection,
} from "../api/gen/sdk.gen";
import type {
  GroupGameDetailBody,
  GroupGameListItem,
  GroupListItem,
  ListGroupGamesData,
  UpdateGroupGameStatusInputBodyWritable,
  UpdateStandingInterestInputBodyWritable,
} from "../api/gen/types.gen";
import {
  formatDomainLabel,
  GameBadges,
  GROUP_STATUSES,
  ICON_PROPS,
  SearchField,
  STANDING_INTERESTS,
} from "../ui";
import {
  buildDetailCorrectionInput,
  buildNeedsInfoCorrectionInput,
  formatReleaseDate,
  formatSourceRecord,
} from "./metadata-correction";

export type GamePoolView = "games" | "upcoming" | "needs-info";

export interface GamePoolWorkspaceProps {
  activeGroup: GroupListItem | null;
  view: GamePoolView;
  hidden?: boolean;
  gameId?: number | null;
  backLabel?: string;
  onBack?: () => void;
  onOpenGame?: (groupId: number, gameId: number) => void;
  onNeedsInfoCountChange: (count: number) => void;
  onError: (message: string | null) => void;
}

export async function fetchNeedsInfoCount(
  groupId: number,
): Promise<{ count: number; error?: string }> {
  const result = await listGroupGames({ path: { id: groupId }, query: { needsInfo: true } });
  if (result.data) {
    return { count: result.data.length };
  }
  return { count: 0, error: errorDetail(result.error, "Could not load Needs Info") };
}

function omitDraft<T>(prev: Record<number, T>, gameId: number): Record<number, T> {
  if (!(gameId in prev)) {
    return prev;
  }
  const next = { ...prev };
  delete next[gameId];
  return next;
}

const GAME_ROW_LEAVE_MS = 180;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function gamesListTags(tagsCSV: string | undefined, alias: string | undefined): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const part of (tagsCSV ?? "").split(",")) {
    const value = part.trim().toLowerCase();
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    tags.push(value);
  }
  const one = (alias ?? "").trim().toLowerCase();
  if (one && !seen.has(one)) {
    tags.push(one);
  }
  return tags;
}

function gamesModeOK(game: GroupGameListItem, mode: string): boolean {
  const modes = game.modes ?? [];
  const hasMode = (...wants: string[]) =>
    modes.some((item) => wants.some((want) => item.trim().toLowerCase() === want));
  if (mode === "coop") {
    return !game.singlePlayerOnly && (Boolean(game.multiplayerViaMod) || hasMode("coop", "co-op"));
  }
  return !game.singlePlayerOnly && hasMode("pvp", "competitive");
}

function gameHasListTag(game: GroupGameListItem, want: string): boolean {
  return (
    (game.customTags ?? []).some((tag) => tag.toLowerCase() === want) ||
    (game.tags ?? []).some((tag) => tag.toLowerCase() === want)
  );
}

function defaultVisiblePool(
  games: GroupGameListItem[],
  showSinglePlayer: boolean,
  showDismissed: boolean,
): GroupGameListItem[] {
  return games.filter(
    (game) =>
      (showSinglePlayer || !game.singlePlayerOnly) &&
      (showDismissed || game.groupStatus !== "dismissed"),
  );
}

function collectUniqueTags(values: string[]): string[] {
  const labels = new Map<string, string>();
  for (const value of values) {
    const label = value.trim();
    const key = label.toLowerCase();
    if (!key || labels.has(key)) {
      continue;
    }
    labels.set(key, label);
  }
  return [...labels.values()];
}

function popularMetadataTags(games: GroupGameListItem[]): string[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const game of games) {
    for (const label of collectUniqueTags(game.tags ?? [])) {
      const key = label.toLowerCase();
      const current = counts.get(key);
      if (current) {
        current.count += 1;
      } else {
        counts.set(key, { label, count: 1 });
      }
    }
  }
  return [...counts.values()]
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label))
    .slice(0, 5)
    .map((item) => item.label);
}

function tagSelected(selected: string[], tag: string): boolean {
  const key = tag.toLowerCase();
  return selected.some((item) => item.toLowerCase() === key);
}

function listItemFromDetail(detail: GroupGameDetailBody): GroupGameListItem {
  return {
    cap: detail.cap,
    coverUrl: detail.coverUrl,
    customTags: detail.customTags,
    enrichmentStatus: detail.enrichmentStatus,
    freeToPlay: detail.freeToPlay,
    groupStatus: detail.groupStatus,
    id: detail.id,
    manualOwnedByMe: detail.manualOwnedByMe,
    modNote: detail.modNote,
    modes: detail.modes,
    modesSource: detail.modesSource,
    multiplayerViaMod: detail.multiplayerViaMod,
    name: detail.name,
    ownedByMe: detail.ownedByMe,
    ownerCount: detail.ownerCount,
    owners: detail.owners,
    recentTransition: detail.recentTransition,
    releaseDate: detail.releaseDate,
    releaseStage: detail.releaseStage,
    singleCopyFriendsPass: detail.singleCopyFriendsPass,
    singlePlayerOnly: detail.singlePlayerOnly,
    standingInterest: detail.standingInterest,
    steamAppId: detail.steamAppId,
    tags: detail.tags,
  };
}

export function GamePoolWorkspace({
  activeGroup,
  view,
  hidden = false,
  gameId = null,
  backLabel = "Back to Games",
  onBack,
  onOpenGame,
  onNeedsInfoCountChange,
  onError,
}: GamePoolWorkspaceProps) {
  const [groupGames, setGroupGames] = useState<GroupGameListItem[]>([]);
  const [upcomingGames, setUpcomingGames] = useState<GroupGameListItem[]>([]);
  const [needsInfoGames, setNeedsInfoGames] = useState<GroupGameListItem[]>([]);
  const [gamesSearch, setGamesSearch] = useState("");
  const [showSinglePlayer, setShowSinglePlayer] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const [interestFilter, setInterestFilter] = useState("");
  const [modeFilter, setModeFilter] = useState("");
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [tagPickerSearch, setTagPickerSearch] = useState("");
  const [gamesPool, setGamesPool] = useState<GroupGameListItem[]>([]);
  const [selectedGame, setSelectedGame] = useState<GroupGameDetailBody | null>(null);
  const [gamesBusy, setGamesBusy] = useState(false);
  const [gamesLoading, setGamesLoading] = useState(true);
  const [customTagDraft, setCustomTagDraft] = useState("");
  const [needsOnlineMax, setNeedsOnlineMax] = useState<Record<number, string>>({});
  const [needsCoopMax, setNeedsCoopMax] = useState<Record<number, string>>({});
  const [needsFreeToPlay, setNeedsFreeToPlay] = useState<Record<number, boolean>>({});
  const [needsFriendsPass, setNeedsFriendsPass] = useState<Record<number, boolean>>({});
  const [correctionOnlineMax, setCorrectionOnlineMax] = useState("");
  const [correctionCoopMax, setCorrectionCoopMax] = useState("");
  const [correctionLanMax, setCorrectionLanMax] = useState("");
  const [correctionLocalMax, setCorrectionLocalMax] = useState("");
  const [correctionFreeToPlay, setCorrectionFreeToPlay] = useState(false);
  const [correctionFriendsPass, setCorrectionFriendsPass] = useState(false);
  const [correctionViaMod, setCorrectionViaMod] = useState(false);
  const [correctionModNote, setCorrectionModNote] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [leavingGameIds, setLeavingGameIds] = useState<number[]>([]);
  const mountedRef = useRef(false);
  const gamesGenRef = useRef(0);
  const poolGenRef = useRef(0);
  const localSaveGenRef = useRef(0);
  const localGameSavesRef = useRef<Record<number, { gen: number; game: GroupGameListItem }>>({});
  const listLoadDoneGenRef = useRef(0);
  const interestSaveGenRef = useRef<Record<number, number>>({});
  const interestSaveChainRef = useRef<Record<number, Promise<void>>>({});
  const leaveTimersRef = useRef<Record<number, number>>({});
  const upcomingGenRef = useRef(0);
  const needsInfoGenRef = useRef(0);
  const detailGenRef = useRef(0);
  const onErrorRef = useRef(onError);
  const onNeedsInfoCountChangeRef = useRef(onNeedsInfoCountChange);
  const onOpenGameRef = useRef(onOpenGame);
  const onBackRef = useRef(onBack);
  const groupIdRef = useRef(activeGroup?.id ?? null);
  const openGameIdRef = useRef<number | null>(null);
  const prevGameIdRef = useRef<number | null>(gameId);
  const prevViewRef = useRef(view);
  onErrorRef.current = onError;
  onNeedsInfoCountChangeRef.current = onNeedsInfoCountChange;
  onOpenGameRef.current = onOpenGame;
  onBackRef.current = onBack;
  groupIdRef.current = activeGroup?.id ?? null;

  const groupId = activeGroup?.id ?? null;

  function stale(genRef: { current: number }, gen: number) {
    return !mountedRef.current || genRef.current !== gen;
  }

  const currentGamesListQuery = useCallback((): NonNullable<ListGroupGamesData["query"]> => {
    return {
      q: gamesSearch || undefined,
      includeSinglePlayer: showSinglePlayer,
      status: statusFilter || undefined,
      interest: interestFilter || undefined,
      mode: modeFilter || undefined,
      tags: tagFilters.length > 0 ? tagFilters.join(",") : undefined,
      showDismissed,
    };
  }, [
    gamesSearch,
    showSinglePlayer,
    statusFilter,
    interestFilter,
    modeFilter,
    tagFilters,
    showDismissed,
  ]);
  const gamesQueryRef = useRef(currentGamesListQuery);
  gamesQueryRef.current = currentGamesListQuery;

  function overlayLocalSaves(games: GroupGameListItem[], startedAt: number) {
    return games.map((game) => {
      const local = localGameSavesRef.current[game.id];
      return local && local.gen > startedAt ? local.game : game;
    });
  }

  const loadGamesPool = useCallback(async (id: number) => {
    const gen = ++poolGenRef.current;
    const saveAtStart = localSaveGenRef.current;
    const result = await listGroupGames({
      path: { id },
      query: { includeSinglePlayer: true, showDismissed: true },
    });
    if (stale(poolGenRef, gen)) {
      return;
    }
    if (result.data) {
      setGamesPool(overlayLocalSaves(result.data, saveAtStart));
      return;
    }
    if (result.error) {
      onErrorRef.current(errorDetail(result.error, "Could not load Games"));
    }
  }, []);

  const loadGroupGames = useCallback(
    async (id: number) => {
      const gen = ++gamesGenRef.current;
      const saveAtStart = localSaveGenRef.current;
      setGamesLoading(true);
      try {
        const query = currentGamesListQuery();
        const result = await listGroupGames({
          path: { id },
          query,
        });
        if (stale(gamesGenRef, gen)) {
          return;
        }
        if (result.data) {
          for (const timer of Object.values(leaveTimersRef.current)) {
            window.clearTimeout(timer);
          }
          leaveTimersRef.current = {};
          setLeavingGameIds([]);
          const next = overlayLocalSaves(result.data, saveAtStart).filter((game) =>
            gameMatchesCurrentFilters(game),
          );
          const seen = new Set(next.map((game) => game.id));
          for (const local of Object.values(localGameSavesRef.current)) {
            if (
              local.gen > saveAtStart &&
              !seen.has(local.game.id) &&
              gameMatchesCurrentFilters(local.game)
            ) {
              next.push(local.game);
              seen.add(local.game.id);
            }
          }
          next.sort((left, right) => left.name.localeCompare(right.name));
          setGroupGames(next);
          listLoadDoneGenRef.current = gen;
          return;
        }
        setGroupGames([]);
        if (result.error) {
          onErrorRef.current(errorDetail(result.error, "Could not load Games"));
        }
      } finally {
        if (!stale(gamesGenRef, gen)) {
          setGamesLoading(false);
        }
      }
    },
    [currentGamesListQuery],
  );

  const loadUpcoming = useCallback(async (id: number) => {
    const gen = ++upcomingGenRef.current;
    const result = await listGroupUpcoming({ path: { id } });
    if (stale(upcomingGenRef, gen)) {
      return;
    }
    if (result.data) {
      setUpcomingGames(result.data);
      return;
    }
    setUpcomingGames([]);
    if (result.error) {
      onErrorRef.current(errorDetail(result.error, "Could not load Upcoming & Early Access"));
    }
  }, []);

  const loadNeedsInfo = useCallback(async (id: number) => {
    const gen = ++needsInfoGenRef.current;
    const result = await listGroupGames({ path: { id }, query: { needsInfo: true } });
    if (stale(needsInfoGenRef, gen)) {
      return;
    }
    if (result.data) {
      setNeedsInfoGames(result.data);
      onNeedsInfoCountChangeRef.current(result.data.length);
      return;
    }
    setNeedsInfoGames([]);
    onNeedsInfoCountChangeRef.current(0);
    if (result.error) {
      onErrorRef.current(errorDetail(result.error, "Could not load Needs Info"));
    }
  }, []);

  const refreshOpenGame = useCallback(async (id: number, gameId: number) => {
    if (openGameIdRef.current !== gameId) {
      return;
    }
    const gen = ++detailGenRef.current;
    const detail = await getGroupGame({ path: { id, gameId } });
    if (stale(detailGenRef, gen) || openGameIdRef.current !== gameId) {
      return;
    }
    if (detail.data) {
      setSelectedGame(detail.data);
    }
  }, []);

  const reloadAfterChange = useCallback(
    async (gameId?: number) => {
      if (!mountedRef.current) {
        return;
      }
      setReloadTick((tick) => tick + 1);
      const id = groupIdRef.current;
      if (id == null || gameId == null || openGameIdRef.current !== gameId) {
        return;
      }
      await refreshOpenGame(id, gameId);
    },
    [refreshOpenGame],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timer of Object.values(leaveTimersRef.current)) {
        window.clearTimeout(timer);
      }
      leaveTimersRef.current = {};
    };
  }, []);

  function gameMatchesCurrentFilters(
    game: GroupGameListItem,
    options?: { ignoreInterest?: boolean },
  ) {
    const query = gamesQueryRef.current();
    const q = (query.q ?? "").trim().toLowerCase();
    if (q && !game.name.toLowerCase().includes(q)) {
      return false;
    }
    if (!query.includeSinglePlayer && game.singlePlayerOnly) {
      return false;
    }
    const status = (query.status ?? "").trim().toLowerCase();
    const dismissedVisible = Boolean(query.showDismissed) || status === "dismissed";
    if (!dismissedVisible && game.groupStatus === "dismissed") {
      return false;
    }
    if (status === "unset") {
      if (game.groupStatus) {
        return false;
      }
    } else if (status && game.groupStatus !== status) {
      return false;
    }
    if (!options?.ignoreInterest) {
      const interest = (query.interest ?? "").trim().toLowerCase();
      if (interest === "unset") {
        if (game.standingInterest) {
          return false;
        }
      } else if (interest && game.standingInterest !== interest) {
        return false;
      }
    }
    const mode = (query.mode ?? "").trim().toLowerCase();
    if ((mode === "coop" || mode === "pvp") && !gamesModeOK(game, mode)) {
      return false;
    }
    const tags = gamesListTags(query.tags, query.tag);
    return tags.every((tag) => gameHasListTag(game, tag));
  }

  const unsetCount = gamesPool.filter(
    (game) => gameMatchesCurrentFilters(game, { ignoreInterest: true }) && !game.standingInterest,
  ).length;
  const visiblePool = defaultVisiblePool(gamesPool, showSinglePlayer, showDismissed);
  const popularTags = popularMetadataTags(visiblePool);
  const customTagChoices = collectUniqueTags(
    gamesPool.flatMap((game) => game.customTags ?? []),
  ).sort((left, right) => left.localeCompare(right));
  const shortcutTagKeys = new Set(
    [...popularTags, ...customTagChoices].map((tag) => tag.toLowerCase()),
  );
  const pickerOnlySelected = tagFilters.filter((tag) => !shortcutTagKeys.has(tag.toLowerCase()));
  const pickerQuery = tagPickerSearch.trim().toLowerCase();
  const pickerTags = collectUniqueTags([
    ...visiblePool.flatMap((game) => game.tags ?? []),
    ...visiblePool.flatMap((game) => game.customTags ?? []),
  ])
    .filter((tag) => !tagSelected(tagFilters, tag))
    .filter((tag) => Boolean(pickerQuery) && tag.toLowerCase().includes(pickerQuery))
    .sort((left, right) => left.localeCompare(right));

  function toggleTagFilter(tag: string) {
    setTagFilters((prev) =>
      tagSelected(prev, tag)
        ? prev.filter((item) => item.toLowerCase() !== tag.toLowerCase())
        : [...prev, tag],
    );
  }

  function dropLeavingGame(gameId: number) {
    setGroupGames((prev) => prev.filter((game) => game.id !== gameId));
    setLeavingGameIds((prev) => prev.filter((id) => id !== gameId));
    delete leaveTimersRef.current[gameId];
  }

  function leaveGamesList(gameId: number) {
    if (prefersReducedMotion()) {
      dropLeavingGame(gameId);
      return;
    }
    const row = document.querySelector<HTMLElement>(`[data-game-row="${gameId}"]`);
    if (row) {
      row.style.maxHeight = `${row.scrollHeight}px`;
    }
    setLeavingGameIds((prev) => (prev.includes(gameId) ? prev : [...prev, gameId]));
    if (leaveTimersRef.current[gameId] != null) {
      return;
    }
    leaveTimersRef.current[gameId] = window.setTimeout(() => {
      if (!mountedRef.current) {
        return;
      }
      dropLeavingGame(gameId);
    }, GAME_ROW_LEAVE_MS);
  }

  useEffect(() => {
    if (hidden || groupId == null || view !== "games") {
      return;
    }
    void loadGroupGames(groupId);
    return () => {
      gamesGenRef.current += 1;
    };
  }, [hidden, groupId, view, loadGroupGames, reloadTick]);

  useEffect(() => {
    if (hidden || groupId == null || view !== "games") {
      return;
    }
    void loadGamesPool(groupId);
    return () => {
      poolGenRef.current += 1;
    };
  }, [hidden, groupId, view, loadGamesPool, showSinglePlayer, showDismissed, reloadTick]);

  useEffect(() => {
    if (hidden || groupId == null || view !== "upcoming") {
      return;
    }
    void loadUpcoming(groupId);
    return () => {
      upcomingGenRef.current += 1;
    };
  }, [hidden, groupId, view, loadUpcoming, reloadTick]);

  useEffect(() => {
    if (groupId == null) {
      return;
    }
    void loadNeedsInfo(groupId);
    return () => {
      needsInfoGenRef.current += 1;
    };
  }, [hidden, groupId, view, loadNeedsInfo, reloadTick]);

  useEffect(() => {
    if (!selectedGame) {
      return;
    }
    const correction = selectedGame.correction;
    setCorrectionOnlineMax(correction?.onlineMax != null ? String(correction.onlineMax) : "");
    setCorrectionCoopMax(correction?.onlineCoopMax != null ? String(correction.onlineCoopMax) : "");
    setCorrectionLanMax(correction?.lanMax != null ? String(correction.lanMax) : "");
    setCorrectionLocalMax(correction?.localMax != null ? String(correction.localMax) : "");
    setCorrectionFreeToPlay(selectedGame.freeToPlay);
    setCorrectionFriendsPass(selectedGame.singleCopyFriendsPass);
    setCorrectionViaMod(selectedGame.multiplayerViaMod);
    setCorrectionModNote(correction?.modNote ?? "");
  }, [selectedGame]);

  useEffect(() => {
    const prevGameId = prevGameIdRef.current;
    const prevView = prevViewRef.current;
    prevGameIdRef.current = gameId;
    prevViewRef.current = view;
    if (gameId === null) {
      if (prevGameId !== null || prevView !== view) {
        openGameIdRef.current = null;
        setSelectedGame(null);
      }
      return;
    }
    if (hidden || groupId == null) {
      return;
    }
    if (selectedGame?.id === gameId) {
      return;
    }
    const gen = ++detailGenRef.current;
    void (async () => {
      const result = await getGroupGame({
        path: { id: groupId, gameId },
      });
      if (stale(detailGenRef, gen)) {
        return;
      }
      if (!result.data) {
        onErrorRef.current(errorDetail(result.error, "Could not load Game"));
        return;
      }
      openGameIdRef.current = result.data.id;
      setSelectedGame(result.data);
    })();
    return () => {
      detailGenRef.current += 1;
    };
  }, [hidden, groupId, gameId, selectedGame?.id, view]);

  async function openGame(gameId: number) {
    if (groupId == null) {
      return;
    }
    const gen = ++detailGenRef.current;
    onErrorRef.current(null);
    const result = await getGroupGame({ path: { id: groupId, gameId } });
    if (stale(detailGenRef, gen)) {
      return;
    }
    if (!result.data) {
      onErrorRef.current(errorDetail(result.error, "Could not load Game"));
      return;
    }
    openGameIdRef.current = result.data.id;
    setSelectedGame(result.data);
    onOpenGameRef.current?.(groupId, result.data.id);
  }

  function closeGame() {
    openGameIdRef.current = null;
    setSelectedGame(null);
    onBackRef.current?.();
  }

  function applyOpenGame(gameId: number, detail: GroupGameDetailBody) {
    if (openGameIdRef.current !== gameId) {
      return;
    }
    setSelectedGame(detail);
  }

  async function handleGroupStatus(
    status: UpdateGroupGameStatusInputBodyWritable["status"] | null,
  ) {
    if (!selectedGame || groupId == null) {
      return;
    }
    onErrorRef.current(null);
    const result = await setOrClearGroupGameStatus(groupId, selectedGame.id, status);
    if (!mountedRef.current) {
      return;
    }
    if (!result.data) {
      onErrorRef.current(errorDetail(result.error, "Could not update Group Status"));
      return;
    }
    applyOpenGame(selectedGame.id, result.data);
    await reloadAfterChange(selectedGame.id);
  }

  async function handleStandingInterest(
    interest: UpdateStandingInterestInputBodyWritable["interest"] | null,
  ) {
    if (!selectedGame || groupId == null) {
      return;
    }
    onErrorRef.current(null);
    const result = await setOrClearStandingInterest(groupId, selectedGame.id, interest);
    if (!mountedRef.current) {
      return;
    }
    if (!result.data) {
      onErrorRef.current(errorDetail(result.error, "Could not update Standing Interest"));
      return;
    }
    applyOpenGame(selectedGame.id, result.data);
    localSaveGenRef.current += 1;
    localGameSavesRef.current[selectedGame.id] = {
      gen: localSaveGenRef.current,
      game: listItemFromDetail(result.data),
    };
    await reloadAfterChange(selectedGame.id);
  }

  async function handleRowStandingInterest(
    gameId: number,
    interest: UpdateStandingInterestInputBodyWritable["interest"] | null,
  ) {
    if (groupId == null) {
      return;
    }
    const gen = (interestSaveGenRef.current[gameId] ?? 0) + 1;
    interestSaveGenRef.current[gameId] = gen;
    const listGenAtSave = gamesGenRef.current;
    const previous = interestSaveChainRef.current[gameId] ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    interestSaveChainRef.current[gameId] = previous.then(() => current);
    await previous;
    try {
      if (!mountedRef.current || interestSaveGenRef.current[gameId] !== gen) {
        return;
      }
      onErrorRef.current(null);
      const result = await setOrClearStandingInterest(groupId, gameId, interest);
      if (!mountedRef.current) {
        return;
      }
      if (!result.data) {
        if (interestSaveGenRef.current[gameId] === gen) {
          onErrorRef.current(errorDetail(result.error, "Could not update Standing Interest"));
        }
        return;
      }
      const updated = listItemFromDetail(result.data);
      localSaveGenRef.current += 1;
      localGameSavesRef.current[gameId] = { gen: localSaveGenRef.current, game: updated };
      setGroupGames((prev) => {
        if (prev.some((game) => game.id === gameId)) {
          return prev.map((game) => (game.id === gameId ? updated : game));
        }
        if (!gameMatchesCurrentFilters(updated)) {
          return prev;
        }
        return [...prev, updated].sort((left, right) => left.name.localeCompare(right.name));
      });
      setGamesPool((prev) => prev.map((game) => (game.id === gameId ? updated : game)));
      if (!gameMatchesCurrentFilters(updated)) {
        if (listLoadDoneGenRef.current > listGenAtSave) {
          dropLeavingGame(gameId);
        } else {
          leaveGamesList(gameId);
        }
      }
    } finally {
      release();
    }
  }

  async function handleAddCustomTag() {
    if (!selectedGame || groupId == null) {
      return;
    }
    onErrorRef.current(null);
    const result = await addGroupGameTag({
      path: { id: groupId, gameId: selectedGame.id },
      body: { tag: customTagDraft },
    });
    if (!mountedRef.current) {
      return;
    }
    if (!result.data) {
      onErrorRef.current(errorDetail(result.error, "Could not add Custom Tag"));
      return;
    }
    setCustomTagDraft("");
    applyOpenGame(selectedGame.id, result.data);
    await reloadAfterChange(selectedGame.id);
  }

  async function handleRemoveCustomTag(tag: string) {
    if (!selectedGame || groupId == null) {
      return;
    }
    onErrorRef.current(null);
    const result = await removeGroupGameTag({
      path: { id: groupId, gameId: selectedGame.id, tag },
    });
    if (!mountedRef.current) {
      return;
    }
    if (result.error) {
      onErrorRef.current(errorDetail(result.error, "Could not remove Custom Tag"));
      return;
    }
    await reloadAfterChange(selectedGame.id);
  }

  async function handleToggleManualOwnership(gameId: number, currentlyManual: boolean) {
    if (groupId == null) {
      return;
    }
    onErrorRef.current(null);
    if (currentlyManual) {
      const result = await removeManualOwnership({ path: { gameId } });
      if (!mountedRef.current) {
        return;
      }
      if (result.error) {
        onErrorRef.current(errorDetail(result.error, "Could not remove manual Ownership"));
        return;
      }
    } else {
      const result = await addManualOwnership({ path: { gameId } });
      if (!mountedRef.current) {
        return;
      }
      if (result.error) {
        onErrorRef.current(errorDetail(result.error, "Could not add manual Ownership"));
        return;
      }
    }
    await reloadAfterChange(gameId);
  }

  async function handleRefreshMetadata() {
    if (!selectedGame || groupId == null) {
      return;
    }
    onErrorRef.current(null);
    setGamesBusy(true);
    try {
      const result = await refreshGameMetadata({ path: { gameId: selectedGame.id } });
      if (!mountedRef.current) {
        return;
      }
      if (!result.data) {
        onErrorRef.current(errorDetail(result.error, "Could not refresh metadata"));
        return;
      }
      await reloadAfterChange(selectedGame.id);
    } finally {
      if (mountedRef.current) {
        setGamesBusy(false);
      }
    }
  }

  function clearNeedsInfoDrafts(gameId: number) {
    setNeedsOnlineMax((prev) => omitDraft(prev, gameId));
    setNeedsCoopMax((prev) => omitDraft(prev, gameId));
    setNeedsFreeToPlay((prev) => omitDraft(prev, gameId));
    setNeedsFriendsPass((prev) => omitDraft(prev, gameId));
  }

  async function saveCorrection(
    gameId: number,
    body: Parameters<typeof upsertMetadataCorrection>[0]["body"],
    options?: { clearNeedsDrafts?: boolean },
  ) {
    if (groupId == null) {
      return;
    }
    onErrorRef.current(null);
    const result = await upsertMetadataCorrection({
      path: { id: groupId, gameId },
      body,
    });
    if (!mountedRef.current) {
      return;
    }
    if (!result.data) {
      onErrorRef.current(errorDetail(result.error, "Could not save Metadata Correction"));
      return;
    }
    if (options?.clearNeedsDrafts) {
      clearNeedsInfoDrafts(gameId);
    }
    applyOpenGame(gameId, result.data);
    await reloadAfterChange(gameId);
  }

  async function handleSaveCorrection() {
    if (!selectedGame) {
      return;
    }
    await saveCorrection(
      selectedGame.id,
      buildDetailCorrectionInput(selectedGame, {
        onlineMax: correctionOnlineMax,
        onlineCoopMax: correctionCoopMax,
        lanMax: correctionLanMax,
        localMax: correctionLocalMax,
        freeToPlay: correctionFreeToPlay,
        singleCopyFriendsPass: correctionFriendsPass,
        multiplayerViaMod: correctionViaMod,
        modNote: correctionModNote,
      }),
    );
  }

  async function handleResetCorrection() {
    if (!selectedGame || groupId == null) {
      return;
    }
    onErrorRef.current(null);
    const result = await resetMetadataCorrection({
      path: { id: groupId, gameId: selectedGame.id },
    });
    if (!mountedRef.current) {
      return;
    }
    if (!result.data) {
      onErrorRef.current(errorDetail(result.error, "Could not reset Metadata Correction"));
      return;
    }
    applyOpenGame(selectedGame.id, result.data);
    await reloadAfterChange(selectedGame.id);
  }

  if (hidden) {
    return null;
  }

  const detailMode = selectedGame !== null || gameId !== null;

  if (view === "upcoming" && !detailMode) {
    return (
      <section className="card wide" data-testid="view-upcoming">
        <h1>Upcoming & Early Access</h1>
        {!activeGroup ? (
          <p>Create or join a Group to track upcoming Games.</p>
        ) : upcomingGames.length === 0 ? (
          <p className="lede" data-testid="upcoming-empty">
            No Watching or tracked Upcoming or Early Access Games in this Group yet.
          </p>
        ) : (
          <ul className="games-list" data-testid="upcoming-list">
            {upcomingGames.map((game) => (
              <li key={game.id}>
                <button
                  type="button"
                  className="game-row"
                  data-testid={`upcoming-row-${game.id}`}
                  onClick={() => void openGame(game.id)}
                >
                  {game.coverUrl ? (
                    <img className="game-cover" src={game.coverUrl} alt="" />
                  ) : (
                    <span className="game-cover placeholder" />
                  )}
                  <span className="game-row-body">
                    <span className="game-title">
                      {game.name}
                      {game.groupStatus ? ` · ${formatDomainLabel(game.groupStatus)}` : ""}
                    </span>
                    <span className="game-meta">{formatDomainLabel(game.releaseStage)}</span>
                    <span className="game-meta" data-testid={`upcoming-date-${game.id}`}>
                      {game.releaseDate ? `Expected ${game.releaseDate}` : "Release date unknown"}
                    </span>
                    {game.recentTransition ? (
                      <span
                        className="stage-transition"
                        data-testid={`upcoming-transition-${game.id}`}
                      >
                        {formatDomainLabel(game.recentTransition.fromStage)} →{" "}
                        {formatDomainLabel(game.recentTransition.toStage)}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  if (view === "needs-info" && !detailMode) {
    return (
      <section className="card wide" data-testid="view-needs-info">
        <h1>Needs Info</h1>
        {!activeGroup ? (
          <p>Create or join a Group to backfill missing player counts.</p>
        ) : needsInfoGames.length === 0 ? (
          <p className="lede" data-testid="needs-info-empty">
            No Games in this Group are missing player-count data.
          </p>
        ) : (
          <ul className="games-list" data-testid="needs-info-list">
            {needsInfoGames.map((game) => (
              <li
                key={game.id}
                className="needs-info-row"
                data-testid={`needs-info-row-${game.id}`}
              >
                <strong>{game.name}</strong>
                <div className="settings-row">
                  <input
                    data-testid={`needs-info-online-max-${game.id}`}
                    inputMode="numeric"
                    placeholder="Online max"
                    value={needsOnlineMax[game.id] ?? ""}
                    onChange={(event) =>
                      setNeedsOnlineMax((prev) => ({ ...prev, [game.id]: event.target.value }))
                    }
                  />
                  <input
                    data-testid={`needs-info-coop-max-${game.id}`}
                    inputMode="numeric"
                    placeholder="Co-op max"
                    value={needsCoopMax[game.id] ?? ""}
                    onChange={(event) =>
                      setNeedsCoopMax((prev) => ({ ...prev, [game.id]: event.target.value }))
                    }
                  />
                  <label>
                    <input
                      type="checkbox"
                      data-testid={`needs-info-free-to-play-${game.id}`}
                      checked={needsFreeToPlay[game.id] ?? game.freeToPlay}
                      onChange={(event) =>
                        setNeedsFreeToPlay((prev) => ({
                          ...prev,
                          [game.id]: event.target.checked,
                        }))
                      }
                    />
                    Free to Play
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-testid={`needs-info-friends-pass-${game.id}`}
                      checked={needsFriendsPass[game.id] ?? game.singleCopyFriendsPass}
                      onChange={(event) =>
                        setNeedsFriendsPass((prev) => ({
                          ...prev,
                          [game.id]: event.target.checked,
                        }))
                      }
                    />
                    Friend&apos;s Pass
                  </label>
                  <button
                    type="button"
                    className="btn"
                    data-testid={`needs-info-save-${game.id}`}
                    onClick={() =>
                      void saveCorrection(
                        game.id,
                        buildNeedsInfoCorrectionInput(game, {
                          onlineMax: needsOnlineMax[game.id] ?? "",
                          onlineCoopMax: needsCoopMax[game.id] ?? "",
                          freeToPlay: needsFreeToPlay[game.id] ?? game.freeToPlay,
                          singleCopyFriendsPass:
                            needsFriendsPass[game.id] ?? game.singleCopyFriendsPass,
                        }),
                        { clearNeedsDrafts: true },
                      )
                    }
                  >
                    Save Metadata Correction
                  </button>
                  <button
                    type="button"
                    className="btn"
                    data-testid={`needs-info-single-player-${game.id}`}
                    onClick={() =>
                      void saveCorrection(
                        game.id,
                        { singlePlayerOnly: true },
                        { clearNeedsDrafts: true },
                      )
                    }
                  >
                    Mark single-player
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section className="card wide" data-testid="view-games" aria-busy={gamesLoading}>
      {detailMode ? null : <h1>Games</h1>}
      {!activeGroup ? (
        detailMode ? null : (
          <p>Create or join a Group to browse Games owned by Members.</p>
        )
      ) : (
        <>
          {detailMode ? null : (
            <>
              <div className="settings-row games-toolbar">
                <div className={gamesLoading ? "games-search busy" : "games-search"}>
                  <SearchField
                    testId="games-search"
                    value={gamesSearch}
                    placeholder="Search Games…"
                    onChange={setGamesSearch}
                  />
                  {gamesLoading ? (
                    <p className="lede games-loading" data-testid="games-loading">
                      <LoaderCircle {...ICON_PROPS} className="spin" />
                      Loading Games…
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="btn"
                  role="switch"
                  aria-checked={showSinglePlayer}
                  data-testid="show-single-player"
                  onClick={() => setShowSinglePlayer((open) => !open)}
                >
                  Show single-player games: {showSinglePlayer ? "on" : "off"}
                </button>
                <button
                  type="button"
                  className="btn"
                  role="switch"
                  aria-checked={showDismissed}
                  data-testid="show-dismissed"
                  onClick={() => setShowDismissed((open) => !open)}
                >
                  Show dismissed: {showDismissed ? "on" : "off"}
                </button>
              </div>
              <div className="filter-bar" data-testid="games-filters">
                <div className="filter-group" data-testid="games-filter-status">
                  <span className="filter-label">Group Status</span>
                  <div className="filter-options">
                    {GROUP_STATUSES.map((status) => (
                      <button
                        key={status}
                        type="button"
                        className={`${statusFilter === status ? "chip active" : "chip"} status-${status}`}
                        aria-pressed={statusFilter === status}
                        data-testid={`filter-status-${status}`}
                        onClick={() => setStatusFilter((prev) => (prev === status ? "" : status))}
                      >
                        {formatDomainLabel(status)}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={statusFilter === "unset" ? "chip active" : "chip"}
                      aria-pressed={statusFilter === "unset"}
                      data-testid="filter-status-unset"
                      onClick={() => setStatusFilter((prev) => (prev === "unset" ? "" : "unset"))}
                    >
                      Untracked
                    </button>
                  </div>
                </div>
                <div className="filter-group" data-testid="games-filter-interest">
                  <span className="filter-label">Standing Interest</span>
                  <div className="filter-options">
                    {STANDING_INTERESTS.map((interest) => (
                      <button
                        key={interest}
                        type="button"
                        className={`${interestFilter === interest ? "chip active" : "chip"} interest-${interest}`}
                        aria-pressed={interestFilter === interest}
                        data-testid={`filter-interest-${interest}`}
                        onClick={() =>
                          setInterestFilter((prev) => (prev === interest ? "" : interest))
                        }
                      >
                        {formatDomainLabel(interest)}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={interestFilter === "unset" ? "chip active" : "chip"}
                      aria-pressed={interestFilter === "unset"}
                      data-testid="filter-interest-unset"
                      onClick={() => setInterestFilter((prev) => (prev === "unset" ? "" : "unset"))}
                    >
                      Unset
                    </button>
                    <button
                      type="button"
                      className={interestFilter === "unset" ? "chip active" : "chip"}
                      aria-pressed={interestFilter === "unset"}
                      data-testid="filter-interest-unset-count"
                      onClick={() => setInterestFilter("unset")}
                    >
                      {unsetCount} unset
                    </button>
                  </div>
                </div>
                <div className="filter-group" data-testid="games-filter-mode">
                  <span className="filter-label">Mode</span>
                  <div className="filter-options">
                    <button
                      type="button"
                      className={modeFilter === "coop" ? "chip active" : "chip"}
                      aria-pressed={modeFilter === "coop"}
                      data-testid="filter-mode-coop"
                      onClick={() => setModeFilter((prev) => (prev === "coop" ? "" : "coop"))}
                    >
                      Co-op
                    </button>
                    <button
                      type="button"
                      className={modeFilter === "pvp" ? "chip active" : "chip"}
                      aria-pressed={modeFilter === "pvp"}
                      data-testid="filter-mode-pvp"
                      onClick={() => setModeFilter((prev) => (prev === "pvp" ? "" : "pvp"))}
                    >
                      PvP
                    </button>
                  </div>
                </div>
                <div className="filter-group" data-testid="games-filter-tags">
                  <span className="filter-label">Tags</span>
                  <div className="filter-options">
                    {popularTags.map((tag) => (
                      <button
                        key={`popular-${tag}`}
                        type="button"
                        className={tagSelected(tagFilters, tag) ? "chip active" : "chip"}
                        aria-pressed={tagSelected(tagFilters, tag)}
                        data-testid={`filter-tag-${tag}`}
                        onClick={() => toggleTagFilter(tag)}
                      >
                        {tag}
                      </button>
                    ))}
                    {customTagChoices
                      .filter(
                        (tag) =>
                          !popularTags.some(
                            (popular) => popular.toLowerCase() === tag.toLowerCase(),
                          ),
                      )
                      .map((tag) => (
                        <button
                          key={`custom-${tag}`}
                          type="button"
                          className={tagSelected(tagFilters, tag) ? "chip active" : "chip"}
                          aria-pressed={tagSelected(tagFilters, tag)}
                          data-testid={`filter-tag-${tag}`}
                          onClick={() => toggleTagFilter(tag)}
                        >
                          {tag}
                        </button>
                      ))}
                    <SearchField
                      testId="games-tag-picker"
                      value={tagPickerSearch}
                      placeholder="Find a tag…"
                      onChange={setTagPickerSearch}
                    />
                    {pickerTags.map((tag) => (
                      <button
                        key={`option-${tag}`}
                        type="button"
                        className="chip"
                        data-testid={`filter-tag-option-${tag}`}
                        onClick={() => {
                          toggleTagFilter(tag);
                          setTagPickerSearch("");
                        }}
                      >
                        {tag}
                      </button>
                    ))}
                    {pickerOnlySelected.map((tag) => (
                      <button
                        key={`selected-${tag}`}
                        type="button"
                        className="chip active"
                        aria-pressed={true}
                        data-testid={`filter-selected-tag-${tag}`}
                        onClick={() => toggleTagFilter(tag)}
                      >
                        {tag} ×
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
          {selectedGame ? (
            <div className="game-detail" data-testid="game-detail">
              <button
                type="button"
                className="btn"
                data-testid="game-detail-back"
                onClick={() => closeGame()}
              >
                {backLabel}
              </button>
              <section className="game-detail-info" data-testid="game-detail-info">
                <div className="game-detail-hero">
                  {selectedGame.coverUrl ? (
                    <img
                      className="game-detail-thumb"
                      data-testid="game-detail-thumb"
                      src={selectedGame.coverUrl}
                      alt={selectedGame.name}
                    />
                  ) : (
                    <span
                      className="game-detail-thumb placeholder"
                      data-testid="game-detail-thumb"
                    />
                  )}
                  <div className="game-detail-copy">
                    <h2 data-testid="game-detail-name">{selectedGame.name}</h2>
                    <GameBadges game={selectedGame} detail />
                    {selectedGame.description ? (
                      <p data-testid="game-detail-description">{selectedGame.description}</p>
                    ) : null}
                    {selectedGame.releaseDate ? (
                      <p className="game-detail-fact" data-testid="game-detail-release-date">
                        Release date: {formatReleaseDate(selectedGame.releaseDate)}
                      </p>
                    ) : null}
                    {selectedGame.developer ? (
                      <p className="game-detail-fact" data-testid="game-detail-developer">
                        Developer: {selectedGame.developer}
                      </p>
                    ) : null}
                    {selectedGame.publisher ? (
                      <p className="game-detail-fact" data-testid="game-detail-publisher">
                        Publisher: {selectedGame.publisher}
                      </p>
                    ) : null}
                    {selectedGame.steamAppId ? (
                      <a
                        className="game-detail-steam"
                        data-testid="game-detail-steam"
                        href={`https://store.steampowered.com/app/${selectedGame.steamAppId}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Steam page
                      </a>
                    ) : null}
                    <p data-testid="game-detail-cap">
                      {selectedGame.cap.value
                        ? `Up to ${selectedGame.cap.value} ${selectedGame.cap.kind ?? "players"} · ${selectedGame.cap.source}`
                        : "Player cap unknown"}
                    </p>
                  </div>
                </div>
                <ul className="source-list" data-testid="game-detail-sources">
                  {(selectedGame.sources ?? []).map((source) => (
                    <li key={source.source} data-testid={`game-source-${source.source}`}>
                      <strong>{source.source}</strong>
                      <span>{formatSourceRecord(source.record)}</span>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="game-detail-properties" data-testid="game-detail-properties">
                <p data-testid="game-detail-status">
                  Group Status:{" "}
                  {selectedGame.groupStatus ? formatDomainLabel(selectedGame.groupStatus) : "Unset"}
                </p>
                <div className="filter-row">
                  {GROUP_STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      className={`chip status-${status}${selectedGame.groupStatus === status ? " active" : ""}`}
                      aria-pressed={selectedGame.groupStatus === status}
                      data-testid={`group-status-${status}`}
                      onClick={() => void handleGroupStatus(status)}
                    >
                      {formatDomainLabel(status)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="chip"
                    data-testid="group-status-unset"
                    onClick={() => void handleGroupStatus(null)}
                  >
                    Clear status
                  </button>
                </div>
                <p data-testid="game-detail-interest">
                  Standing Interest:{" "}
                  {selectedGame.standingInterest
                    ? formatDomainLabel(selectedGame.standingInterest)
                    : "Unset"}
                </p>
                <div className="filter-row">
                  {STANDING_INTERESTS.map((interest) => (
                    <button
                      key={interest}
                      type="button"
                      className={`chip interest-${interest}${selectedGame.standingInterest === interest ? " active" : ""}`}
                      aria-pressed={selectedGame.standingInterest === interest}
                      data-testid={`standing-interest-${interest}`}
                      onClick={() => void handleStandingInterest(interest)}
                    >
                      {formatDomainLabel(interest)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="chip"
                    data-testid="standing-interest-unset"
                    onClick={() => void handleStandingInterest(null)}
                  >
                    Clear Standing Interest
                  </button>
                </div>
                <div className="settings-row">
                  <input
                    data-testid="custom-tag-input"
                    value={customTagDraft}
                    placeholder="Custom Tag"
                    onChange={(event) => setCustomTagDraft(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    data-testid="custom-tag-add"
                    onClick={() => void handleAddCustomTag()}
                  >
                    Add Custom Tag
                  </button>
                </div>
                <div className="filter-row" data-testid="game-detail-tags">
                  {(selectedGame.customTags ?? []).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="chip"
                      data-testid={`custom-tag-${tag}`}
                      onClick={() => void handleRemoveCustomTag(tag)}
                    >
                      {tag} ×
                    </button>
                  ))}
                </div>
                <div className="correction-form" data-testid="correction-form">
                  <label>
                    Online max
                    <input
                      data-testid="correction-online-max"
                      inputMode="numeric"
                      value={correctionOnlineMax}
                      onChange={(event) => setCorrectionOnlineMax(event.target.value)}
                    />
                  </label>
                  <label>
                    Online co-op max
                    <input
                      data-testid="correction-online-coop-max"
                      inputMode="numeric"
                      value={correctionCoopMax}
                      onChange={(event) => setCorrectionCoopMax(event.target.value)}
                    />
                  </label>
                  <label>
                    LAN max
                    <input
                      data-testid="correction-lan-max"
                      inputMode="numeric"
                      value={correctionLanMax}
                      onChange={(event) => setCorrectionLanMax(event.target.value)}
                    />
                  </label>
                  <label>
                    Local max
                    <input
                      data-testid="correction-local-max"
                      inputMode="numeric"
                      value={correctionLocalMax}
                      onChange={(event) => setCorrectionLocalMax(event.target.value)}
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-testid="correction-free-to-play"
                      checked={correctionFreeToPlay}
                      onChange={(event) => setCorrectionFreeToPlay(event.target.checked)}
                    />
                    Free to Play
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-testid="correction-friends-pass"
                      checked={correctionFriendsPass}
                      onChange={(event) => setCorrectionFriendsPass(event.target.checked)}
                    />
                    Friend&apos;s Pass
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-testid="correction-multiplayer-via-mod"
                      checked={correctionViaMod}
                      onChange={(event) => setCorrectionViaMod(event.target.checked)}
                    />
                    Multiplayer via mod
                  </label>
                  <label>
                    Mod note
                    <input
                      data-testid="correction-mod-note"
                      value={correctionModNote}
                      onChange={(event) => setCorrectionModNote(event.target.value)}
                    />
                  </label>
                  {selectedGame.correction ? (
                    <p data-testid="correction-audit">
                      Last edited by {selectedGame.correction.updatedByDisplayName} at{" "}
                      {selectedGame.correction.updatedAt}
                    </p>
                  ) : null}
                  <div className="settings-row">
                    <button
                      type="button"
                      className="btn"
                      data-testid="save-correction"
                      onClick={() => void handleSaveCorrection()}
                    >
                      Save Metadata Correction
                    </button>
                    <button
                      type="button"
                      className="btn"
                      data-testid="reset-correction"
                      onClick={() => void handleResetCorrection()}
                    >
                      Reset Metadata Correction
                    </button>
                  </div>
                </div>
                <div className="settings-row">
                  <button
                    type="button"
                    className="btn"
                    aria-pressed={selectedGame.manualOwnedByMe}
                    data-testid="game-detail-ownership"
                    onClick={() =>
                      void handleToggleManualOwnership(
                        selectedGame.id,
                        selectedGame.manualOwnedByMe,
                      )
                    }
                  >
                    {selectedGame.manualOwnedByMe ? "Remove manual Ownership" : "Mark owned"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    data-testid="refresh-metadata"
                    disabled={gamesBusy}
                    onClick={() => void handleRefreshMetadata()}
                  >
                    Refresh metadata
                  </button>
                </div>
              </section>
            </div>
          ) : detailMode ? (
            <button
              type="button"
              className="btn"
              data-testid="game-detail-back"
              onClick={() => closeGame()}
            >
              {backLabel}
            </button>
          ) : (
            <>
              {!gamesLoading && groupGames.length === 0 ? (
                <p className="lede" data-testid="games-empty">
                  No Games in this Group pool yet. Connect Steam or mark Ownership.
                </p>
              ) : groupGames.length > 0 ? (
                <ul className="games-list" data-testid="games-list">
                  {groupGames.map((game) => (
                    <li
                      key={game.id}
                      data-game-row={game.id}
                      className={
                        leavingGameIds.includes(game.id)
                          ? "game-row games-catalog-row leaving"
                          : "game-row games-catalog-row"
                      }
                    >
                      <button
                        type="button"
                        className="game-open"
                        data-testid={`game-row-${game.id}`}
                        onClick={() => void openGame(game.id)}
                      >
                        {game.coverUrl ? (
                          <img className="game-cover" src={game.coverUrl} alt="" />
                        ) : (
                          <span className="game-cover placeholder" />
                        )}
                        <span className="game-row-body">
                          <span className="game-title">
                            {game.name}
                            {game.groupStatus ? ` · ${formatDomainLabel(game.groupStatus)}` : ""}
                            <GameBadges game={game} />
                          </span>
                          <span className="game-meta">
                            {formatDomainLabel(game.releaseStage)}
                            {game.standingInterest ? (
                              <>
                                {" · "}
                                <span
                                  className={`interest-label interest-${game.standingInterest}`}
                                >
                                  {formatDomainLabel(game.standingInterest)}
                                </span>
                              </>
                            ) : null}
                            {(game.customTags ?? []).length > 0
                              ? ` · ${(game.customTags ?? []).join(", ")}`
                              : ""}
                            {(game.tags ?? []).length > 0
                              ? ` · ${(game.tags ?? []).join(", ")}`
                              : ""}
                          </span>
                          <span className="game-meta" data-testid={`game-cap-${game.id}`}>
                            {game.cap.value
                              ? `Up to ${game.cap.value} ${game.cap.kind ?? "players"} · ${game.cap.source}`
                              : "Player cap unknown"}
                          </span>
                          <span className="owner-row" data-testid={`game-owners-${game.id}`}>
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
                              {game.ownerCount}{" "}
                              {game.ownerCount === 1 ? "Member owns" : "Members own"}
                            </span>
                          </span>
                        </span>
                      </button>
                      <span className="game-interest-actions">
                        {STANDING_INTERESTS.map((interest) => (
                          <button
                            key={interest}
                            type="button"
                            className={`chip interest-${interest}${game.standingInterest === interest ? " active" : ""}`}
                            aria-pressed={game.standingInterest === interest}
                            data-testid={`game-row-${interest}-${game.id}`}
                            onClick={() => void handleRowStandingInterest(game.id, interest)}
                          >
                            {formatDomainLabel(interest)}
                          </button>
                        ))}
                        {game.standingInterest ? (
                          <button
                            type="button"
                            className="chip"
                            data-testid={`game-row-clear-interest-${game.id}`}
                            onClick={() => void handleRowStandingInterest(game.id, null)}
                          >
                            Clear
                          </button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}
