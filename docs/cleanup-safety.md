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
Theme and dashboard preferences can update across tabs without rebuilding the open catalog. Receiving them must never save a stale copy of another tab's rules.

## Repairing filters after a rename

When an exact camera, lens or country rename affects your filters, choose **Check filter matches** to see the current count and the count after the rename for each affected selection. The check uses the open snapshot, including its saved lens decisions, and rolls back the proposed tables. The editor only runs this check on request.

If every item with the old name moves to one unused name and a filter repair keeps exactly the same matching items, the editor also shows the repaired count. Choose **Update current filters** for this tab, **Update saved filters** for the listed selections, or both. Review unavailable names in the filter picker after a merge, split, partial change, or a rename that would duplicate a saved selection.

Before saving a repair, Cleanup runs the same item comparison against the final tables. Camera and lens reference data can become available after the preview. If the repair would now change the selected items, the save rolls back and the editor asks you to check matches again.

Cleanup and any approved saved filters are committed together. Undo and Redo reverse the approved filter changes, preserving unrelated selections and your later changes to other filter fields. If you have since chosen different names in the repaired field, the current filters keep your later choice. If a repaired saved selection was changed or removed, the reversal stops. Review Saved filters and use Rename to restore the earlier name with the filter choices available now.

An active filter repair belongs to the history entry where you approved it. Reloading that entry keeps the repaired URL. Back and Forward open the selections encoded in their respective entries, including while a rename is saving. Other tabs keep their current Cleanup tables and matching versions of repaired saved filters until reload.

If the browser refuses to update the current URL, the old selection stays in the URL and the workspace change still takes effect. Use a dashboard to reselect a value or apply a saved selection. Undo and Redo remain available and reverse the workspace changes and any active repair that took effect.

## Replacing a workspace

A local or Drive file opens a preview before replacing the workspace.
The preview validates the settings, shows the incoming dashboards and
filters, and uses the most recent saved workspace. If those saved bytes
change while the preview is open, refresh it before replacing anything.
Omitted sections still keep their current values.

A successful replacement keeps one copy of the exact previous workspace
in the browser. Download it from the completion dialog or from **More
actions → Download previous workspace** and load it like any other
workspace file. You can also download the current workspace from the
preview before deciding. If there is no room for the backup, the
replacement does not proceed. In a temporary recovery session, the
preview can download the staged workspace and the existing recovery
banner retains the original. The replacement is only saved to the
browser when you use **Save recovered workspace**.

## Editing from more than one tab

The app and policy pages use a Web Lock named after the workspace storage
key. Hold it from the read through the database commit or rollback. A tab
can otherwise delete a newly saved chart simply by renaming a country or
undoing an earlier rename. Before applying an edit, read the current saved
workspace and check the section being edited against the tab's starting
value. Carry other changes into the rebuilt tables and the saved JSON.

Chrome can grant the next tab the lock before the previous change reaches
its copy of localStorage. After writing the workspace, [record a random
marker](../public/workspace-lock.js) in that same storage area and in
IndexedDB. Wait for the latest marker before reading the workspace. If
it has not arrived after 1.5 seconds, ask the user to retry. Ignore markers
older than ten seconds so a cleared storage area cannot block future edits.
Only the latest marker and write time are kept in the coordination database.

A rule edit owns its field. A reset owns all rules, a lens edit owns the
personal decisions and shared ratings, and an import can replace every section.
Board actions operate on the latest list. Resizing or moving a card can
coexist with another layout change. Replacing its analysis needs review.
When the same section changed, keep the other save and report the conflict.
Reload to review it after copying any draft you want to keep.

A failed database commit can restore the exact previous JSON only while
the pending write still owns the stored value. Without Web Locks or
IndexedDB, compare again immediately before saving. That check catches stale
edits but cannot serialize simultaneous writes. Use one tab for edits on
those browsers.

## Recovering an enabled rule already in browser storage

