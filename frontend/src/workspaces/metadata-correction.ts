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
