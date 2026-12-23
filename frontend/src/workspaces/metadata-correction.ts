import type {
  GroupGameDetailBody,
  GroupGameListItem,
  SourceRecord,
  UpsertCorrectionInputBodyWritable,
} from "../api/gen/types.gen";

export function parseCap(value: string): number | undefined {
  const parsed = Number(value);
  if (!value.trim() || !Number.isInteger(parsed) || parsed < 1) {
    return undefined;
  }
  return parsed;
}

export function diffBooleanOverride(
  next: boolean,
  currentResolved: boolean,
  priorOverride?: boolean,
): boolean | undefined {
  if (priorOverride == null && next === currentResolved) {
    return undefined;
  }
  return next;
}

export interface DetailCorrectionDraft {
  onlineMax: string;
  onlineCoopMax: string;
  lanMax: string;
  localMax: string;
  freeToPlay: boolean;
  singleCopyFriendsPass: boolean;
  multiplayerViaMod: boolean;
  modNote: string;
}

export interface NeedsInfoRowDraft {
  onlineMax: string;
  onlineCoopMax: string;
  freeToPlay: boolean;
  singleCopyFriendsPass: boolean;
}

export function buildDetailCorrectionInput(
  game: GroupGameDetailBody,
  draft: DetailCorrectionDraft,
): UpsertCorrectionInputBodyWritable {
  return {
    onlineMax: parseCap(draft.onlineMax),
    onlineCoopMax: parseCap(draft.onlineCoopMax),
    lanMax: parseCap(draft.lanMax),
    localMax: parseCap(draft.localMax),
    freeToPlay: diffBooleanOverride(draft.freeToPlay, game.freeToPlay, game.correction?.freeToPlay),
    singleCopyFriendsPass: diffBooleanOverride(
      draft.singleCopyFriendsPass,
      game.singleCopyFriendsPass,
      game.correction?.singleCopyFriendsPass,
    ),
    multiplayerViaMod: diffBooleanOverride(
      draft.multiplayerViaMod,
      game.multiplayerViaMod,
      game.correction?.multiplayerViaMod,
    ),
    modNote: draft.modNote.trim() || undefined,
    singlePlayerOnly: game.correction?.singlePlayerOnly,
  };
}

export function buildNeedsInfoCorrectionInput(
  game: Pick<GroupGameListItem, "freeToPlay" | "singleCopyFriendsPass">,
  draft: NeedsInfoRowDraft,
): UpsertCorrectionInputBodyWritable {
  return {
    onlineMax: parseCap(draft.onlineMax),
    onlineCoopMax: parseCap(draft.onlineCoopMax),
    freeToPlay: diffBooleanOverride(draft.freeToPlay, game.freeToPlay, undefined),
    singleCopyFriendsPass: diffBooleanOverride(
      draft.singleCopyFriendsPass,
      game.singleCopyFriendsPass,
      undefined,
    ),
  };
}

const RELEASE_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatReleaseDate(raw: string): string {
  const value = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (iso) {
    return formatDayMonthYear(Number(iso[3]), Number(iso[2]), iso[1]) ?? raw;
  }
  const monthFirst =
    /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(value);
  if (monthFirst) {
    return (
      formatDayMonthYear(Number(monthFirst[2]), monthIndex(monthFirst[1]), monthFirst[3]) ?? raw
    );
  }
  const dayFirst =
    /^(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?,?\s+(\d{4})$/i.exec(value);
  if (dayFirst) {
    return formatDayMonthYear(Number(dayFirst[1]), monthIndex(dayFirst[2]), dayFirst[3]) ?? raw;
  }
  return raw;
}

function monthIndex(name: string): number {
  return (
    RELEASE_MONTHS.findIndex((month) => month.toLowerCase() === name.slice(0, 3).toLowerCase()) + 1
  );
}

function formatDayMonthYear(day: number, month: number, year: string): string | undefined {
  const label = RELEASE_MONTHS[month - 1];
  if (!label || day < 1 || day > 31) {
    return undefined;
  }
  return `${day} ${label} ${year}`;
}

export function formatSourceRecord(record: SourceRecord): string {
  const parts: string[] = [];
  if (record.onlineCoopMax) {
    parts.push(`co-op ${record.onlineCoopMax}`);
  }
  if (record.onlineMax) {
    parts.push(`online ${record.onlineMax}`);
  }
  if (record.lanMax) {
    parts.push(`LAN ${record.lanMax}`);
  }
  if (record.localMax) {
    parts.push(`local ${record.localMax}`);
  }
  if ((record.modes ?? []).length > 0) {
    parts.push((record.modes ?? []).join(", "));
  }
  if (record.freeToPlay) {
    parts.push("free-to-play");
  }
  const tags = [...(record.tags ?? []), ...(record.genres ?? [])];
  if (tags.length > 0) {
    parts.push(tags.join(", "));
  }
  if (record.releaseStage) {
    parts.push(record.releaseStage.replace("_", " "));
  }
  return parts.length > 0 ? ` ${parts.join(" · ")}` : " no source fields";
}
