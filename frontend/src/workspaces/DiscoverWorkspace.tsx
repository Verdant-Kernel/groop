import { useCallback, useEffect, useRef, useState } from "react";
import { errorDetail } from "../api/client";
import { listGroupDiscover, trackDiscoverGame } from "../api/gen/sdk.gen";
import type { DiscoverHitBody, GroupListItem } from "../api/gen/types.gen";
import { formatDomainLabel, SearchField } from "../ui";
import { fetchNeedsInfoCount } from "./GamePoolWorkspace";

export interface DiscoverWorkspaceProps {
  activeGroup: GroupListItem | null;
  hidden?: boolean;
  onNeedsInfoCountChange: (count: number) => void;
  onError: (message: string | null) => void;
}

export function DiscoverWorkspace({
  activeGroup,
  hidden = false,
  onNeedsInfoCountChange,
  onError,
}: DiscoverWorkspaceProps) {
  const [hits, setHits] = useState<DiscoverHitBody[]>([]);
  const [searched, setSearched] = useState(false);
  const [q, setQ] = useState("");
  const [playerCount, setPlayerCount] = useState("");
  const [mode, setMode] = useState<"" | "multiplayer" | "coop">("");
  const [genre, setGenre] = useState("");
  const [stage, setStage] = useState<"" | "upcoming" | "early_access" | "released">("");
  const [busy, setBusy] = useState(false);
  const groupIdRef = useRef<number | null>(activeGroup?.id ?? null);
  const mountedRef = useRef(false);
  groupIdRef.current = activeGroup?.id ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshNeedsInfo = useCallback(
    async (groupId: number) => {
      const result = await fetchNeedsInfoCount(groupId);
      if (!mountedRef.current || groupIdRef.current !== groupId) {
        return;
      }
      onNeedsInfoCountChange(result.count);
      if (result.error) {
        onError(result.error);
      }
    },
    [onError, onNeedsInfoCountChange],
  );

  const loadDiscover = useCallback(
    async (groupId: number) => {
      const parsedPlayerCount = Number(playerCount);
      const result = await listGroupDiscover({
        path: { id: groupId },
        query: {
          q: q || undefined,
          playerCount: parsedPlayerCount > 0 ? parsedPlayerCount : undefined,
          mode: mode || undefined,
          genre: genre || undefined,
          releaseStage: stage || undefined,
        },
      });
      if (!mountedRef.current || groupIdRef.current !== groupId) {
        return;
      }
      if (result.data) {
        setHits(result.data);
        setSearched(true);
        return;
      }
      setHits([]);
      setSearched(true);
      if (result.error) {
        onError(errorDetail(result.error, "Could not search Discover"));
      }
    },
    [genre, mode, onError, playerCount, q, stage],
  );

  if (hidden) {
    return null;
  }

  return (
    <section className="card wide" data-testid="view-discover">
      <h1>Discover</h1>
      {!activeGroup ? (
        <p>Create or join a Group to search IGDB.</p>
      ) : (
        <>
          <div className="settings-row games-toolbar">
            <SearchField testId="discover-q" value={q} placeholder="Search IGDB…" onChange={setQ} />
            <input
              data-testid="discover-player-count"
              type="number"
              min={1}
              placeholder="Players"
              value={playerCount}
              onChange={(event) => setPlayerCount(event.target.value)}
            />
            <input
              data-testid="discover-genre"
              placeholder="Genre or theme"
              value={genre}
              onChange={(event) => setGenre(event.target.value)}
            />
            <button
              type="button"
              className="btn"
              data-testid="discover-search"
              disabled={busy}
              onClick={() => {
                onError(null);
                setBusy(true);
                void loadDiscover(activeGroup.id).finally(() => {
                  if (mountedRef.current) {
                    setBusy(false);
                  }
                });
              }}
            >
              Search
            </button>
          </div>
          <div className="filter-row" data-testid="discover-filters">
            <button
              type="button"
              className={mode === "" ? "chip active" : "chip"}
              aria-pressed={mode === ""}
              data-testid="discover-mode-any"
              onClick={() => setMode("")}
            >
              Any mode
            </button>
            <button
              type="button"
              className={mode === "multiplayer" ? "chip active" : "chip"}
              aria-pressed={mode === "multiplayer"}
              data-testid="discover-mode-multiplayer"
              onClick={() => setMode("multiplayer")}
            >
              Multiplayer
            </button>
            <button
              type="button"
              className={mode === "coop" ? "chip active" : "chip"}
              aria-pressed={mode === "coop"}
              data-testid="discover-mode-coop"
              onClick={() => setMode("coop")}
            >
              Co-op
            </button>
            {(
              [
                ["", "Any Release Stage"],
                ["upcoming", "Upcoming"],
                ["early_access", "Early Access"],
                ["released", "Released"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value || "any-stage"}
                type="button"
                className={stage === value ? "chip active" : "chip"}
                aria-pressed={stage === value}
                data-testid={value ? `discover-stage-${value}` : "discover-stage-any"}
                onClick={() => setStage(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {!searched ? (
            <p className="lede" data-testid="discover-empty">
              Search IGDB to discover Games for this Group.
            </p>
          ) : hits.length === 0 ? (
            <p className="lede" data-testid="discover-no-results">
              No Discover results matched those filters.
            </p>
          ) : (
            <ul className="games-list" data-testid="discover-list">
              {hits.map((hit) => (
                <li key={hit.igdbId}>
                  <div className="game-row discover-row" data-testid={`discover-row-${hit.igdbId}`}>
                    {hit.coverUrl ? (
                      <img className="game-cover" src={hit.coverUrl} alt="" />
                    ) : (
                      <span className="game-cover placeholder" />
                    )}
                    <span className="game-row-body">
                      <span className="game-title">{hit.name}</span>
                      <span className="game-meta">
                        {formatDomainLabel(hit.releaseStage)}
                        {hit.modes?.length ? ` · ${hit.modes.join(", ")}` : ""}
                      </span>
                      <span className="badge-row">
                        {hit.inGroup ? (
                          <span className="badge" data-testid={`discover-in-group-${hit.igdbId}`}>
                            In Group
                            {hit.groupStatus ? ` · ${formatDomainLabel(hit.groupStatus)}` : ""}
                          </span>
                        ) : null}
                        <span data-testid={`discover-owned-${hit.igdbId}`}>
                          Owned by {hit.ownerCount}
                        </span>
                      </span>
                    </span>
                    <span className="discover-actions">
                      {(
                        [
                          ["watching", "Track Watching", `discover-track-watching-${hit.igdbId}`],
                          ["backlog", "Track Backlog", `discover-track-backlog-${hit.igdbId}`],
                        ] as const
                      ).map(([status, label, testId]) => (
                        <button
                          key={status}
                          type="button"
                          className="btn"
                          data-testid={testId}
                          disabled={busy}
                          onClick={() => {
                            onError(null);
                            setBusy(true);
                            void trackDiscoverGame({
                              path: { id: activeGroup.id },
                              body: { igdbId: hit.igdbId, status },
                            })
                              .then((result) => {
                                if (!mountedRef.current) {
                                  return;
                                }
                                if (!result.data) {
                                  onError(errorDetail(result.error, "Could not Track Game"));
                                  return;
                                }
                                void refreshNeedsInfo(activeGroup.id);
                                return loadDiscover(activeGroup.id);
                              })
                              .finally(() => {
                                if (mountedRef.current) {
                                  setBusy(false);
                                }
                              });
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
