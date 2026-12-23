# Groop — UI Design Reference

> **Living reference, not a rigid spec.** This document captures the initial visual direction adapted from our `juice.ai` exploration (dark charcoal-violet shell, compact high-signal typography, single-column ranked list). Treat it as a starting point for frontend implementation and feel free to adjust details as real workflows take shape.

---

## 1. Visual Direction & Principles

- **Tone**: Dark, focused, tool-first workspace (Linear / Steam-inspired). Calm charcoal-violet surfaces with hairline borders and muted semantic accents so game cover art, ownership avatars, and consensus signals stand out without visual noise.
- **Scan-first hierarchy**: Use a **single-column ranked list** (not a left/right 2-column box grid) for the Session Finder and catalog views so consensus rank, ownership coverage, and actions scan cleanly top-to-bottom.
- **Canonical language**: Use domain terms from [`GLOSSARY.md`](../GLOSSARY.md) (`Group`, `Member`, `Session`, `Group Status`, `Standing Interest`, `Needs Info`, `Play Log`).

---

## 2. Design Tokens

Starting CSS custom properties (adaptable as components evolve):

```css
:root {
  /* Surfaces */
  --bg-page: #121015;
  --bg-sidebar: #08070b;
  --bg-surface: #19161f;
  --bg-surface-hover: #1f1b27;
  --bg-elevated: #221d2b;
  --bg-toast: #17131d;

  /* Ink */
  --ink-bright: #f7f5f9;
  --ink-body: #e9e5ed;
  --ink-muted: #aaa4b2;
  --ink-subtle: #939099;

  /* Hairline borders */
  --rule-6: rgba(255, 255, 255, 0.06);
  --rule-8: rgba(255, 255, 255, 0.08);
  --rule-12: rgba(255, 255, 255, 0.12);
  --rule-16: rgba(255, 255, 255, 0.16);

  /* Brand / Active Accent */
  --violet-tile: #8455c7;
  --violet-ring: #8869be;
  --violet-soft: rgba(132, 85, 199, 0.15);

  /* Muted Semantic Badges */
  --badge-playing-bg: #2b3a31;
  --badge-playing-ink: #8fc89b;

  --badge-backlog-bg: #322740;
  --badge-backlog-ink: #a996d0;

  --badge-pass-bg: rgba(100, 135, 176, 0.18);
  --badge-pass-ink: #8fb4de;

  --badge-veto-bg: rgba(196, 84, 102, 0.16);
  --badge-veto-ink: #e28d9c;

  /* Radii */
  --radius-window: 16px;
  --radius-card: 12px;
  --radius-btn: 10px;
  --radius-art: 8px;
  --radius-sm: 6px;
  --radius-badge: 4px;
  --radius-pill: 999px;

  /* Typography */
  --font-sans: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
}
```

- **Type scale**: Compact `13px` body (`line-height: 1.45`), `14–15px` semibold titles (`letter-spacing: -0.2px`), `11–12px` metadata and chips, `10–10.5px` badges, `tabular-nums` for ranks and counts.
- **Ambient depth**: Subtle radial violet glow at the top of the main stage (`radial-gradient(900px 320px at 50% -60px, rgba(134, 89, 205, 0.16), transparent 70%)`) transitioning into `--bg-page`.

---

## 3. Application Shell

Two-column desktop layout (`280px` sticky left sidebar + fluid main stage, `max-width: 1040px` centered inner container), collapsing cleanly to a top navigation/drawer on narrow viewports at `820px`. Primary nav items stay labeled and show a leading Lucide icon (`16px`, stroke `1.75`, `aria-hidden="true"`). Labels stay on one line, including **Upcoming & Early Access**. The active nav item keeps the dark sidebar surface, a violet label, and a violet left rail.

1. **Group Switcher (Sidebar Top)**: Displays active **Group** emblem, name, member/game summary, and dropdown to switch **Groups** or create a new **Group**.
2. **Primary Navigation (6 Views)**:
   - **Session Finder** (default landing view)
   - **Games**
   - **Upcoming & Early Access**
   - **Discover**
   - **Needs Info** (with pill badge showing count of missing-cap games)
   - Divider + **Settings**
