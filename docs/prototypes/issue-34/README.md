# Prototype: visual options for issue 34

Throwaway UI prototype. Do not merge this branch to `main`.

Question: which visual system should Groop adopt for the Lucide polish pass?

Winner: **D (Mix)**. Keep the current charcoal-violet colors. Use Library Night’s labeled icon sidebar, widened so **Upcoming & Early Access** stays on one line. Use Lounge’s two-column Group Settings, with Group and Profile Settings at the same width.

Flip variants on the live shell with `?variant=`:

- current UI: no `variant` param
- `A` Library Night
- `B` Afterglow
- `C` Lounge
- `D` Mix

The floating switcher is hidden in production and tests.

## D screenshots

- [Sidebar](d-sidebar.png)
- [Settings](d-settings.png)
- [Games](d-games.png)

The implementation ticket should rewrite D cleanly from `main`. This branch is inspiration only.