An invalid pattern saved before validation was introduced can prevent
every catalog from opening, including the sample. For an existing version 4
workspace, offer **Open temporarily** when the [validator](../src/lib/cleanupValidation.ts)
can identify the offending entries. Check each enabled pattern in its
actual engines and check crop override values. A worker or storage failure
cannot establish that a rule is invalid. Keep rejecting bad edits and
workspace imports through the usual save path.

Keep the original JSON available for download. Disable only the identified
positions in a copy so duplicate rule IDs, inherited aliases, disabled
patterns and rule order survive. Retry the same cache, sample or selected
file through normal catalog publication. Check inherited custom patterns
before a Lightroom scan to avoid repeating it. Ordinary first imports can
still wait until the SQLite worker finishes before starting DuckDB.

In a temporary workspace, Cleanup edits and Undo still validate and rebuild
the tables. Keep all workspace changes, including charts and theme, in memory
until **Save recovered workspace**. Reloading discards the temporary edits.
Exiting the sample reloads the page, so confirm before leaving it.
A failed write leaves the edits available for retry. Read the original and
the working copy from the same saved JSON, even if another tab updated a
chart before recovery began. If the JSON changes after the prompt, refuse
to overwrite it and let the user export edits. Snapshot storage remains
independent.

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
  maker. A saved identification can still need a rating. A single fixed
  lens report needs review for an incomplete rating, even if its name
  is consistent. Omit placeholders and deliberate unresolved decisions.
- **Countries** flags editable names whose final label has no matching region for shading. [Country preview](../src/lib/countryPreview.ts) uses the same region lookup for findings, the **Maps to** detail and the automatic **Map regions** step. Look up the displayed name after replacements and exact aliases. List each recorded name separately even when several names shade one region. Automatic matches leave global rules, edit timestamps, Undo and GPS coordinates untouched. **Country rules → Map regions** lists all supported regions and alternate names, including those absent from the snapshot.

Build the sets from the resolved lookups and distinct country labels.
Publish them together with the brand index after the transaction commits.
This keeps navigation independent of selected dates, camera filters,
open editors, lens suggestions and the large map geometry.

## Review rows and exact edits

[CleanupReview](../src/components/CleanupReview.tsx) owns the list, rule
navigation and change summary for the five simpler categories.
[LensReview](../src/components/LensReview.tsx) shares their search, history
and global rule controls while keeping personal decisions separate. [ExactEditor](../src/components/ExactEditor.tsx)
shows draft results. Only the latest preview can enable Save or authorize a
merge. The [review adapter](../src/lib/cleanupReview.ts) keeps the recorded
row ID separate from the editable key and the result. Search changes which
rows are visible. It never changes what a rule matches.

[Column controls](../src/components/ReviewTable.tsx) sort and filter a copy
of the visible list. Keep the complete arrays for rule execution, edits,
merge checks, previews and history. The third sort click restores the
original order. Numeric crop comparisons use the displayed precision.
When copying decisions, bulk selection affects visible compatible rows.
The footer discloses selections hidden by filters before a copy.

| Category | What one row represents | How the exact edit works |
| --- | --- | --- |
| Camera Models | Recorded spelling | Match after initial replacements. Preview the final name and camera attributes. |
| Countries | Stored spelling, including GPS-derived labels | Use DuckDB's replacement result. Missing inputs and empty or unknown keys cannot be renamed. Confirm a destination already in use, including one hidden by search. |
| Camera Brands | Recorded camera | Match the final camera name. A shared name targets multiple rows. |
| Crop Factors | Recorded camera | Start with the recorded name. The user can choose the displayed name. The first valid enabled override matching either spelling wins. |
| Lenses | Reported lens, recorded camera and active decision | Rename the spelling after initial replacements across all cameras. Preview formatting, brand resolution, personal decisions and chart labels. |
| Lens Brands | Reported lens, recorded camera and active decision | Follow the resolver's actual key. Keep assigned brands and deliberate unresolved decisions in the catalog profile. |

The exact editor and the **Add** action in the rule form update the first
enabled alias for the key in place. If all matches are disabled, reactivate
the first. Prepend a new entry only for a new key. Rule order matters when
a recorded crop override and a displayed override both match. Switching
the match selector shows the corresponding saved value until the user
types a draft. Validate the rounded factor as well as the typed value.

