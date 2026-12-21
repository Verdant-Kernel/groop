import type { LucideIcon } from "lucide-react";
import { Search } from "lucide-react";
import type {
  DevUserBody,
  GroupGameListItem,
  UpdateGroupGameStatusInputBodyWritable,
  UpdateStandingInterestInputBodyWritable,
} from "./api/gen/types.gen";

export function GameBadges({
  game,
  detail,
}: {
  game: Pick<
    GroupGameListItem,
    "id" | "multiplayerViaMod" | "freeToPlay" | "singleCopyFriendsPass"
  >;
  detail?: boolean;
}) {
  return (
    <span className="badge-row">
      {game.multiplayerViaMod ? (
        <span
          className="badge mod"
          data-testid={detail ? "badge-mod" : `game-badge-mod-${game.id}`}
        >
          Mod
        </span>
      ) : null}
      {game.freeToPlay ? (
        <span
          className="badge f2p"
          data-testid={detail ? "badge-free-to-play" : `game-badge-f2p-${game.id}`}
        >
          Free to Play
        </span>
      ) : null}
      {game.singleCopyFriendsPass ? (
        <span
          className="badge friends"
          data-testid={detail ? "badge-friends-pass" : `game-badge-friends-${game.id}`}
        >
          Friend&apos;s Pass
        </span>
      ) : null}
    </span>
  );
}

export function DevUserButtons({
  users,
  className,
  testIdPrefix,
  onPick,
}: {
  users: DevUserBody[];
  className: string;
  testIdPrefix: string;
  onPick: (subject: string) => void;
}) {
  return users.map((devUser) => (
    <button
      key={devUser.subject}
      type="button"
      className={className}
      data-testid={`${testIdPrefix}${devUser.subject}`}
      onClick={() => onPick(devUser.subject)}
    >
      {devUser.displayName}
    </button>
  ));
}

export const ICON_PROPS = { size: 16, strokeWidth: 1.75, "aria-hidden": true as const };

export function LabeledIcon({
  icon: Icon,
  children,
  spin,
}: {
  icon: LucideIcon;
  children: string;
  spin?: boolean;
}) {
  return (
    <>
      <Icon {...ICON_PROPS} className={spin ? "spin" : undefined} />
      {children}
    </>
  );
}

export function SearchField({
  testId,
  value,
  placeholder,
  onChange,
}: {
  testId: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field-with-icon">
      <Search className="field-icon" {...ICON_PROPS} />
      <input
        data-testid={testId}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export const LOGIN_PROVIDERS = ["google", "discord"] as const;
const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  discord: "Discord",
};

export function providerLabel(provider: string | null): string {
  return (provider && PROVIDER_LABELS[provider]) || provider || "provider";
}

export function formatTimestamp(iso?: string): string {
  if (!iso) {
    return "Never";
  }
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
}

export const GROUP_STATUSES = [
  "watching",
  "backlog",
  "playing",
  "played",
  "dismissed",
] as const satisfies readonly UpdateGroupGameStatusInputBodyWritable["status"][];
export const STANDING_INTERESTS = [
  "keen",
  "okay",
  "pass",
] as const satisfies readonly UpdateStandingInterestInputBodyWritable["interest"][];

export function formatDomainLabel(value: string): string {
  return value
    .split("_")
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}
