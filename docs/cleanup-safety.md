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
   row matches. DuckDB runs camera names, camera brands, countries and
   final formatting for lenses and lens brands. JavaScript runs crop factor
   overrides. Lens brand fallback patterns and initial lens replacements
   run in both engines. Disabled patterns can be unfinished. Check them
   when enabled.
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

## Camera renames

A camera name in a chart can represent multiple recorded names. Keep one
row in `camera_metadata` per recorded spelling with its item count, match
key, name before final formatting, name source, final name, brand, mount,
type, crop factor and crop source. Missing names have no Rename action.
Both the committed table and a proposed rename use the same
[camera resolver](../src/lib/cameraMetadata.ts).

1. Group the raw snapshot by spelling. Run initial replacements in DuckDB.
   An exact rename can reuse those keys and counts. Typing in the editor
   never rescans the photos or rebuilds the live tables.
2. Check the first enabled exact alias. Resolve the sensor from the recorded
   name first, then the user name. Prefer the database display name only
   when the user has supplied neither an alias nor a replacement.
3. Apply final formatting and brand rules in DuckDB. Match crop overrides
   against the recorded and final names. Replaying a capture replacement in
   JavaScript can silently lose an override because the two engines use
   different replacement syntax.
4. Compare all spellings in the open snapshot, including search misses.
   Confirm when distinct display names converge. Two cameras can share
   a key even before they have the same name, so a new destination can
   also be a merge. Recheck approval whenever the draft changes.

The source and intermediate text let the list explain each step even
when an alias and a database lookup would give the same label. For example,
the sample database supplies `Sony Alpha 7R III` for `ILCE-7RM3`. A final
rule turns that into `Sony α7R III`. A replacement that changes the key to
`Camera 7RM3` takes precedence over the database name. Rename now creates
an exact alias on `Camera 7RM3`. Removing the replacement can therefore
leave that alias in the rules without a matching camera.

The expanded steps compare each stage with its own input. Red **Changed**
steps include a replacement that supplies the key for a later alias and
a database name that feeds final formatting. Purple **Overridden** shows
the database spelling when a higher priority rule wins and the database
would have changed the recorded name to something different from that
rule. Identical text and absent matches stay clear. Only a lookup on the
recorded spelling can supply this alternative. A camera identified through
a replacement alone can still provide sensor data.

**Global rename** marks an active exact alias whose target differs from
the bundled mapping for that key. The list uses the saved alias before
formatting, so later edits and reloads preserve the marker. The alias
editor and Rename produce equivalent rules. Comparing IDs would mislabel
an edited built-in rule that kept its ID.

## What needs review

[Cleanup indicators](../src/lib/cleanupNeeds.ts) use the same stable row IDs
as the review lists. A category counts rows across the open snapshot. The
header shows a single dot because a row can belong to several categories.
The indicators suggest edits for inspection. They never modify metadata.

- **Camera Models** flags shared display names where known brand, mount,
  camera type or crop factor disagree. Multiple spellings alone are common.
- **Camera Brands** flags unidentified makers unless an explicit alias
  supplies the result. **Crop Factors** flags missing factors. Neither
  flags a missing camera.
- **Lenses** uses the same pending groups as the review queue, including
  groups skipped for now. **Lens Brands** flags those still missing a
  maker. Keep decisions, placeholders and consistent fixed lenses out
  of both lists, even when the maker cannot be established.
- **Countries** flags recorded names that can be renamed and whose final
  label has no matching region for shading. The small country index is
  checked against the tile names in `worldMapTiles.test.ts`. Refresh it
  from the sorted unique tile names if the atlas or normalization changes.

Build the sets from the resolved lookups and distinct country labels.
Publish them together with the brand index after the transaction commits.
This keeps navigation independent of selected dates, camera filters,
open editors, lens suggestions and the large map geometry.

## Checks

Run `npm test -- src/lib/__tests__/cleanupChanges.test.ts` for the actual
regex engines, rollback of lens decisions and a valid follow-up edit.
Run `npm run test:catalog` in Chrome for import rejection, two-tab theme
notifications, a failed storage write, sample controls and delayed queries.
The last check compares Overview, the filter menu and the Explorer CSV
after combining three cameras under one name.