The pencil in the [rule table](../src/components/CleanupRuleEditor.tsx)
targets the selected rule in the current revision. Keep its ID, position
and enabled state, even for a disabled duplicate. A new exact key already
in use is a conflict. Editing by visible row number could change the wrong
rule after a sort, and using Add could reactivate a different mapping.
[Build the edit](../src/lib/cleanupRuleDraft.ts) against the original array.
Keep untouched values verbatim and preserve significant whitespace in
patterns and replacements. Skip the save when normalization yields the same
rule so Undo remains available. Keep the edit draft separate from the add
form. Failed saves allow a retry. Undo, reset and import retire stale edits.

Keep each camera's factor, source and count together. Taking the largest
factor and the strongest source separately used to invent a combination
after a camera merge. In the sample, renaming the Sony to Fujifilm X100F
yields 1,261 items for a shared brand mapping. An override on ILCE-7RM3
alone changes 643. The other 618 keep the Fujifilm sensor factor of 1.528×.

The lens brand preview groups committed rows by decision ID to preserve
body and date scope. Reuse the actual DuckDB pattern index on the cleaned
model. An assigned model, a known built-in lens or a restored Leica prefix
can trigger another lookup. Carry its evidence from the resolver, since two
rules can produce the same label. Recompute chart labels over all groups.
A protected brand can stay the same while its label gains a brand suffix.

**Lens Brands → Final formatting** runs after identification and before
qualifying shared model names. Apply the enabled replacements in order to
distinct known makers in one DuckDB query. Skip this query when none are
enabled. Leave explicit brand decisions, deliberate unresolved choices
and unknown makers alone. A model-only decision can still derive a maker.
Both previews and the saved catalog use the same formatting path.

Keep the original maker in `lens_map` alongside the displayed brand.
Use it for Lensfun matching, mount hints, autocomplete and same-body
decisions. Changing Canon to Canon Inc. would otherwise hide Canon
candidates. Stripping the displayed brand would also make a shortcut
try to assign the reserved value Unknown. The exact mapping editor
starts with the original maker to avoid running a replacement twice.

## Keeping lens decisions separate from global names

A photographer can deliberately give the same report two meanings. A
lens used through an adapter is one example. Keep the exact reported
camera and lens as the scope even if a rule changes their display names.
Join the [review queries](../src/components/useLensGroups.ts) by those two
values and the active decision ID. The same serial can contribute to two
groups when their dates differ. Reject mismatched counts between queries.

The global preview runs the draft spelling through DuckDB's final patterns
and brand patterns, then resolves all observed groups again. A decision
can protect the model and brand while another group changes the suffix
on its chart label. Check for merges across all final labels, including
two names that would converge on a new label.

[The decision editor](../src/components/LensDecisionEditor.tsx) counts the
whole reported pair across all dates for body options. Missing serials
belong to **All bodies**. Preselect a single serial only if it accounts for
every item. Only the latest body and date preview can enable an assignment.
Check for overlap before saving and again in workspace validation. A
remaining group after a partial decision cannot use a one-click shortcut
because its visible count excludes part of the proposed scope.

Focal reports such as `XCD 20-35E@20` and `XCD 20-35E@35` share an expandable family when the initial lens rules strip the suffix and the recorded camera is the same. Search and column filters still inspect each raw report. The category badge counts all pending report rows. The Needs review tab excludes skipped rows and All groups includes separate saved scopes. The table can show fewer groups than report rows.

**Review reports** previews the item count and body scope of every eligible visible report. Each selected report gets its own decision and the batch produces one Undo. A report with an active body or date override, conflicting same-body evidence or mismatched scope remains visible and requires individual review. A report pending specifications can confirm its current identification, and its missing measurements stay in the queue. **Shared specs** opens the specification editor when all visible members share the same model and maker key. Its preview counts that lens across the entire snapshot. Skipping a family defers its visible report rows for this session without saving a decision.