3. **User Footer (Sidebar Bottom)**: Current **User** avatar, connected Steam indicator dot (or warning indicator if Steam library is private), display name, and last Steam sync timestamp.

---

## 4. Session Finder Layout

Stacked vertically inside the main stage:

### 4.1 Active Session & Roster Bar
- Single rounded surface (`--bg-surface`, `--rule-12`) containing:
  - Live status pill (pulsing sage dot when a **Session** is active: e.g. `Active Session · 4 players`, or a clear `Start Session` action when none is active).
  - Clickable **Member** roster pills with avatar + name: selected **Members** highlighted with `--violet-ring`, unselected **Members** dimmed.
  - Right-side session actions: **Invite** (when permitted by Group settings) and **Close session**.

### 4.2 Proposed Pick Highlight (Two-Step Decision)
To prevent accidental one-click picks, selecting a **Game** is a **two-step flow**:
1. **Pick (Propose / Highlight)**: Clicking **Pick** on any row sets it as the **Session**'s proposed **Game** (persisted on the active **Session** so every polling **Member** sees it immediately).
2. **Highlighted State**:
   - A prominent spotlight banner appears above the ranked list (and the matching list row is highlighted) showing the proposed **Game**, who proposed it, and ownership/cap summary (e.g. *"Johan picked Helldivers 2 — ready to lock it in?"*).
   - **Actions**:
     - **Confirm** (primary high-contrast button): finalizes the decision, closes the **Session**, and records a **Play Log** entry (game, date, participating **Members**).
     - **Clear** (ghost button): removes the proposed highlight and keeps the **Session** open. Picking a different **Game** replaces the current proposal.

### 4.3 Composable Filter Bar
- Compact translucent surface (`rgba(25, 22, 31, 0.72)`) with wrapping filter groups:
  - **Mode & Tag chips**: `Any Multiplayer`, `Co-op`, `PvP`, plus quick external/Custom Tag chips (e.g. `optional-pvp`, `Grand Strategy`) and player-count override when needed.
  - **Ownership segmented control**: `Everyone owns` · `≤1 missing` · `Any` (with F2P / `Friend's Pass` games qualifying when applicable).
  - **Group Status chips**: Multi-select status filters + 1-click **Exclude Playing** (highlighted in muted rose when active) + **Untracked** + opt-in **Show dismissed**.
  - **Inline toggles**: `Include unknown player count` switch (and opt-in `Single-player` mode when looking for modded games).

### 4.4 Single-Column Ranked List
Each candidate renders as a full-width horizontal row (`display: flex; flex-direction: column; gap: 8px;`):
- **Left**: Tabular rank number (`1`, `2`, …) + compact cover art (`72×108`, `2:3`, `object-fit: contain` so portrait box art and landscape headers stay fully visible, subtle floating `▲ N` boost or `✕ N` veto badge).
- **Center (fluid)**:
  - **Line 1**: Game title + **Group Status** badge (`Playing` sage, `Backlog` violet, `Watching`, `Played`) + special badges (`Mod` outline, `Friend's Pass` steel blue, `Free to Play`).
  - **Line 2**: Effective player cap + source provenance (`Up to 4 co-op · PCGamingWiki` or `Edited (Nitrox)`) + last-played timestamp (from **Play Log**) + compact tag pills.
  - **Line 3**: Overlapping owner avatars + `4/4 own` count alongside consensus indicator dots + summary (`3 Boosts · 1 Keen` or `1 Veto`).
