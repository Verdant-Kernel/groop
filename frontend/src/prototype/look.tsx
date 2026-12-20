// PROTOTYPE: icon placement helpers for the visual variants.

import type { LucideIcon } from "lucide-react";
import {
  CalendarClock,
  Check,
  CircleHelp,
  Compass,
  Copy,
  Dices,
  Library,
  RefreshCw,
  Search,
  Settings,
} from "lucide-react";
import type { PrototypeVariant } from "./variant";

const NAV_ICONS: Record<string, LucideIcon> = {
  "session-finder": Dices,
  games: Library,
  upcoming: CalendarClock,
  discover: Compass,
  "needs-info": CircleHelp,
  settings: Settings,
};

const ICON_PROPS = { size: 16, strokeWidth: 1.75, "aria-hidden": true as const };

export function NavItemLabel({
  variant,
  id,
  label,
}: {
  variant: PrototypeVariant | null;
  id: string;
  label: string;
}) {
  const Icon = NAV_ICONS[id];
  if ((variant === "A" || variant === "C" || variant === "D") && Icon) {
    return (
      <>
        <Icon {...ICON_PROPS} />
        {label}
      </>
    );
  }
  return label;
}

export function ActionLabel({
  variant,
  icon: Icon,
  children,
}: {
  variant: PrototypeVariant | null;
  icon: LucideIcon;
  children: string;
}) {
  if (variant !== "C" && variant !== "D") {
    return children;
  }
  return (
    <>
      <Icon {...ICON_PROPS} />
      {children}
    </>
  );
}

export function CopyInviteControl({
  variant,
  copied,
}: {
  variant: PrototypeVariant | null;
  copied: boolean;
}) {
  if (!variant) {
    return "Copy Invite Link";
  }
  const Icon = copied ? Check : Copy;
  if (variant === "B") {
    return (
      <>
        <Icon {...ICON_PROPS} />
        <span className="visually-hidden">
          {copied ? "Invite Link copied" : "Copy Invite Link"}
        </span>
      </>
    );
  }
  return (
    <>
      <Icon {...ICON_PROPS} />
      {copied ? "Copied" : "Copy Invite Link"}
    </>
  );
}

export function SearchFieldIcon({ variant }: { variant: PrototypeVariant | null }) {
  if (variant !== "C") {
    return null;
  }
  return <Search className="field-icon" {...ICON_PROPS} />;
}

export function SyncLabel({ variant, busy }: { variant: PrototypeVariant | null; busy: boolean }) {
  if (variant !== "C" && variant !== "D") {
    return "Sync now";
  }
  return (
    <>
      <RefreshCw {...ICON_PROPS} className={busy ? "spin" : undefined} />
      Sync now
    </>
  );
}