**Save and next** finishes the current decision and opens the next reviewable report in the filtered queue after the save commits. Search and the Skip queue stay in place. Back, Cancel and Edit existing ask before discarding changes. Visiting another category keeps the decision draft for the current catalog revision. Reloading, changing the active catalog or committing another cleanup revision retires it. The active body and date preview must still match before the draft can be saved.

## Reusing decisions across scans

Each recognized Lightroom catalog shares a lens profile across scans. Apply its decisions against the raw reports each time. A decision with no current matches has no effect. Without a catalog ID, use the exact snapshot fingerprint. [Reuse decisions](../src/lib/lensReuse.ts) lets the photographer compare a separate profile with the open catalog. Only a matching scope without conflicts can be copied. Give each copy a fresh ID and save the batch as one reversible edit.

[Compaction](../src/lib/compactLensProfiles.ts) combines validated profiles with the same catalog ID when restoring, importing, saving or exporting the workspace. Keep distinct scopes and collapse equivalent copies. For conflicting choices on identical scopes, a strictly later edit wins if both are dated. Drop ambiguous active assignments, including partial overlaps. A disabled choice stays disabled unless a later edit clearly supersedes it. Scan dates determine display details only. Leave unrelated profiles and recovery downloads intact.

Save the UTC edit time in `updatedAt` for individual aliases, replacement and formatting patterns, lens decisions and lens specification overrides. Preserve it through import, automatic reuse, Undo and Redo. Leave older entries and built-in defaults undated until edited. Recomputing findings from the current rows never changes these timestamps.

### Bringing an older workspace forward

[Migration](../src/lib/catalogCleanup.ts) needs a recognized, non-sample catalog. Accept an exact snapshot match even after a profile rename. While the catalog has no linked profile, also check legacy profiles whose name matches the original `.lrcat` filename. Skip this inference when another linked catalog uses that name. Preview each saved scope against all rows, including the original body and date bounds. Require matches on at least two distinct, non-placeholder body serials per inferred profile. A photographer could still have used the same bodies in two identically named catalogs. Keep weaker matches available for manual reuse.

Merge matching scopes from inferred profiles, drop unmatched rows from those profiles and keep all scopes from exact matches. Use the same merge for a workspace replacement preview when the catalog is already open. On catalog import the session stages the new tables, checks for concurrent cleanup edits and saves under the workspace lock. Roll back the workspace if saving the cache fails. If migration cannot be saved during a cache restore, open the cached data with the original settings. Temporary recovery keeps migration in memory until the user saves.

## Sharing lens specifications

