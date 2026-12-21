# Groop

Groop helps friend groups discover games, compare shared libraries, track upcoming titles, and pick what to play together for a given session size.

## Language

**User**:
A signed-in person using Groop.
_Avoid_: Account, player profile

**Group**:
A shared space where **Members** compare **Ownership**, curate **Games**, and pick what to play together.
_Avoid_: Squad, team, room, server

**Member**:
A **User** who belongs to a **Group**, holding either the `Owner` role (multiple allowed) or the standard `Member` role.
_Avoid_: Player, participant

**Invite Link**:
A shareable link that lets a **User** join a **Group**; **Owners** control whether all **Members** or only **Owners** can retrieve it.
_Avoid_: Join code, referral link

**Platform Account**:
An external storefront identity (such as Steam or Epic Games) linked to a **User** to sync their owned **Games**.
_Avoid_: Login identity, gaming account

**Game**:
A video game known to Groop, carrying objective facts such as player-count limits, modes, tags, and **Release Stage**, independent of any **Group**.
_Avoid_: Title, entry, catalog item

**Release Stage**:
The objective launch state of a **Game**: `Upcoming`, `Early Access`, or `Released`.
_Avoid_: Release status, availability

**Ownership**:
A record that a **User** has access to a **Game**, either synced from a **Platform Account** or recorded manually.
_Avoid_: Library entry, possession

**Group Status**:
The shared curation state of a **Game** within a **Group**: `Watching`, `Backlog`, `Playing`, `Played`, `Dismissed`, or unset (untracked).
_Avoid_: List, shelf, bucket

**Standing Interest**:
A **Member**'s long-term preference for a **Game** within a specific **Group**: `Keen`, `Okay`, `Pass`, or unset. `Okay` is an expressed middle preference; unset means the **Member** has not expressed one.
_Avoid_: Rating, vote, mood, undecided

**Session**:
An ephemeral pick-a-game gathering for a selected roster of **Members** in a **Group**, where **Members** can make temporary mood adjustments without altering their **Standing Interest**.
_Avoid_: Poll, lobby, match

**Session Signal**:
A temporary per-**Game** stance (`Boost` or `Veto`) set by a **Member** inside an active **Session** that applies only to that **Session**.
_Avoid_: Vote, ballot, session interest

**Play Log**:
A record of a **Game** picked and confirmed by a **Group** from a **Session**, capturing the date and participating **Members**.
_Avoid_: Match history, session archive

**Custom Tag**:
A **Group**-scoped label added by **Members** to a **Game** (such as `optional-pvp`) for filtering within that **Group**.
_Avoid_: Category, genre, metadata override

**Metadata Correction**:
A global, user-contributed override to a **Game**'s objective multiplayer facts (player counts, free-to-play or single-copy flags, and modded-multiplayer support) that takes precedence over external sources while preserving provenance.
_Avoid_: Group override, custom metadata

**Needs Info**:
A view of a **Group**'s non-single-player **Games** missing player-count data so **Members** can backfill them globally as **Metadata Corrections**.
_Avoid_: Metadata backlog, missing queue
