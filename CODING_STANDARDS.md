# Coding standards

Read during review. Implementation follows `AGENTS.md` and `docs/design.md`.

## UI

When the diff changes the rendered UI:

1. Read `docs/design.md`.
2. Look at the PR Evidence Before and After stills for every changed screen and interaction state.
3. Report layout, spacing, control grouping, and visual hierarchy that disagree with `docs/design.md` or with neighboring controls on the same screen.
4. Treat Evidence stills as stale when a UI fix landed after they were captured. Recapture them before the review is done.

These are judgement calls. Tooling does not enforce them.