An identification answers which lens was used on this camera in this catalog. A [specification](analytics-semantics.md#optical-specifications) describes that model across the workspace. Store the latter separately in `lensSpecs` so changing bodies, splitting dates or opening another catalog does not duplicate or lose the definition.

The editor counts all groups with the same resolved identity, including
rows hidden by search and filters. Save only the supplied fields. Keep
automatic readings and their provenance in the committed lookup, never
in the workspace. A failed write leaves the draft, queue, previous
history action and analytics intact. Importing a workspace with no
`lensSpecs` keeps existing definitions. An explicit empty list clears
them. A rule reset leaves them in place.

## Following a change and undoing it

A global rule affects this workspace, including edits made in the sample.
Counts cover only the current snapshot. Compare rows by recorded spelling
so two cameras remain distinct when their display names converge. Use the
same comparison for preview and **Last edit**. A different source for the
same display name alone changes no items. A different crop source counts
because it also affects how derived metadata is described.

Keep the previous field rules and distinct rows in the catalog session.
Publish them with the new revision only after a successful exact edit or
rule edit, even when a manual rule affects zero items here. That rule could
still affect another catalog. Opening a chart or another category preserves
this single action. Show it in the owning category only.

Undo and Redo share one record. Each checks the committed revision and
restores the edited category through the usual transaction. It captures
the state it replaces and switches the available action only on success.
This lets Redo restore the saved rule, affected rows and counts without
replaying form input or generating new alias IDs. A failed write preserves
the previous action for retry.

A personal lens edit uses the same history slot. Keep the previous
immutable profiles, including their order and the absence of a profile
before its first decision. Restoring that exact state also preserves
decision IDs on Redo. Guard the snapshot ID as well as the revision.
An unchanged form must not consume Undo. Switching categories keeps the
latest action in its original category. The Cleanup toolbar links back
to that category while showing the latest action.

A new review edit replaces the action, including a pending Redo.
A successful workspace import, global reset, other cleanup change
or catalog change retires it. A reload drops session history and
keeps saved rules. This is a single-tab guard. See the cross-tab limitation
above.

**Reset all cleanup rules** is a workspace operation, even when opened
from one category. A single arrow looked too much like Undo. The dialog
lists the categories that differ from the defaults, ignoring generated
IDs and treating absent and empty rule lists equally. Cancel has initial
focus. Dismissing the prompt or failing to save leaves the rules and
the previous action intact. Confirmation restores every global
category and keeps personal lens decisions.

The save and the editors share a DuckDB connection. During a save,
`commitCleanup` and `materializeCleanup` use `executeRows` for the schema,
camera resolution, lens contexts, optional lens brand formatting and
country labels. A queued read here would wait for its own transaction.
Editors use `runRows` even when calling the same camera and lens helpers.
This makes previews, filters and charts wait for commit or rollback,
so a failed save cannot expose temporary names or counts.

The engine retains one committed lens lookup alongside DuckDB's `lens_map`.
A country edit or a camera rename with the same resolved mount can reuse
it. Ordered lens and maker rules, scoped decisions, model specifications,
the raw-camera to mount mapping and the loaded reference revision must all
match. A successful retry after a failed reference load is a new revision.
Replacing the raw table discards the lookup. Publish its replacement only
after commit, so rollback restores the matching SQL and in-memory results.
Even on a hit, validate rules and rebuild the cleaned rows and review counts.

### First Undo on a large snapshot

In four fresh local Chrome contexts on macOS arm64 using the Vite development server at `59669e9`, saving **Leave unresolved** on a 184,705-item snapshot reached an enabled Undo and a loaded review queue in 844–855 ms. First Undo took 857–890 ms, Redo took 855–869 ms, and a subsequent Undo took 865–879 ms. The browser blocked off-origin requests and disabled service workers. Timings include Playwright polling for the controls, so they bound the interaction rather than time rendering alone.

Rebuilding `photos_clean` accounted for 344–413 ms of the 391–511 ms spent materializing cleanup. Lens context reads took 13–66 ms, each lens review query took 15–31 ms, and the SQL transaction boundaries took at most 2 ms each. The audit's 10.36 s first Undo did not recur on this snapshot and machine. The measured work was common to all four transitions, so the history path keeps the same transaction and publication checks.

## Checks

Run `npm test -- reviewTable cleanupNeeds cleanupReview cleanupRuleDraft cameraPreview cameraAttributes countryPreview lensBrandPreview lensBrandFormatting lensIdentity lensQueue lensSuggestions lensReuse cleanupChanges`
for the actual regex engines, merge counts, overlapping overrides, scoped
decisions and rollback after failed edits.
Run `npm run test:catalog` in Chrome for import rejection, two-tab theme
notifications, a failed storage write, sample controls and delayed queries.
The [recovery cases](../scripts/workspace-recovery-cases.mjs) cover a cached
catalog, a selected file and the sample. They verify the original download,
repair in Cleanup, explicit save, a storage failure and subsequent reloads.
Checks cover Overview, the filter menu and the Explorer CSV after combining
three cameras, plus rule navigation, changed rows, Undo, Redo, switching
crop keys, filtered edits and cancelling a conflicting match in fullscreen.
The lens cases check a manual model, an adapted lens, body counts, overlap
on a date boundary, failed storage, Undo and Redo. The specification tests
also cover partial edits, conflicting ratings, workspace export and reload,
Gear to Explorer CSV and an unchanged snapshot download. Run
`npm run test:navigation` to check that history restores the right category
without carrying a draft.
