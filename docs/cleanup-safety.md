# Keeping the last working cleanup rules

Cleanup rules, personal lens decisions and imported workspaces all change
the same derived data. An invalid pattern used to become a startup problem
if it reached browser storage before DuckDB tried it. Rebuilding tables
first also left a gap if the workspace write failed.

## A single edit

1. The [catalog session](maintenance.md) accepts one pending change at a time. Importing
   a workspace without a cleanup section keeps the current rules. A supplied
   section must contain the complete version 4 fields. Check its shape
   before normalization can replace missing lists with defaults. Reject
   imports with damaged saved cards. When restoring local data, skip
   unreadable cards and keep valid rules, profiles and neighboring cards.
2. Check enabled patterns even on the welcome screen and when no current
   row matches. Country and lens post-cleanup patterns run in DuckDB.
   Crop factor overrides run in JavaScript. Camera and brand rules and
   lens pre-cleanup patterns have consumers in both engines. A disabled
   pattern may be unfinished. Check it when it is enabled.
3. With a catalog open, rebuild the derived tables in a DuckDB transaction.
   Save the workspace synchronously before committing. A failed write rolls
   the tables back. If the database commit fails after the write, try to
   restore the previous workspace and warn if that also fails. The raw
   snapshot and its fingerprint stay unchanged.
4. Publish the new settings and refresh queries only after success. Ignore
   earlier filter and audit responses. Keep a failed edit in the form with
   an error so the user can correct it.

DuckDB and localStorage cannot share a durable transaction. After a tab
closes, the next load rebuilds from the saved workspace and raw snapshot.
Only the theme is synchronized live across tabs. Receiving a theme change
must never save a stale copy of another tab's rules. Simultaneous explicit
edits in different tabs still need coordination by the user.

## Checks

Run `npm test -- src/lib/__tests__/cleanupChanges.test.ts` for the actual
regex engines, rollback of lens decisions and a valid follow-up edit.
Run `npm run test:catalog` in Chrome for import rejection, two-tab theme
notifications, a failed storage write, sample controls and delayed queries.
The last check compares Overview, the filter menu and the Explorer CSV
after combining three cameras under one name.
