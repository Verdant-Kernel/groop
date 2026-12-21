# Session Finder row prototype — variant E

Throwaway look reference for Session Finder. Implementation should be rewritten from `main`. Do not merge this prototype into production.

Chosen look: **variant E**. It is the combined row with zero-count summary badges hidden.

## What the row shows

- Rank, cover, Game name, Group Status when set, and my Standing Interest badge (`Keen`, `Okay`, `Pass`, or `Unset`) next to the name
- Cap line, Ownership coverage
- Other Session roster Members who have Standing Interest or a Session Signal, as named chips
- Summary badges for Boost, Keen, Okay, Veto, and Pass, omitting any count of zero. If every count is zero, the summary line is omitted
- Boost (positive), Veto (negative), and filled primary Pick immediately right of Veto
- Pass or Veto rows are dimmed

Standing Interest editing stays on Game detail. Prototype rows do not open Game detail.

## Screenshots

Four-player Session with Ada, Blake, Casey, and Drew. Variant E:

- `e-four-players.png` — Deep Rock Galactic and Baldur's Gate 3
- `e-quieter-rows.png` — Factorio, Civilization VI, and rows with no summary badges
- `e-blocked-and-empty.png` — empty summary rows and dimmed HELLDIVERS 2

Variant D still shows zero counts, for comparison: `d-zero-counts.png`.

## Run

From this branch, start the app in `DEV_MODE` and open Session Finder. The default prototype variant is E. Switch with the bottom bar or `?variant=E`.
