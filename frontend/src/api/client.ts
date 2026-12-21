import { client } from "./gen/client.gen";
import { updateGroupGameStatus, updateStandingInterest } from "./gen/sdk.gen";
import type {
  UpdateGroupGameStatusInputBodyWritable,
  UpdateStandingInterestInputBodyWritable,
} from "./gen/types.gen";

const baseUrl =
  typeof window !== "undefined" && window.location?.origin
    ? window.location.origin
    : "http://localhost";

client.setConfig({
  baseUrl,
  credentials: "include",
});

export { client };

export function errorDetail(error: unknown, fallback: string): string {
  if (
    error &&
    typeof error === "object" &&
    "detail" in error &&
    typeof error.detail === "string" &&
    error.detail.length > 0
  ) {
    return error.detail;
  }
  return fallback;
}

export function setOrClearGroupGameStatus(
  groupId: number,
  gameId: number,
  status: UpdateGroupGameStatusInputBodyWritable["status"] | null,
) {
  return updateGroupGameStatus({
    path: { id: groupId, gameId },
    // Generated Writable body omits OpenAPI null; null clears Group Status.
    body: { status: status as UpdateGroupGameStatusInputBodyWritable["status"] },
  });
}

export function setOrClearStandingInterest(
  groupId: number,
  gameId: number,
  interest: UpdateStandingInterestInputBodyWritable["interest"] | null,
) {
  return updateStandingInterest({
    path: { id: groupId, gameId },
    // Generated Writable body omits OpenAPI null; null clears Standing Interest.
    body: { interest: interest as UpdateStandingInterestInputBodyWritable["interest"] },
  });
}