- **Right (inline on desktop `>820px`, footer row on narrow screens)**:
  - **Boost** toggle (`--violet-ring` active state)
  - **Veto** toggle (`--badge-veto-ink` active state)
  - **Pick** button (sets/replaces the Session's proposed highlight rather than immediately closing the Session)
- **Visual states**:
  - **Top non-vetoed pick**: subtle `--violet-ring` border and soft glow.
  - **Proposed pick**: emphasized highlight ring + `Picked` indicator syncing with the top confirmation spotlight.
  - **Vetoed rows**: pushed to the bottom of the list and dimmed (`opacity: ~0.52`, raised on hover) with a muted rose border tint.

---

## 5. Consistency Across Other Views

Reuse the same sidebar shell, filter bar chips, semantic badges, and single-column list rows across all remaining views:

- **Games**: Full **Group** pool in a searchable, filterable single-column list. Search matches **Game** names only. Pool toggles (**Show single-player games**, **Show dismissed**) sit with search and have no Pool heading. Filter groups then run in order: **Group Status** (single-select, including Untracked), **Standing Interest** (single-select, including Unset plus a remaining-count such as `12 unset` covering every **Game** that still matches the other active filters and has no **Standing Interest** from the signed-in **Member**, including untracked **Games**; clicking Unset or the count applies that filter), **Mode** (mutually exclusive Co-op / PvP using **Session Finder** play-mode matching; neither selected means no Mode filter; clicking the active Mode turns it off), then **Tags** (up to five popular metadata-tag shortcuts from the default visible pool, ranked by frequency then A–Z and stable across status, interest, Mode, tag, and search until the pool or the single-player / dismissed toggles change; then this **Group**'s **Custom Tags**; then a searchable picker of remaining unselected metadata and **Custom Tags**). Each filter group keeps its label above the chips. On desktop the **Find a tag…** field sits inline to the right of the tag shortcuts and keeps a compact width; a tag chosen from the picker appears after that field. Selected tags combine with AND and with Mode. Shortcut chips toggle and stay visible; a tag chosen only from the picker appears as a removable chip with `×`. Each row is a split control: cover, title, and the rest of the row open **Game** detail, while Keen / Okay / Pass set the signed-in **Member**'s **Standing Interest** and never navigate. Clear appears only after interest is set. Clicking the already selected Keen / Okay / Pass leaves that choice in place. **Group Status** stays visible on the row when set. After a successful save, the row updates and a **Game** that no longer matches the active filters fades and collapses away, or leaves immediately when `prefers-reduced-motion: reduce` is set. **Game** detail keeps **Group Status**, **Standing Interest**, **Custom Tags**, **Ownership**, provenance, **Metadata Correction**, and refresh metadata.
- **Upcoming & Early Access**: Single-column list grouped or sorted by **Release Stage** (`Early Access`, `Upcoming`) and release date, highlighting recent stage transitions (e.g. `Upcoming → Early Access`, `Early Access → Released`).
- **Discover**: Live IGDB search bar + structured filters (player count, mode, genres/themes, **Release Stage**) rendering single-column rows with "In group" / "Owned by N" indicators and a one-click **Track** action (`Watching` or `Backlog`).
- **Needs Info**: Focused single-column queue of the active **Group**'s non-single-player, non-`Dismissed` games missing player counts, with inline quick-edit inputs (online max, co-op max, F2P/Friend's Pass, or mark single-player) that save global **Metadata Corrections**.
- **Settings**: **Group Settings**, the empty Group Settings card, and **Profile Settings** share the same `1040px` card width as **Games**. On desktop, Group Settings is two columns: identity, rename, **Invite Link**, and the members-can-invite toggle on the left; **Member** cards, Delete Group, and Leave Group on the right. Columns stack on narrow screens. **Copy Invite Link** stays labeled; a successful copy briefly shows a Check icon and **Copied**, then returns. Failure keeps the copy-status message.
- **Labeled Lucide icons**: Required leading icons on every primary nav item, Rename, Copy Invite Link, Rotate Invite Link, Promote to Owner, Delete Group, and Sync now (refresh icon, spinning while busy). Leave Group, Remove, and Unlink Steam keep their labels; a leading icon is optional and unused in this pass. Games search, Games “Find a tag…”, and Profile “Filter known Games…” keep their placeholders and gain a decorative leading search icon. Everything else stays text-only, including toggles, chips, Sign out, Create Group, Link Google, Link Discord, Connect Steam, Demote to Member, Mark owned, game-detail editors, and list-row actions such as Boost, Veto, and Pick. No icon-only controls.

---

## 6. Accessibility & Testing Hooks

- Keep interactive controls semantic (`button`, `role="switch"`, `aria-pressed`, `aria-expanded`, `aria-live="polite"` for status toasts and Session proposal updates). Decorative Lucide icons use `aria-hidden="true"`; every action keeps a visible text label.
- Add stable, semantic `data-testid` attributes on key interactive elements (group switcher, roster toggles, filter chips, game rows, boost/veto/pick/confirm/clear buttons, track/backfill forms) to support both `bun test` + Testing Library and future Spana E2E tests.
