# Analytics definitions and verification

Use these rules when changing the SQL, filters, dashboard labels or sample.
A single catalog can legitimately have several totals. Each number should make
clear which entries it describes.

## Recorded file sizes

Catalog and chart displays use decimal units, with 1 GB equal to 1,000 MB and 1 TB equal to 1,000 GB. Explorer calculations, sort order and CSV values use decimal MB. Size column filters accept a bare number in MB, a comparison with a unit such as `>= 1.5 GB`, or `—` for a missing size. An explicit equality such as `1.5 GB` also matches readings rounded to that display value.

## Counting entries

| Question | Population | Bundled sample |
| --- | --- | ---: |
| How many entries were imported? | All original and virtual photo and video rows, including invalid dates | 3,600 |
| How many entries are photos? | All photo rows, including copies | 3,468 |
| How many are videos? | All video rows | 132 |
| How many match Photos + Videos by default? | Dated originals of either kind | 3,547 |
| How many shots are in the default view? | Dated original photos | 3,415 |
| How many matching photo entries are copies? | Dated virtual photos divided by all dated photo entries | 53 / 3,468 (1.5%) |

- Catalog Info describes the whole snapshot. Its altitude percentage uses
  entries with coordinates as the denominator. Included Locations combines
  names supplied by Lightroom and LRStat. Its percentage is the share of
  named entries filled by LRStat. Scan rates divide all entries or the
  catalog reader's bytes by the scan duration before snapshot compression.
  Catalog Scan Date comes from the Lightroom scan timestamp embedded in the
  snapshot. Its subtext identifies how the snapshot was opened for this session.
  A legacy snapshot without that timestamp displays an unavailable scan date.
  Recorded Source Size totals the known file sizes with one reading per
  distinct source file. It shows the median of those same readings.
  Item Stats sums photo dimensions before Develop cropping, including
  virtual copies and undated photos. It uses stored megapixels if dimensions
  are missing. The video total sums recorded positive durations.
  Editing Time sums the available edit intervals at the
  two-minute cutoff and counts recognized tool actions outside likely
  batches for all photo entries. An action can be counted even when there
  is too little timing evidence to estimate an interval.
- Data completeness on Overview shows the selected population once and uses it
  for the coverage percentages unless a tile gives a different denominator.
  Camera and lens coverage use the names after cleanup. Focal length, 35 mm equivalent,
  aperture and shutter speed each count selected entries with a positive
  finite value. The 35 mm equivalent can come from the catalog or a crop-factor
  calculation. Estimated edit time coverage counts stills with a qualifying
  interval at the 120-second cutoff and gives the photo denominator when
  the selection also contains videos. Recorded size uses distinct identified
  source files as its denominator and loads when the panel is visible. Missing
  columns in an older snapshot appear as unavailable.
- The filter preview counts the proposed selection. After Apply, its total
  should agree with Overview, Culling, Develop and Travel for the same filters.
  The default view uses validated capture dates, excludes copies and
  selects photos. A video is one entry regardless of its duration.
- Virtual copies can have their own ratings, labels and edits. Count each copy
  using its own metadata and all active filters except the copy exclusion.
  The percentage answers “what fraction of these matching entries are copies?”
  A copy can match even if its original does not. Include each matching original
  and copy once in the denominator, even when copies are already visible.
  The Media checkbox and Culling's Virtual Copies card show this count.
  Develop and the face count keep the ordinary filtered total. Lens Blur remains
  available in the edit filters and narrows Develop like any other filter.
- **Pick Count** and **Reject Count** count matching entries flagged Picked and Rejected respectively, regardless of star rating. A group with no matching flags shows zero. The underlying table keeps the full group size alongside each absolute count. **Metric Descending** ranks groups by the selected flag count. **Most frequent first** ranks by all matching entries. On a 100% stack, each segment shows its share of the category’s picks or rejects.
- **Pick Rate** counts entries flagged Picked. **Rated 3★ or Higher**
  counts entries with three, four or five stars. Each rate divides its own
  count by all matching entries in the group, including unflagged, rejected
  and unrated entries. Both filters still apply. An unrated pick contributes
  only to the first numerator, a rejected five-star photo only to the second,
  and a four-star pick to both. The rates overlap and need not sum to 100%.
  Compare them independently in Culling or Explorer. A percentage for a group
  cannot serve as the number of observations for a median.
- Each capture year contributes its qualifying entries divided by all matching entries for that camera or lens. For 20 matching entries with two picks in one year and three in another, the segments show 10% and 15%, giving a bar of 25%. The chart names up to 20 years by matching entry count across the displayed gear and orders them chronologically. **Other years** groups the remaining dated entries and **Unknown** includes entries without a date when allowed by the filters. **Threshold** applies to the total for each camera or lens across all of its years.
- The minimum group size defaults to **50+** on Culling camera and lens rate cards and on single-axis rate bars, lines, areas and tables in Explorer. Chart headers label the control **Min**. In Explorer, use **Threshold** to set the minimum and **Show on chart** to display the picker in that view’s header. **None** disables the floor. A floor of **50+** or **100+** keeps groups with at least that many observations in the rate denominator after the global filters. Apply the floor before Top N or percentile selection. The rate and count of a retained group stay the same. Recorded Export Rate uses entries with available export metadata as its sample. Shared links and saved charts retain the choice. **Show on chart** is also available for **Exc. Unrated** on rating distributions. Each saved view retains its own settings, and changing a control directly on a custom dashboard saves the updated value.
- The sample's default 3,415 photos include 817 picks and 1,129 rated at
  least three stars. The welcome lens ranking uses pick flags alone. Saved
  charts using the old combined `keeper_rate` ask for a new metric because
  either interpretation would change the meaning of the saved chart.
- **Exc. Unrated** removes the zero-star group from Overview's Ratings Distribution and single-axis rating counts in Explorer. The one- to five-star counts stay literal, and the rest of the dashboard still uses the full global selection. The setting intersects active rating filters, applies to the median when shown, and carries into linked and saved views.
- Culling counts rejected flags independently of stars. **With Keywords**
  and **In Collections** count entries with at least one recorded membership.
  A photo with two keywords and three collections adds one to each card.
  Compare these with the matching entry count. Summing the bars in either
  ranking would count an entry once for every group it belongs to.
- Keep results tied to their chart configuration and filters. Switching
  from pick rate to star rating changes the label immediately. Keep the
  previous values out of the table and CSV until the new query succeeds.
  On failure, surface the error and withhold the export.
- Count distinct cleaned camera models, lenses and countries, excluding
  `Unknown`. Two cameras with different serial numbers but the same model
  count once and belong to the same group in charts and filters.
  Overview counts distinct known camera and lens brands on the same filtered
  rows. The menus omit their own filters to offer alternatives, so counting
  menu options would overstate the brands in a selection. Overview and Travel
  count distinct known city names. Two places sharing a name count once.
  Ignore blank names and case variants of `Unknown` in city and country
  rankings. Keep the raw spelling for exports and country cleanup rules.
- **Locations** shows Countries and Cities together. Cities matches the named city shown in Travel, including tags supplied without GPS. Select several names to include any of them. Country, city, GPS status and map area selections intersect. Cities with the same recorded name can be narrowed using Countries. All cities also includes entries without a city tag.
- **Dates → Quick ranges** use the browser's local calendar. This year and Last year cover their full calendar years. Last 12 months starts the day after the prior year's anniversary and includes today. A leap-day anniversary uses the previous February's last day. The picker shows the calculated boundaries. Saved selections, fixed cards and links retain the range name and recalculate it when used.
- Travel's **Top Country** shows the name and count from the first row of Top
  Countries, breaking ties alphabetically. **With City Tag** counts entries
  with a named city, even without GPS. **Days with GPS** counts distinct
  valid local capture dates with at least one geotagged entry, divided by
  all matching capture dates. A day with a mix of tagged and untagged shots
  counts once on both sides. Panning the map changes none of these until a
  location filter is applied.
- Divide dated entries by distinct valid capture dates for the shooting-day
  average. An undated entry contributes to neither side even when visible.
  The ISO median and its reading count both skip missing ISO. The edited
  percentage uses the displayed edited count and all matching entries.
  An empty selection has no percentage, daily average or ISO median.
- Develop's **AI Denoise** caption shows Super Resolution (SR) and Raw Details
  counts. **HDR Edit Mode** shows B&W and Point Color counts. Each count
  covers all matching entries with that feature. A panorama merged from HDR
  exposures contributes once to the **HDR Merge / Panos** total. The caption
  counts those HDR panoramas. They also contribute to the HDR Merge and
  Panorama bars in the Photo Merge & AI Enhance chart.
- A Develop KPI filters to the entries counted in its headline. In Masks, the AI count has its own filter. KPI selections intersect the other filters and each other. Select an active tile again or remove it in Edits to clear that choice. Unavailable metadata supplies no positive match, and an active zero-count selection remains removable.
- **External / PS Edits** divides flagged entries by all matching entries,
  including those without Develop adjustments. During Lightroom import a
  PSD file or an `Edit` marker in the filename sets `is_external_edit`.
  The snapshot retains that flag and the file format. Neither identifies
  the editing application, so the percentage cannot measure Photoshop use.

## Orientation, source files and exports

Lightroom stores the original pixel dimensions before applying orientation.
On import, swap width and height for quarter turns (`BC`, `DA`) and their
mirrored equivalents (`AD`, `CB`). Keep the stored axes for missing or
unrecognized codes. Orientation and aspect ratio describe the displayed
original before cropping. Rotation preserves pixel area and crop retention.

**File Extension** groups by the uppercase source extension, such as ARW
or NEF. **File Format** keeps Lightroom's broader photo categories such as
RAW. For videos, Media and the charts use the recorded extension, such as
MP4, MOV or MTS. These identify containers. LRStat does not read codecs.
An older snapshot may already have a specific video format. Where neither
field identifies the container, **Video (extension unavailable)** keeps
those entries selectable. Reimport the catalog to add extensions to older
snapshots. Saved `file=VIDEO` selections still include every video format.

Culling's **Recorded Size by Extension** includes unknown extensions.
Use a positive byte count from the asset metadata when present, then the
trailing byte count in the import hash. The snapshot omits the hash itself.
The recorded size can be stale. LRStat does not inspect the files on disk
or measure how much space deleting catalog entries would free.

**Recorded File Size (MB)** sums known sizes once per source file within
each group after filtering. If copies disagree, each group uses the largest
positive reading for that file. A virtual copy contributes its source even
if the original is filtered out. The same file can belong to several
keywords or export months, so avoid adding overlapping groups. Culling
shows coverage by distinct source file. Explorer's measured counts refer
to entries or memberships with known sizes. An entirely unmeasured group
has a missing total. Tables and CSV use decimal MB (1,000,000 bytes).
Catalog, snapshot and transfer sizes use the same decimal scale throughout
the app, from kB (1,000 bytes) to GB (1,000,000,000 bytes) and above.

**Last Export by Month** counts each item with a recorded last export
once, including virtual copies when selected. Explorer offers the month
and date in UTC. These describe the latest catalog timestamp per item,
so repeated exports do not increase the count. A missing timestamp leaves
export history unknown. Date filters still apply to capture dates.
**Recorded Export Rate** is unavailable when the Lightroom catalog has no
last-export timestamp column. New snapshots omit that field in this case.
A catalog with the field and no timestamps gives a measured 0%. For
existing snapshots an all-null stored field continues to represent 0%,
since it cannot identify whether the original catalog supplied the column.

Older snapshots open with their original orientation values and missing
file and export fields. Reimport the Lightroom catalog to refresh them.

## Capture settings from XMP

Fresh Lightroom imports read up to 4 KiB of the stored packet for each
image, virtual copy or video. LRStat matches the packet by image ID.
Each decoder retains up to 256 KiB of expanded XML per packet and accepts complete
EXIF attributes and scalar child elements in top-level RDF descriptions
of the same image. Nested settings are ignored. The snapshot records
six nullable numbers and a status. It discards XML and unrelated fields.

| Snapshot field | Interpretation |
| --- | --- |
| `xmp_exposure_bias_ev` | Camera exposure compensation in stops. Zero is a reading. Develop exposure adjustments are separate. |
| `xmp_exposure_program` | Raw unsigned EXIF exposure program code. Unrecognized codes carry no inferred mode. |
| `xmp_metering_mode` | EXIF metering mode code. |
| `xmp_focal_length_35mm` | Recorded 35 mm equivalent in mm. Existing charts still use harvested EXIF and the camera crop factor. |
| `xmp_gps_altitude` | Unsigned altitude magnitude in metres. |
| `xmp_gps_altitude_ref` | Reference code 0 for above sea level or 1 for below. A missing reference leaves the sign unknown. |

`xmp_status` is `complete` for a complete supported packet with verified
frame length and checksum, or `partial` when a read limit interrupted it.
A reading from a partial packet has no checksum guarantee. A null field
in a partial packet could still occur later. `invalid` indicates malformed
data and `unsupported` covers unrecognized formats, unsupported property
layouts and browsers without the required decompressor. Individual
invalid numbers remain null. No unique packet or no usable catalog table
leaves all seven fields null.

Older snapshots open unchanged. Reimport the source catalog to add these
fields. **Gear & Optics → Exposure Compensation at Capture** compares
negative, zero and positive readings within a capture year, exposure
program or metering mode. Each bar includes only rows with both a
compensation reading and a usable grouping value. The subtitle reports
their coverage across the filtered selection. Chart Explorer also offers
these three exposure dimensions separately.

Following [Adobe's EXIF definitions](https://developer.adobe.com/xmp/docs/xmp-namespaces/exif/),
program 0 is labeled Undefined and meter 255 is Other metering. Meter 0,
unrecognized codes and missing fields fall under Unknown. Turn off
**Hide Unknown / Empty** in Explorer to include those rows. Program
refers to the EXIF shooting program, distinct from the exposure mode
or any adjustment in Develop.

## Saved Develop tools

The Edits dashboard and **Saved Develop Tools** Explorer preset count still
photos by adjustments present in their current saved Develop settings at
import. **By Tool** ranks the twelve most common assignments, **All Tools**
shows every available category and **By Year** initially groups photos by
capture year. Switching to Develop or Exports groups actions or exports
by event year. The saved tools still describe the photo at scan time.
The preset and the Edits filter respect the selected population,
including the virtual copy setting. Each photo contributes at most once to each tool. A photo with global Exposure and two enabled
masks that use Local Texture contributes once to each of those tools.
Percentages use tool assignments. Filtering to Global Exposure keeps
every assignment on the matching photos.

The [saved field mapping](../src/lib/savedDevelopTools.ts) distinguishes
global and local controls, individual HSL colors, curves, grading,
Point Color, and detail, optics and effects controls. Existing snapshot
features such as Crop, Masks, Lens Blur, AI Denoise, retouch and lens
profiles remain separately available in the Edits filter. Lightroom can
set the existing Point Color feature flag when a swatch is present.
Saved Global Point Color identifies evidence of a nonzero change.

The [settings reader](../src/workers/developSettings.ts) inspects known
fields in the root settings and enabled mask corrections. Inactive
process families, nested profile parameters, disabled panels and local
groups, zero amounts, and subtractive-only groups cannot supply tool
assignments. A mask needs at least one enabled positive component in the
observed mask representation. It can still require Lightroom to update
the mask or load auxiliary data before rendering. The reader uses known
factory defaults, such as the raw legacy curve and common raw sharpening
values. Camera-specific defaults and custom import presets can differ.
Adjustment presence describes the saved configuration and cannot establish
the affected pixels, user intent, slider magnitude or edit sequence.

Readable neutral settings contribute no tool membership. Missing, oversized
and malformed settings contribute **Unknown** when it is shown. The
dashboard reports how many selected stills have readable settings. An
older snapshot without the fields needs a Lightroom reimport to obtain
saved tools. Grouping Develop actions or exports by Saved Develop Tool
groups their associated photos by the state at scan time. The **Develop Tool**
history dimension describes recorded operations and uses the event time.

## Recorded Develop activity

Fresh Lightroom imports summarize the history of each still image, including
virtual copies, before any dashboard filters apply. The snapshot stores
counts, occupied UTC hours and estimated elapsed seconds. Action labels,
preset names, exact event times and the Develop settings text stay out of the summary. The existing
Develop adjustment flags still describe the current state of the photo.
A recorded action can have been undone or reset since it occurred.

All field names below start with `develop_history_`. Videos and catalogs
without the required history columns have null summaries. A still with a
readable history table but no recorded rows has zero counts and an empty
tool list. Its session count and durations are unavailable. Earlier snapshots
open without these columns. Reimport the source catalog to collect them.

| Field suffix | Interpretation |
| --- | --- |
| `steps` | All recorded rows for the photo, including workflow events such as import and export |
| `unknown_steps` | Rows that the English action rules cannot classify |
| `undated_steps` | Rows without a usable timestamp, which can overlap the other counts |
| `tool_steps` | Recognized tool actions outside detected batches |
| `settings_steps` | Settings operations such as presets, sync and paste outside detected batches |
| `batch_steps` | Likely batch actions across tools and settings operations |
| `tool_counts` | One entry per recognized tool with `tool`, `individual_count` and `batch_count` |
| `sessions` | Runs of eligible tool activity at the 120-second threshold, including isolated actions |
| `intervals` | Positive gaps contributing to the 120-second estimate |
| `seconds_60`, `seconds_120`, `seconds_300` | Sums of eligible gaps using each threshold independently |
| `edit_years` | One entry per measured UTC edit year with `edit_year` and the sum of eligible gaps at the 120-second cutoff. Assign each entire gap to the year of its later action. An empty list means no eligible gaps. |

The separate `activity_hours` list groups each still's dated tool actions
outside detected batches and its recorded exports by UTC hour. Each occupied
hour holds `epoch_hour` (hours since 1970-01-01 UTC), `develop_actions` and
`export_events`. The importer uses the same ordered history scan and discards
the precise times. An empty list means no eligible events were found.
Videos and catalogs without readable history have null lists. Older snapshots
may have tool totals without this column.

The `develop_tool_hours` list breaks down those dated Develop
actions by recognized tool. A row holds `epoch_hour`, `tool` and `actions`
for one occupied photo, hour and tool combination. The counts sum to
`develop_actions` for that hour. Tools are stored alphabetically within
each hour. An empty list indicates no eligible actions. Missing history
and videos use null. The same pass over the history supplies both lists.

An export label is the English word “Export” followed by a space, a colon
or the end of the label, ignoring case and surrounding whitespace. Count
each matching row on each photo. One export of a hundred photos can add a
hundred events. Localized or removed history can leave gaps. Undated actions
can contribute to the lifetime totals but cannot be assigned to an hour.
The separate last export attribute still counts each item at most once.

The [action rules](../src/workers/developHistory.ts) distinguish global
sliders, local adjustments and tool families. For example, `exposure` and
`local_exposure` count different actions. A photo with five Exposure entries
contributes five actions but only one photo with that tool. The counts cannot
establish the direction of the change or its final value.

Point Color distinguishes global and local edits and records resets separately.
Per-color Hue, Saturation and Luminance shifts contribute to the respective
HSL categories. Color Grading includes balance and blending. A recognized
local adjustment can follow a custom mask name. Only the fixed tool key
survives import. Preset names and arbitrary notes cannot supply new keys.

Mask operations are classified by their explicit target where possible.
Graduated and radial filters share categories with their modern gradients.
An ambiguous mask operation counts once under Unspecified Mask. The
**Masking** tool filter combines all these operations without adding an
extra event. A change to Local Exposure remains a slider action, even
when its history name also refers to a mask. Historical actions alone
cannot identify which masks remain on an image.

An action is a likely batch when at least five distinct catalog items have
the exact same label within one second either side of its timestamp, including
the item itself. Apply this test before grouping labels by tool. Timing cannot
identify every batch. An undated tool action still counts outside detected
batches but contributes no timing information.

Use a timestamp for timing only when all rows at that instant are eligible
tool actions on the same still. Link consecutive eligible timestamps for that
photo in the catalog-wide timeline. Activity on another item, a settings
operation, an unknown label or another ineligible timestamp breaks the run.
Take the entire gap when it fits the threshold and skip longer gaps. For
example, gaps of 10, 80 and 210 seconds on one photo give estimates of
10, 90 and 300 seconds. At 120 seconds there are two intervals and two runs.

Leave a duration null if no gap qualifies. Time spent deciding what to do
before the first action, after the last one, or in another application is
unobserved. Short idle periods can also be counted. The three thresholds
show sensitivity to inactivity assumptions. They cannot supply statistical
confidence intervals or strict bounds on human editing time.

### Saved mask types

The **Saved Mask Types** Explorer preset counts items by type or by
capture year and type. These are the mask types recorded in the current
Develop settings. A photo with two Sky masks and a Subject mask contributes
once to Sky and once to Subject. Percentages use type assignments.
Applying the Sky Mask filter selects that photo, so the Subject category
still includes it. Multiple edit types in the Edits filter match any of
the selections. **Unknown** includes only masked items with missing or
unmapped type information. A photo can have known and unknown types.

The [position mapping](../src/lib/savedMaskTypes.ts) was inferred by
comparing the 14-character Lightroom status with saved corrections on
database version 1504001. Positions 5, 12 and 14 remain unidentified.
The overall Masks count includes any recorded mask type or general
mask flag. AI Masks includes the AI flag or any recognized AI type.
The raw flags remain separate in the snapshot. Older files without
type information retain general flags and yield Unknown for masked items.

The type indicator alone cannot establish whether each component was
enabled, how many instances were applied or which sliders they affected.
Grouping Develop actions or exports by Saved Mask Type describes the
photo at scan time. Use Develop Tool for the historical operation.

### Develop dashboard history views

**Recorded Develop Tool Use by Capture Year** ranks up to six recognized
tools by distinct photos across the displayed capture years.
Each rate uses matching photos with a readable history summary that year,
including photos with a summary of zero steps. A photo can count under
multiple tools. The batch toggle includes a photo if the tool appears in a
likely batch or outside a detected batch. The photo still counts once for
that tool. Capture years identify when those photos were taken. Edit
hours are available in [Explorer](#explorer-event-types) and Calendar. Photos without a valid capture
year stay out of the trend and count towards summary coverage if selected.

In **Develop & AI**, switch the card to **Table** and choose **Open in Chart Explorer** to carry across the **Include likely batches** setting. To build the table in Chart Explorer, select **Develop** under **Explore by**, then choose **Recorded Develop Tool Use Table** under **Chart Type**. Use **Primary Dimension** to compare the same rates by camera model, lens, shoot, ISO bucket or another compatible grouping. Each group shows its number of stills with a readable history summary out of all matching stills in that group. A tool displays 0% when the group has summaries and none record the tool, and a dash when the group has no summaries.

The table shows up to six tool columns, ranked across the included groups using distinct photos and the current batch setting. A photo with several keywords or other group memberships counts once per group and once towards a tool's overall rank. **Hide Unknown / Empty** leaves missing groups out of the table and the ranking. The overall coverage counts all matching stills, including any excluded by the grouping.

On Overview, choose **Edit Time** in the **Data completeness** card for the total estimated time, median among photos with an estimate, and coverage at maximum gaps of 60, 120 and 300 seconds. Each cutoff can have a different population. Estimates cover matching stills, including photos without a capture date when the filters allow them.

In Develop, **Estimated Edit Time** plots total time from eligible gaps of up to 120 seconds. **Edit year** assigns each gap to the UTC year of its later action. A photo can contribute to multiple edit years. Its tooltip shows the median time per measured photo within that year and how many photos contribute. **Capture year** groups each photo's full estimate by the year it was taken. **Table** shows the median per measured photo, total estimated time and coverage for each capture year. Coverage uses all matching stills in each capture year. Years with zero measured photos have missing durations. Date filters select photos by capture date in every view. Reimport the Lightroom catalog to add the edit-year view to older snapshots.

Open either chart in Chart Explorer to carry over the annual totals. To build the Edit year chart in Explorer, choose **Develop**, select **Total Edit Time** in a bar, line, area or data table, and set the primary dimension to **Edit Year (UTC)**. With Media set to **Photos only**, the Capture year chart and table open on the same stills as the Develop card. **Photos with an estimate** displays the measured and matching stills, and sorts and filters by the measured count. The CSV exports both counts as numbers.

Photos without an eligible gap or a readable summary have unknown edit time. All views respect media, virtual copies and the other filters. Videos are outside the Develop history population.

In Chart Explorer, choose **Develop → Total Edit Time by Shoot** to rank shoot and trip folders by the total estimated time spent editing their photos. Total and average use recorded Develop gaps of up to two minutes, and average and median describe only photos with an estimate. A group with no estimates has a missing value. Date filters select photos by capture date. The tooltip and underlying data show how many entries contributed to each estimate.

When grouping by keywords, collections or other dimensions where a photo can belong to more than one group, each group receives the full estimate for that photo. A Develop tool saved on a photo identifies its group membership. The duration describes the photo's editing history as a whole.

## Filter options

Each facet shows counts with its own selection removed and the other filters
retained. This keeps alternative values selectable, even after choosing none.
Camera and brand form one facet, as do lens and lens brand. A single-value
facet such as Media can therefore show more items in total than the selected
view. Year choices span the available years independently of the selected
range.

Camera, lens, brand and country searches recognize spellings from the active catalog's cleanup stages. A recorded camera such as `ILCE-1` can match its database name `Sony Alpha 1`, its display name `Sony α1` or the keyboard spelling `Sony a1`. Merged spellings find one option with its full count. If a lens report has different identifications by camera, body or date, search can find each of the resulting labels. Enter, bulk selection, exclusions and links use the displayed values.

Build [search terms](../src/lib/filterSearchTerms.ts) from distinct camera, lens and country lookups at cleanup time. Use DuckDB's actual initial replacement keys, exact names and formatting results, including lens names before identification or a personal decision. Keep earlier maker labels separate from model spellings so a model search cannot select the whole brand. Publish the index with the cleanup transaction and reuse it while typing. The index covers the current rules and recorded spellings. It excludes past edits, unused mappings, map region aliases and numeric crop overrides.

**Search filters** shares the [ten picker definitions](../src/components/useFilterPickers.ts) with the toolbar. Keep each draft under its picker ID so that matching names in different groups stay independent. Selecting a value adds to the draft using that field's normal rules. The footer counts the combined selection. Apply commits the changes together, so Back restores the preceding filters.

Enter in a populated search box checks the listed results across groups, including any pages opened with **Show more**. It preserves other choices and leaves already checked results checked. Brand selections cover their models and checking an excluded model restores it. Years and decades can be combined. Competing radio choices or date presets need an individual selection. When edit types and their alternative edit status both match, the specific edit types take precedence.

Search ranks exact labels and aliases first, followed by prefixes, contiguous text, separate words and group names. A query can include a field, such as `ISO 1600`, or a date range such as `2023-01-01..2023-01-31`. Counts beside group names describe matching options. Only the footer reports matching catalog entries.

Typed searches show every match when there are 100 or fewer across all groups. For broader searches, reserve a preview of six options per group, or twelve within a single filter. Expand complete groups in rank order while space remains in the 100-row allowance. Each **Show more** reveals up to 20 more results without shrinking other groups. This keeps a search like `Keywords` from creating a button for every distinct keyword in a large catalog. Browsing a filter with an empty search box keeps the twelve-option previews.

Global search and individual filters also match words in any order across the same option's name, brand and aliases. For example, `Sony GM` matches the Sony brand on a lens and `GM` in its model name. Separate words can match the start of a word or number. This keeps `GM` inside `Sigma` from satisfying a separate word and lets `2.8` find `F2.8`. Preserve punctuation within terms such as `24-70mm`. Individual filters keep their normal display order and use the same matching rules for Enter and the visible choices.

Opening search loads the observed exposure ranges and distinct city, keyword and collection names. These lookups preserve eligible options even when the current selection matches zero items. Changing copy or date inclusion can change which values are available. Refresh the lists for that population, ignore late results and keep [text matching](../src/lib/filterSearch.ts) in memory.

**Dates** uses inclusive capture dates. The first click starts a range
and pauses the matching count and Apply until the second click. Selecting
the same day twice chooses that day. Selecting an earlier day second puts
the dates in chronological order.

The picker and toolbar show shared months and years once, as in
**1-4 Dec 2026** and **15 Feb → 3 Mar 2024**. When the range starts
on the first of a month and ends on the last of a month, both labels
omit the days. Examples include **Feb 2024**, **Jan → Aug 2026** and
**Jan 2024 → Aug 2026**. Complete years use the year preset labels.
The editable field and shared links keep the exact range.

Click the month and year to scroll through years and choose one of the
twelve months. The start stays selected while you navigate. Use the arrow
keys to move between days, Page Up and Page Down to change months, and
Shift with those keys to change years. Escape closes the month chooser
first. Closing the calendar with an unfinished range restores the previous
selection.

**Whole month** replaces both dates with the first and last day of
the displayed month, including 29 February in leap years.

For **Years** and **Decades**, click a preset to select it alone.
Clicking the sole selection again clears it. Cmd-click or Ctrl-click
toggles individual presets. On touchscreens a tap toggles a preset.

Shift-click selects the full span from the last preset clicked without
Shift, including years with no photos. Repeat with Shift to adjust the
end of the range. Cmd+Shift-click or Ctrl+Shift-click adds that range
to the existing selection.

The keyboard button accepts a single date as `YYYY-MM-DD` or eight digits
in year, month, day order. Separate two dates with `..`, `->` or `→`.
For an open-ended range, leave the first or last date blank, as in
`..2024-01-31`. Incomplete, invalid and reversed typed dates block
Apply and the matching count.

Exposure supports any number of ISO, shot aperture and shutter speed ranges.
A photo must match at least one selected range in each restricted field.
Shot aperture is the setting used for the photo, distinct from the maximum
aperture in Lens Specs. A Gear chart click narrows its field to one range.
The original single-range links still work. Multiple selections use the
standard comma-separated lists in `iso`, `ap` and `shutter`.

**Lens Specs → Primary Focal Class (35mm equiv.)** uses the same per-shot
ranges as Gear's focal length chart and heatmap. Each shot matches one
range. Selecting several ranges includes any of them. `fl35` accepts
both single values and comma-separated lists. The heatmap also selects
the shot aperture in Exposure. The lens summary groups each lens by its
shots' equivalent ranges before counting optical attributes, so a zoom
can contribute to several ranges without counting a shot twice.

Older links may restrict the actual focal length (`fl`) or the optical
class of the lens (`lfocal`). Lens Specs shows those selections only when
present. Clearing them leaves the 35mm-equivalent selection intact.
[Focal Coverage](#optical-specifications) still describes the lens's range.

**Edits → Edit style** offers **HDR Edit** and **B&W**. Checking
both requires both styles. The style choices also apply alongside the
selected status or edit types. HDR Merge remains a separate edit type.
Single-style links open in Edit style. Older selections that combine
styles and other types as alternatives stay together under **Edit Types
(any match)** so restoring them preserves the original results.

**Edit Types** groups adjustments by tool, including global Basic controls and Local Adjustments. **Masks** contains the option for any mask, manual mask types and **Unknown Mask Type**. **AI Masks** contains the option for any AI mask and known AI mask types. An item can match any selected type across the groups. Search shows matching options in folded groups and accepts full labels such as “Local Exposure”.

Checkbox groups offer **All** before a search. It removes one field's
restriction, including rows with no recorded value. Unticking the last
choice also restores All for that field. For example, removing Japan from
Locations leaves a separate GPS restriction in place. An existing link
with `none` still matches zero until the user chooses All or a value.
The picker offers no action to deliberately empty the whole result.
Brands and models share the same inclusion rule, so clearing the final
inclusion across both restores All. Explicit model exclusions stay in effect.

Every named group in the global filter pickers can fold independently. When the picker opens, groups with more than 20 choices start folded. Count the full list before paging and skip unchecked zero-count choices already folded by the control below. In a picker with several groups, scroll up past the first group to reveal **Collapse all** and **Expand all**. Their counts include nested groups. Folded headings summarize selections, and search temporarily shows matches from any group. Clearing search restores the previous expansion state. Folding leaves the draft and applied filters intact.

When a checkbox list has matches, collapse groups of two or more unchecked zero-count options behind one control in its heading. Reveal them in their original positions so numerical ranges keep their order. Keep checked values, models included by a brand, and exclusions visible in the expanded group so each can be undone. Search always uses the full list.

Keep zero-count choices available when counts are pending, failed or all zero. A draft change in another field can also invalidate a zero until Apply. For example, changing Videos to Photos can bring back file formats. Gear counts already omit both brands and models, and edit types omit the alternative edit status.

During search, **Select shown** and **Deselect shown** add or remove
only the visible options in a list. They preserve explicit choices outside
the search. Deselect shown restores All when it removes the last choice
and does nothing if no shown choice was checked. Selecting every visible
option can still omit rows with no reading and values added in a future
catalog. Never derive the unrestricted count by summing overlapping
options such as lens traits or edit types.

Opening Exposure requests counts for observed ISO, shot aperture and shutter
speed combinations under all other catalog filters. The trigger, reset action
and summary work directly from the applied criteria, so changing filters
with the picker closed needs no Exposure query. Reuse the distribution until
the other criteria or catalog change, including when only ranges change.

Each combination contributes to a field's alternatives if it matches the
other two draft choices. It contributes to the preview total only if it
matches all three. Count each combination once, including missing readings
in unrestricted fields. This keeps both numbers current without a database
query per tap. While loading, wait for the distribution before labeling a
linked range unavailable. Reopening after an error retries the query.

The option list and its `totalCount` start with the date and copy exclusions
alone. Applying media or gear criteria to that list would hide alternatives.
For example, the sample has 3,547 dated originals, of which 3,415 are photos.
When the copy exclusion is lifted those counts become 3,600 and 3,468.

Catalog Info counts every imported entry. A 100% filter summary means
every eligible entry of the selected media type matches. The two totals
can differ even with **Photos + Videos** selected.

Media starts with original photos. Enable **Include virtual copies** to
count each copy as a separate entry alongside its selected media type.
This keeps multiple edits of one capture from inflating the default shot
count. A video can also have a virtual copy. Links and saved selections
use the same shorthand.

| Media | Originals | Originals and virtual copies |
| --- | --- | --- |
| Photos only | Omit `media` | `media=p,vc` |
| Videos only | `media=v` | `media=v,vc` |
| Photos + Videos | `media=p,v` | `media=all` |

The timestamp rules apply separately. **Media** shows the number each
checkbox would add or remove given the other draft choices. Group file
formats by shoot, media type, copy status, date validity and clock-reset
status once, then recompute the draft in memory. A flagged copy qualifies
only if both the copy policy and the date policy admit it. It contributes
once. Apply commits all Media choices together as one filter.

**Shoots / Folders** uses the same shoot name as Travel. If a relative path ends in a date folder such as `2026-05-03`, LRStat uses its parent when available. Otherwise it uses the first path component, falling back to the root name for an empty path. Folders with the same shoot name count together. An item can match any selected shoot. Choose **All shoots / folders** to keep the rest of the Media choices.

**Ratings & Tags** accepts multiple keywords and one collection alongside the rating, flag and color choices. An item must match any selected keyword and every other restricted field. When the picker opens, count each item once per distinct name in each list. A photo with two selected keywords counts once in the matching total. Show alternatives with the other filters applied. If another field changes during editing, hide the affected counts until Apply. The matching total continues to preview the whole draft.

Search covers every shoot, keyword and collection, including names beyond the first page. Selecting a bar in Travel or Culling selects its category in the corresponding field. Links and saved filters use one `shoot` or `kw` parameter per name and accept existing single-name parameters. Use the corresponding **All** option to clear a single field, even for an unavailable name.

The filter summary shows one icon per applied filter, in picker order.
Use ` / ` between filters in both the row and its tooltip. A middle dot
separates criteria within a picker, so `ISO 250–400 · f/4.5–5.6 / Picked`
counts as two filters and shares one Exposure icon for ISO and aperture.
Selections from charts or links appear in their matching pickers.
Camera Models and Lenses each show the number of exclusions. Reopen the
picker to undo an individual exclusion. Editing a draft leaves the applied
summary unchanged.

Collapsing the desktop panel leaves the applied summary, counts and **Reset** available. Hide the extra filter controls with the pickers, but keep catalog warnings visible so an ineffective exclusion is still clear. Phones keep the active groups handy, or Dates and Camera Models by default. The two layouts remember their expansion choices separately while mounted. When changing layouts mid-edit, expand the destination so the picker stays attached to its button and keeps the draft. These choices leave the filter link and browser history untouched.

Keep the pickers above the summary at every width. Pin the summary by
default so active filters stay visible while browsing charts. Unpinning
lasts until the panel unmounts. On phones the pinned
row shows the applied labels. Show filters opens the full grid directly
below the floating row so the buttons stay under the pointer.
Reuse the same controls and reserve their space in the page to keep the
current chart in place and preserve draft selections.

When the inline grid is expanded, a brief mouse hover over the pinned
summary also reveals the grid. Leave Show filters available for a direct
click. A collapsed desktop or compact phone layout requires an explicit
click, tap or keyboard action. Moving away closes a hover preview, except
while a picker is open. The picker sits outside the bar, so keep the draft
available as the pointer crosses the gap. On Apply or Cancel, close the
preview if the pointer is already outside. A change made inside the bar
leaves it open until the pointer moves away.

**Show filters** and **Hide filters** use the same slide as the hover preview, including at the top of the page. The pinned summary stays in place. The inline summary moves with the grid, and phones keep their compact set of pickers when closed. With reduced motion enabled, the layout changes immediately.

Unpinning keeps the current chart in place. If keyboard activation moves
the Pin button offscreen, move focus to the first visible content control.
When a plot fills the viewport, focus its section without adding a tab stop.

When using the keyboard, touch or Show filters, keep the grid open until
the user chooses Hide filters, clicks or tabs outside, or presses Escape.
Tabbing out uncovers the next chart control. If scrolling hides a focused
picker, move focus to Show filters so Enter can resume the draft. Escape
clears a picker search and closes the picker before it closes the panel.
Returning to the top restores the inline layout unless a picker is still
open and needs its button visible. Opening or closing the panel alone
leaves filter links and history unchanged.

Keep the action buttons 32 px tall at every width. On the smallest phones,
let the active count wrap within that height so the compact panel leaves
more of the chart visible.

The floating summary sits 12 px below the top safe area. Use that same
offset for the scroll marker and Explorer preview so the controls stay
level as they float and the chart remains reachable. Extend the floating
surface 8 px past each side of the chart cards, or 4 px on phones. Add
that distance to the padding so the buttons and pickers stay aligned.
The shadow distinguishes the panel from the cards scrolling behind it.
Clip the shadow at the join so the row and editor read as one panel.
Only the background is translucent. Keep a solid theme colour when blur
is unavailable or the user requests reduced transparency.

Compare matches with all eligible entries of the same media type, keeping
the current invalid-date, suspected clock-reset and virtual-copy policies
on both sides. A selection of videos alone can therefore show 132 of 132
videos in the sample. A date range, file format or any other selection
narrows the numerator only. Read both counts from the same batch of filter
options. While it refreshes, avoid showing the previous selection's counts.
Omit the percentage for an empty population.

A camera or lens matches if its model **or** its brand is selected. An
explicit model exclusion then removes that model from either group. With
no positive selection, exclusions apply to all models. Camera and lens
filters still both have to match. In the sample, selecting Sony lenses
(465 photos) and the Canon EF 50mm f/1.2L USM (178) and excluding the Sony
FE 35mm F1.4 ZA (123) leaves 520 photos.

Selecting a brand includes its future models and removes individual selections
already covered by that brand. Unticking the brand removes those models too.
Use **Exclude** to omit specific models, or **Clear** for an unrestricted
facet. An explicit empty selection matches zero rows. Selecting all the models
individually keeps their names in the link until you select the brand.

Cleanup can give models from several brands the same name. LRStat removes a
model from a link only when every brand associated with that name is selected.
It checks the entire cleaned catalog, including virtual copies and undated
items. Names missing after cleanup or import remain editable. This applies
to both camera and lens pickers, pasted bookmarks and browser history.

## Timelines and rankings

Year and Year-Month start with every observed period. On annual bar charts
**Categories** defaults to **All**, including when opening Overview's camera
chart. **Top N** takes years in the selected sort order. Choose **Newest
first** for recent years or **Most frequent first** for the busiest years.
**Percentile** chooses years by frequency. Apply this limit before ranking
the series, so each camera competes across the displayed years.

Store explicit Year limits in `xTopN` or `xTopMode` and `xTopPercentile`
(`e.xtop` in links) even when there is no breakdown. Older single-axis
Year charts can have a dormant `topN`. Reading it as a year limit would
silently truncate the history. This also keeps the camera budget independent
when removing or restoring a breakdown.

Yearly lines and areas, running counts and Year-Month retain the full
sequence. A timeline with 96 populated months should still have 96 months
when the user changes the series limit. Empty months are not synthesized.
With a breakdown, rank series by volume across the filtered data and
group the rest into a separate remainder. It is labelled
`Other` when that name is unused in the filtered population. If a real value is
called `Other`, the remainder uses a label such as `Remaining keywords`, with
a number appended if needed. The legend, table and CSV use the same unique
label. A camera breakdown on the sample should still account for 3,415 shots
when all cameras are included.

For a single ranked dimension such as lens, Top N limits the result to N
categories in the selected sort order. This lets dashboard cards, Explorer
and its CSV use the same rows. Fixed axes such as hours and EXIF buckets
have their own ordering and ignore the ranking control.

**Capture Date** groups the filtered selection by validated local camera day, including when measuring Develop or Export activity. Each group requires a valid date even when the global selection includes undated items. Moving from an uncapped annual or split bar to Capture Date starts with ten days and ranks by the current metric when the previous sort was oldest first. The date and series limits stay independent with a breakdown. Top N in metric order chooses and displays days by that metric, using the earlier date to break ties. Cumulative Count uses every matching capture date in its running total. Selecting a day in a single-series Capture Date bar narrows the global date filter to that day.

Changing a chart to Doughnut carries over the primary category limit and sort when the chart has an explicit category choice. Otherwise, it starts with the ten largest categories and groups the rest in Other. Category limits also work for fixed axes in a doughnut. Turn off **Group remaining categories in Other** to show only the selected categories. The legend, table and CSV use a distinct remainder label if the data already contain a category named Other. The remainder adds unrounded amounts of the displayed metric and preserves the count unit. For example, a photo with two omitted keywords contributes two keyword assignments. Existing doughnuts keep their saved selection.

Choose the primary categories before ranking breakdown series. With cities
on X and cameras in the breakdown, **All** ranks cameras across all matching
cities. Select three cities and the series ranking, remainder and medians
use those cities alone. The category limit follows X when a chart change
adds or removes a breakdown. When a single Camera Model chart limited to
three categories gains a Lens breakdown, keep those three cameras and
start Lens with its own default of ten series. A fixed axis, country map
or standalone table has no implicit category cap.

Top Percentile takes the most frequent values until their counts reach
the chosen share of the population, up to 50 categories or series. Sorting
changes their display order. Top N selects categories in the requested
order and ranks breakdown series by volume.

For example, **Alphabetic A–Z** takes the first ten camera names when
**Top 10** is selected. Ignore case when ordering names, using the original
spelling to break ties. Keep differently cased values in separate groups.
**Most frequent first** takes the ten cameras with the most matching
entries. Tied counts use the category label in
ascending order. Use exact counts for both counts and percentages.
Two cameras can have the same rounded share but different counts, and
each bar on a 100% stacked chart has the same total percentage.

Count and share links keep their existing `metric_desc` and `metric_asc`
values for frequency. For other metrics, `frequency_desc` and
`frequency_asc` let a view rank by volume independently of the metric.
For instance, a pick rate chart can show either the most frequently
used cameras or the cameras with the highest pick rates. Switching from
count to pick rate keeps **Most frequent first**. Choose **Metric Descending**
to change the selection to the cameras with the highest rates. Running totals
only offer dimension order.

**Series Order** applies after that ranking. It changes the plot, legend
and tooltip without another query. The primary sort, percentages, table
and CSV stay unchanged. For example, on a camera chart with eight focal
length ranges, selecting Ascending keeps the eight most common ranges
and draws them from wide to long. Selecting the shortest eight instead
could hide the ranges that account for most photos.

Use the calendar or bucket order for dates, hours, EXIF ranges, lens
speed and lens focal classes. Other breakdowns default to frequency.
When a user chooses Ascending or Descending, use the same defined order
as the primary axis for categories such as pick flags and lens types.
Dimension ordering keeps Unknown after the named values in both
directions. Frequency ordering includes Unknown at its observed volume.
The generated remainder always comes last, even when a real series
is named Other. Changing the breakdown starts with its own default.
Links and saved cards retain the override independently in each view.

Hovering a bar or line highlights its series in chart order and scrolls that row into view. On camera and lens pick-rate stacks, each year shows its pick count just before the percentage. If the list is too tall, move the pointer directly into the tooltip and scroll the rows. The category heading and stack total stay visible.

Hover a visible legend entry to highlight its bars, line or filled area and dim the other series. Area and Line strokes widen during emphasis so they are easier to follow through overlaps. Clicking or tapping a legend entry toggles its visibility. A hidden entry leaves the other series at their normal opacity.

Gear ranks known camera and lens names independently. Each top card shows
the winner's share of all matching entries, including entries with missing
names. Its stacked charts retain every known primary value up to the
category limit. **Keep Unknown in the breakdown** gives missing secondary
values their own stack outside the budget for named series. A photo with
a known camera and missing lens still counts towards the camera's total.
Opening the chart in Explorer or saving it to a board preserves this rule.

Culling ranks the top 18 keywords and collections by total membership.
Each horizontal bar splits that total by capture year. The year stacks
and legend run chronologically. Undated entries appear under Unknown
when included. If more than 50 years contribute, the years outside the
50 most frequent share an Other segment. Clicking a segment filters the
keyword or collection across years. Explorer retains both limits.

Explorer and custom dashboards display 200 grouped rows per table page.
Compute series, percentages and cumulative totals before paging, with
stable secondary ordering for ties. Standalone tables request one page
from DuckDB. Downloading CSV fetches all filtered groups on demand.
A chart's underlying table pages its already plotted result locally and
CSV preserves that chart's explicit ranking. Changing the selection,
configuration or sort order returns to the first page.

For a single dimension, a share such as **% of photos** uses all entries left after filters
and Hide Unknown. Keyword and collection axes count memberships. Top N and
Top Percentile only choose which categories to display. For example, with
counts 4, 3, 2 and 1, Top 3 by volume and 90% coverage both show 40%, 30%
and 20%. The missing 10% belongs to the omitted category. A breakdown has
a separate denominator within each X value, including the remainder. The
metric names the scope, for example **% within year**.

On a stacked bar with a breakdown, **% within year** would duplicate
**Photo Count** with the **100%** scale selected. Offer the count metric
once and use the scale switch for this choice. A link or saved view
that requests `pct` on a stack with a breakdown opens on the 100% scale
in its original orientation. A single series can still show a share of
the entire selection. Grouped bars, lines and tables retain explicit
percentage metrics.

Both scales use the same count query. For **100%**, divide each count by
the sum in its bar and round to two decimal places. Keep that share, the
count and the denominator together in the table and CSV. Plot a share
only once. Repeating the denominator below every tooltip entry can push
the last series and total out of view, so show just the percentages.
When legend entries are hidden, divide the sum of visible counts by the
original total. Three equal groups display as 33.33% each, with a total
of 100% or 66.67% if one is hidden.

A 100% stack of total megapixels represents the share of measured MP.
Show the original amount with its MP unit and the measurement coverage.
Use the same rounding for each segment and the visible total.

A 100% stack of Total Edit Time represents each segment's share of the estimated duration within its bar. The tooltip also shows the original duration and its coverage. In the underlying data and CSV each segment retains its duration.

For shares and rates, round once in hundredths of a percent. Multiplying
the numerator by 10,000 before division keeps exact halfway cases aligned
in DuckDB and the browser. For example, 23 of 4,000 gives 0.575% and
displays as 0.58%.

### Reading the counts and CSV

A year with two photos might have three keyword assignments and only one
known ISO. For average ISO without a breakdown, show **1 of 2** under
**Photos measured**. For keyword shares, count the three assignments.
Each keyword paired with each collection on the same photo counts as
one pair. Table headings and chart tooltips use the same units.

In default CSV exports, keep the first four fields in order. `row_count` reports the matching rows in each group. Additional fields describe the population and the metric where needed.

| Field | Meaning |
| --- | --- |
| `count_unit` | Photos, videos, items, keyword assignments, collection memberships, focal band memberships, lens trait assignments, mask type assignments or pairs of these list values |
| `eligible_count` | Measured entries for a measurement, numerator for a rate or daily average, or dated entries for first and most recent use |
| `denominator_count` | Divisor for a share, rate or daily average before rounding |
| `denominator_scope` | `selection` before a category limit, `within_<dimension>` for breakdowns, `all_cells` for heatmaps or `group` for rates and daily averages |
| `denominator_unit` | `shooting_days` for daily averages |
| `metric` | The key for edit time (seconds), video duration (minutes), export delay (days) or the ISO range. Scatter exports name the two metric keys in the value-column headers. |
| `negative_delay_count` | Entries excluded because their first recorded UTC export date preceded their camera-local capture date |
| `iso_p10`, `iso_p90` | ISO range endpoints. The median is in `metric_value`. |

Leave inapplicable fields empty. A running count accumulates previous
periods while `row_count` describes only the current period.

### Overlapping lens dimensions

One exposure can belong to several focal bands and carry several traits.
Explorer counts one membership per covered band or one assignment per trait.
Crossing these dimensions gives every pair for each exposure. A lens covering
three bands with two traits contributes six pairs. Counts in the table and
CSV use those same units. In **Focal Coverage by Camera**, each percentage
divides the band's memberships by all band memberships for that camera.
A camera's bar totals 100% before rounding. The number of distinct photos
may be smaller than the sum of the underlying counts.

## Heatmaps

Month of Year, Focal Length (35mm) and Aperture Bucket retain their full
axis order in dashboards, Explorer and saved cards. Empty buckets reserve
space in the chart. Table and CSV rows describe cells with matching entries.
A rendering limit checks both axes and their product, including empty
intersections. The limit leaves query rows, summary counts and CSV intact.

Each cell has a metric and a separate row count. For two entries at ISO 100
and 300, the table and CSV must show an average of 200 and a count of 2.
Missing values do not contribute to the average. When a cell contains entries
but no measurements, keep its count, leave its color and CSV value blank and
show a dash in the table. A measured zero remains a value.

For a percentage heatmap, divide the cell count by the sum of all cell counts after
the filters and Hide Unknown setting. This makes each percentage a share of
the displayed grid. Rounding to two decimals may leave a small difference
from 100%. On keyword and collection axes a photo can contribute to several
cells, so these shares describe memberships.

Each Explorer heatmap axis can show All categories or the first N in its own sort order. Frequency uses the observation counts across the full filtered grid. Metric order recomputes the measurement over those observations for each category, including rates, medians and distinct counts. For example, rank cameras by the median ISO of all their observations even when the other axis displays only the newest month. Membership axes account for every observed pair. Ties use the dimension’s natural ascending order, then the original label.

The two limits intersect after ranking. An empty row or column remains visible if it earned its place on the axis, and the table and CSV list only populated intersections, including groups with missing measurements. Shares use the combined count in cells retained by both axes. An unlimited axis in dimension order keeps its standard empty buckets. Older heatmaps had no active axis limits, so an old link or saved card opens with All on both axes.

When a heatmap or doughnut exceeds its plot limits, Explorer continues to offer the full result in its table and CSV. The suggested reduction applies only when selected. It limits large heatmap axes to 24 columns or 16 rows, keeping an existing axis sort where available. It limits a doughnut to the ten largest groups plus Other. Browser Back restores the previous selection.

Long horizontal charts in Explorer and saved cards show 24 rows at a time. The row controls show which part of the chart is visible and move by a page. The last window stays full and can overlap the preceding page. Drag the chart’s scrollbar or focus the plot and use the arrow, Page Up, Page Down, Home and End keys to move within the result. The table and CSV retain the full selected result. Heatmap and horizontal axes shorten long labels in the middle or show the part that distinguishes otherwise identical labels. Wider plots, including fullscreen, give those labels more room. Tooltips, tables and CSV retain the full labels.

## How to verify changes

Run `npm test` after installing dependencies. The integration tests execute
production cleanup and queries in the Node binding of DuckDB-WASM with
extension downloads disabled.

- [The small catalog](../src/lib/__tests__/fixtures/analyticsCatalog.ts) goes
  through the Lightroom row normalizer and worker Arrow encoder. Its 17 rows
  include 11 dated original photos, two dated photo copies, a video and its
  copy, and an undated photo and copy. The small counts can be checked by hand.
- [Sample tests](../src/lib/__tests__/sampleAnalytics.test.ts) open the actual
  `public/sample.lrstat`. A development-only Parquet decoder supplies Arrow
  because the Node bundle lacks an offline Parquet extension. This checks the
  data in the published file and its query results. Browser worker startup,
  SQLite file reads, DuckDB Parquet import/export and persistence need separate
  checks. When regenerating the sample, explain intentional changes to expected
  results in the same change.

## Welcome charts

The fifteen previews follow a photographer from capture and culling through editing and delivery. They include both Travel maps, the full camera mix and a focused comparison of two cameras. The previews use the synthetic snapshot with the default photo and copy filters.

| Preview | What to check in the sample |
| --- | --- |
| Hourly area | 396 photos at 18:00 and a smaller peak at 07:00. The line at 16:06 is the median capture time. |
| Lens pick rates | The Canon 5D Mark IV filter and 50–69 mm range yield only 50 mm shots. Count picks separately for each lens, 59/178 and 4/55. |
| Denoise share | Each ISO column includes edited photos with no enhancement. The caption measures AI Denoise on edited photos at ISO 1600 or higher in 2023–26. |
| Camera exports | Canon leads in recorded export events including repeats, 377 to Sony's 302. Sony has the higher share of photos with a last export timestamp, 237 of 603 (39.30%). Canon has 244 of 683 (35.72%). The filters stay the same when the measure switches. |
| Country map | 3,008 photos have a country and the other 407 stay off the map. The UK leads with 496, followed by Japan with 418. Offline lookup adds 499 country labels and four countries. |
| GPS clusters | The 37 groups cover all 3,008 geotagged photos. The UK accounts for 368 photos around London and 128 around Edinburgh. |
| Keyword picks | Golden hour leads with 88. Architecture and mountains follow with 83 each. A photo can have multiple keywords. Explorer offers the Total view on the same chart. |
| Overview camera history | Stack the counts of all seven cameras. Canon leads with 162 of 296 photos in 2019 (55%). Sony leads with 123 of 589 in 2024 (21%). |
| Lens use and pick rates | Each lens has at least 50 matching photos. Fujinon 23 mm had 512 shooting days and a 24.74% pick rate. Sigma 85 mm had 82 days and a 42.17% rate. |
| Focal length | For the same two cameras as the export comparison, compare the Sony's 35 mm equivalent median with Canon's 50 mm. |
| ISO heatmap | In each of eight years the hourly median goes from 400 at 18:00 to at least 1600 at 19:00. |
| Develop timeline | The first photos with AI Masks, AI Denoise and Generative Remove have capture years 2022, 2023 and 2024 respectively. One photo can contribute to several lines. |
| Annual activity | Camera-local captures peak in 2024 with 589 photos. Recorded Develop actions peak in 2025 with 3,209 actions in UTC. Switch to Exports (UTC) to see the recorded events peak at 288 in 2024. |
| First export | The median time from camera-local capture date to first retained UTC export date was three calendar days for 2023 captures and two for 2024. By Shoot ranks by matching photos and shows export coverage. The median was 0 days for London Event Delivery (13 eligible photos), 19 days for Tokyo Street Series (15), and 2,336.5 days for Vík Coastal Prints (16). |
| Recorded batch tool use | The table excerpt counts distinct photos with Sharpening by capture year. The total is 766 excluding likely batches and 1,329 including them. Each percentage uses the photos with readable history summaries in that year. The full Explorer table ranks tools within the selected batch setting. |

Under the default filters, 1,097 of the 3,415 synthetic photos have a last export timestamp and contribute to the recorded export rate numerator. For time to first recorded export, 1,063 photos have a usable first event in the retained history. The two measures read different fields and can have different coverage.

Start both maps at world scale. The first compares country totals and the second shows concentrations within countries. A regional crop would magnify the simplified coastline and hide the rest of the sample. Use the same logarithmic marker sizes and tooltips as Travel's ECharts fallback. Show a place name only if the whole cell shares it. A permanent label would make the cell count look like a city total.

The preview uses Travel's coarsest 1.5° grid. Hover or tap for details and pan or zoom to inspect the fixed groups. Travel recalculates the grid as you zoom, so the number of dots and the count per dot can change.

The [query definitions](../src/lib/showcaseQueries.ts) supply chart settings and filters to the generator. It runs the app's DuckDB queries offline so cleanup, buckets, eligibility and medians follow Explorer. **Explore this example** uses the same filters and carries the selected export measure, activity view or likely-batches setting into the sample URL. Both maps open Travel at world scale without a country or area filter. Narrow previews shorten some gear labels and plot the same keyword counts as horizontal bars.

Regenerate with `npm run generate:sample -- --showcase-only` to leave the snapshot untouched. The sample tests compare the generated rows to live queries and check raw readings where a claim is narrower than a bucket. Revisit the questions and captions in [showcaseSlides](../src/lib/showcaseSlides.ts) if the data changes.

## Local performance baseline

Run `npm run bench:analytics` for the sample or
`npm run bench:analytics -- /path/to/catalog.lrstat` for a local snapshot.
The script reads the file locally and prints aggregate counts and timings.
Keep personal snapshots outside the repository.

Compare the same file and Node version on the same machine. Check the totals
first. A faster timeline that omitted months would be a regression. The camera
timeline includes unknown cameras so its represented rows can be checked
against the default photo count. Cleanup is measured separately from queries.
Each operation runs once to warm up, then five times to report a median and
range. These are observations for local comparisons. They exclude initial
file decoding, browser rendering and storage, and have no CI timing threshold.

Before each timed filter refresh, the harness changes the virtual copy
exclusion. Ten queries run again and Media reuses its grouped counts.
Filter options (hit) immediately repeats the same selection. The two Culling
measurements cover the eight cards and the two list charts separately.
See the [performance notes](performance.md) for the browser checks, memory
trade-offs and rules for invalidating cached results.

## Missing measurements and 35mm equivalents

An absent measurement has no numeric value. Explorer and custom dashboards leave
a chart gap, the table shows a dash and CSV leaves the metric empty. Counts
distinguish matching rows from those with a reading. A missing series in an observed period
means zero entries, but it cannot establish an average, median or rate.

Overview reports the source counts behind each annual 35mm average. Native
EXIF takes precedence, even for a camera with a crop override. Otherwise
multiply the actual focal length by the user override or the database crop
factor, in that order. Without either source, leave the equivalent absent.
Mixing optical and equivalent values in one average would make comparisons
between formats unreliable. The three counts sum to the denominator.

## Breakdowns and running totals

Calculate each series in ascending dimension order, including the remainder,
before applying display order. A period with entries in other series still
has a running value for this series. Carry the preceding total forward or use zero
if the series has yet to start. The row count for that period stays zero.
For example, counts 2, 0, 3 produce totals 2, 2, 5. Reversing the axis shows
5, 2, 2. Omitting periods before the running sum would undercount later totals.

For a metric sort, compute the metric across the contributing rows of each
X value. Averaging subgroup averages gives small groups too much weight.
Median, distinct days and both culling rates also need the original observations.
Missing values sort last. Breakdown percentages describe the mix within
each X, so ordering X by share of the entire selection uses its volume.
Series ranking remains independent of the display order.

For a keyword or collection breakdown, one photo may enter several series.
For ranking X, count the entry once per X value after filters and Hide
Unknown. Otherwise adding a tag to a low-ISO photo can lower the year's
average and reorder the years. Within a series, each membership still
contributes. Divide within-X percentages by the total memberships so the
shares sum to 100% before rounding. This also applies when several labels
have been grouped into the remainder.

### Median populations

Show a vertical photo median only for Photo Count, % of Total and
Cumulative Count on ordered line and area charts. The exact query and
the chart's estimate from buckets share this rule in `isPhotoFrequencyMetric`.
For example, January might have 1,000 photos averaging ISO 100 and
February just ten averaging ISO 6400. Weighting dates by those averages
puts the median in February. The average ISO chart should show both
values without suggesting a median date. The same rule excludes Median
ISO, other averages, shooting days, total megapixels and rates.

Rank breakdown series by the same rules for the chart and its median
query. Apply the global filters and Hide Unknown before ranking. With
Unknown visible, an entry missing ISO still contributes to its camera's
volume. Drop the missing measurement only when computing the median.
Removing the entry earlier can move a different camera into the remainder and
give the median of an entirely different set of photos. This applies to
dates, clocks and EXIF values under both Top N and Top Percentile.

Keep the legend in series order. Within a chart, a camera or other series
that remains visible through a filter change keeps its palette slot and
matching median colour. Reuse freed slots for new names. The palette has
twelve colours, so larger breakdowns repeat colours. The synthetic remainder
has its own identity even when its display label changes. Develop has a
fixed set of seven features, so each has a permanent slot across charts.

Use the underlying row counts for median positions on percentage and
cumulative charts. A camera can account for 100% of one small bucket
and 10% of a much larger bucket. Its median should stay in the same
place when the display switches between counts and percentages.
Keep Unknown on the axis when requested, with zero weight for position.
An explicit null median means no marker. An omitted field still permits
an estimate on charts that only have bucket counts.

Use the same scale for all cameras, even when the median falls between
two readings. Place an exact value within the displayed bucket using the
grouping thresholds. Focal lengths round before grouping, so the 35–49 mm
bucket covers 34.5 up to 49.5 mm. A 35 mm reading belongs 1/30 of the way
across that bucket for both Sony and Nikon in the sample. The iPhone's
26 and 52 mm shots give 39 mm, even with no shots in that bucket.

Interpolate exposure settings logarithmically. Use the centre of each day
in its actual calendar interval. Centre open ends, mark the gap for an
absent bucket, and reverse the scale for descending axes. If the raw
value is unavailable, label a date or EXIF estimate from counts with ≈.
The welcome preview uses the Canon and Sony medians with the same chart
renderer as Explorer. The sample tests also cover the six-camera scale.
Hover or tap a series, or focus the chart and use
the up and down arrows to inspect overlapping lines. With several visible
series, only the highlighted series gets a label. Its colour and legend
identify it visually, and the screen reader announcement includes the
series name.

When only one series is visible, keep its median label on screen after
the pointer leaves. This also applies after hiding other series in the
legend. Count the visible data series, since one might have no readings
for a median. In that case its missing marker should not cause a different
series to appear selected.

### Horizontal measurement medians

On a line or area chart of ISO, aperture, focal length or crop factor,
the optional horizontal line describes an individual photo in the selected
population. The bundled sample has 96 monthly ISO averages. Their median
is 1,417.6. The median across the photos is ISO 400, which is the line
to draw even if the plotted values are themselves monthly medians.

The control and horizontal label say “Median photo ISO” because the
shaded area can suggest a different interpretation. The line describes
the photos even when it sits above the entire curve. Use regular weight
for both directions so the reference stays secondary to the plotted data.
On a narrow chart a long label can shorten to “Photo median” with the
reading and units. Keep the full wording for keyboard announcements.

The [median rules](../src/lib/medianRules.ts) choose one direction for
each eligible metric. A measurement line works on nominal and sorted X
axes too. A chart without an explicit choice keeps its vertical frequency
marker where eligible. A measurement line needs an explicit `median: 'y'`.
Store this choice with the card and in `e.median` on shared links.

1. Use the metric's raw column, including the correct choice of actual
   or equivalent values. Apply filters, Hide Unknown and the same X limits
   as the displayed cells. Keep all readings until ranking is complete.
2. Group breakdown labels into their displayed series. For either exact
   median, count each photo ID once per displayed series. A photo with
   two keywords grouped into the remainder still adds two memberships to the
   plotted count and one reading to the median. Two photos with equal
   readings each contribute. Skip NULL and omit an empty reference.
3. Compute the horizontal reference inside the existing chart query
   only when requested. Keep the plotted values, table and CSV unchanged.
   The renderer includes an invisible point at the reference because
   ECharts ignores markLine when scaling. For ISO 100, 800 and 800 the
   mean is 566.7 and the median is 800. The median must remain in range
   even when a higher series is hidden through the legend.
4. With a breakdown, show the first named series with a reading, then
   follow the series being inspected. Keep the last visible reference
   when leaving the plot to download a PNG. Hide its label on exit if
   several series remain visible. The reference itself ignores pointer
   events so crossing it cannot change the highlighted series.

See the query fixtures in `measurementMedians.test.ts`, rendered axis checks in `medianLines.test.ts` and browser coverage in `test-app-navigation-links.mjs` and `test-offline.mjs`.

## Explorer event types

Each Explorer view selects a subject under **Explore by**. This determines
what contributes to a count, the meaning of its time axes and which fields
describe the event.

| Subject | What contributes | Time fields | Available detail |
| --- | --- | --- | --- |
| Captures | One matching catalog item, including virtual copies if selected | Capture time on the camera clock | Exposure, camera, lens, focal length and other photo metadata |
| Develop | Each dated, recognized tool action outside likely batches | UTC hour of the edit | Develop Tool, including separate global and local sliders |
| Exports | Each recorded photo export, including repeats | UTC hour of the export | The photo being exported. A job with 20 photos can contribute 20 events. |

All three views use the same photo selection. A global Dates filter for 2020
can show edits in 2024 on 2020 captures. Use **Capture Year** alongside
**Edit Year (UTC)** or **Export Year (UTC)** to compare them on one chart.
Camera, country and lens describe the original photo. Rating, keywords and
other changeable metadata reflect the catalog at scan time. They cannot
establish what was true when an older edit happened. The explicit Last
Export dimensions always describe the item's most recent recorded export.

**Edit dates** and **Export dates** narrow only the activity in the current
Explorer view. Both ends are inclusive UTC dates. For example, use Dates
for 2020 and Edit dates for 2021 to count work done in 2021 on photos
taken in 2020. Switching between Develop and Exports keeps the activity
range. Returning to Captures removes it.

Charts, tables and Calendar apply the range before grouping the events.
Saved views and browser history keep it. Copy view link omits the range
unless you include filters. A restricted CSV records the two bounds in
`activity_from_utc` and `activity_to_utc`. A blank bound is open.

Activity queries expand only the relevant hourly lists and sum their
counts. Top series, Other, percentage stacks and CSV use these same counts.
Grouping by several keywords, collections or saved mask types can count
the same action in several groups. The **Tools** picker lists the recorded
tools across the catalog, including separate global and local adjustments.
Choosing multiple tools selects **Develop Tool** as the breakdown on charts
that support it. An explicit tool selection bypasses the usual ranking
of tools. Changing the breakdown to Camera, for example, then groups all
the chosen actions by camera. The mask family and its individual types
are mutually exclusive to prevent counting the same action twice.

On a Year or Year-Month timeline, a zero for a selected tool means that
other tools have recorded activity in that period. Periods with no dated
Develop activity supply no observation. The selection is stored per view.
Links retain `e.tool` for a single choice and use `e.tools` for a list.
CSV keeps the chosen keys in the `develop_tool` column.

The two date bases remain explicit in activity CSV dimension labels.
Activity charts skip the capture-year click filter.
Edit time estimates and the recorded export rate remain item measurements.
One cannot allocate a lifetime duration to edit years using action counts.

### Median edit and export dates

Chronological Year and Year-Month line and area charts show a vertical
median date by default, in either date order. Each series has its own
median after photo filters, activity dates and chart limits. The optional
CSV column `median_date_utc` follows the chart toggle. A series with no
actions has a blank date and no line.

Count each recorded action or export once, including repeats. For example,
three exports in January and one in May place the median in January.
For an even count, take the midpoint of the two central UTC hours, then
display its UTC date. The snapshot stores hourly totals, so the midpoint
can fall between hours or in a month without any events. Zero-filled
periods add no weight. If two keywords put a photo into Other, its actions
count once in that median. Two different tools used on it in the same
hour still contribute separately.

Up to ten lines are visible together. The highest-volume named series
take priority. Hover, tap or use ↑ and ↓ on the focused chart to inspect
any series with activity, including one outside the first ten.

## Explorer compatibility

[Explorer rules](../src/lib/explorerRules.ts) apply in the editor and on
custom dashboards. Keep charts, the underlying table and exports at the same
level of aggregation. A percentage or median calculated per camera cannot
be summed to recover a year's value.

| Chart | Dimensions | Eligible metrics |
| --- | --- | --- |
| Bar, line, area, table | X and optional breakdown | Counts, rates, averages, totals and measurements, including time to first recorded export. First and most recent use and 35mm source counts require a table. The ISO band requires a line or table without a breakdown. Running counts require an ordered axis. |
| Stacked bars | X and optional breakdown, required for 100% | Counts, total megapixels, total video minutes or total estimated edit time. With a breakdown use the 100% scale for shares. Without one, % of total is available for counts. Camera and lens stacks by year also support pick rate and the rate of three stars or higher with a shared denominator. |
| Pie and treemap | One category | Counts, total megapixels, total video minutes or total estimated edit time |
| World map | Country, one value per country | Capture metrics except cumulative counts, first and most recent use, ISO bands and time to first recorded export |
| GPS clusters | Viewport and zoom-dependent grid | Count of geotagged entries |
| Scatter plot and its paired table | One grouping dimension, two numeric axes | Two distinct numeric measurements, excluding cumulative counts, shares of the selection, total video duration, time to first recorded export and ISO bands |
| Heatmap | Two different axes | All except cumulative counts, first and most recent use, ISO bands and time to first recorded export |

### Customize a data table

In Explorer, choose **Data Table**, then **Customize columns**. The primary dimension stays first. Add up to five metric columns, or up to four alongside a breakdown. For example, group by Camera Model and add **First Use**, **Most Recent Use** and **Distinct Shooting Days**. Drag metric columns by the grip or activate it to choose a position. Use **Sort column** and **Sort Order** to choose the table's saved row order. The selected sort metric also supplies the denominator for any applicable minimum group size. Sorting from a column header temporarily changes the displayed row order and keeps missing values at the end.

Each row represents a filtered category and, when selected, a breakdown value. Each metric uses its own eligible entries within that group. Recorded file sizes count each source file once per group, and first export timing counts each item once within a group, including Other. **Total Video Duration** alongside capture metrics uses the matching clips with known durations and keeps still-only groups available for the other columns. Shooting-day averages use valid capture dates. Keyword and collection counts use memberships.

Column filters apply to the grouped results. For dates, enter a full date, part of an ISO date such as `2025-09`, or a comparison such as `>=2025-09-01`. Enter `—` to match missing metric values. CSV includes all groups in the chart's configured order across pages and writes the chosen columns in their display order. Dates use `YYYY-MM-DD` and missing values are empty. Temporary table sorts and column filters apply only to the table on screen.

**Round exposure averages** rounds average ISO to a whole number and average aperture to one decimal directly from the source mean, matching **Parameter Averages by Year** in Overview. It applies to both the displayed values and CSV. The standard Explorer precision is one decimal place for average ISO and two for average aperture. **35mm sources (EXIF / Database / Override)** shows the three counts behind the equivalent focal length average, including zero when a source contributes no readings. Sorting and numeric filters use the sum of the three counts.

Saved cards, workspace exports and view links retain the selected metric columns, configured row order and exposure rounding. Links use `e.cols` and `e.round=1` for the current view and the same suffixes for alternate views. Older chart configurations open with the default columns and precision for their metric. **Use default columns** restores the default layout for the current metric.

### Shooting days, flags and gear history

**Shooting Day Averages** divides dated entries or dated picks by the number of distinct valid camera-local capture dates in each filtered group. A day with no picks contributes to the divisor. A group with no valid dates has no average. The default CSV includes both counts. A date shared by two cameras counts once in each camera group and once in their combined total. Explorer recalculates this divisor when grouping small series into Other.

**Flag Coverage** divides the number of picks plus rejects by all matching entries. **Picks Among Flags** divides picks by picks plus rejects. With two picks, one reject and seven unflagged photos the rates are 30% and 66.67% respectively. If nothing is flagged, coverage is 0% and the second rate is unavailable. An unflagged photo can be a deliberate choice. A minimum for a single rate uses its denominator. A scatter plot with Picks Among Flags on either axis also applies a minimum above one to the flagged count.

In **Lens History** and **Camera History**, **Use Dates** shows **First Use** and **Most Recent Use** together, with the most recently used gear first. These columns use the earliest and latest valid camera-local capture dates in the filtered group. A group with no valid dates shows a dash, and known dates export as `YYYY-MM-DD`. **Active Days** shows distinct shooting days and photos per shooting day for the same gear. Changing the capture date range changes the history shown in both views.

### Video duration, ISO and export timing

**Total Video Duration** sums finite, positive recorded clip durations in seconds and divides by 60. Only matching video entries contribute, even with mixed media selected. The measured count distinguishes partial coverage from a fully measured group. Without any usable readings the result is unavailable. **Use videos for this card** fixes the Media group for all views of the current card and keeps its other Media selections. Save the card to retain that choice, or release Media under the card filters to follow the global selection again.

**ISO P10**, **ISO P90** and the **Median ISO** band use continuous percentiles of positive, finite ISO readings. The line shows the median of each group. Its band spans the 10th to 90th percentiles, with gaps for missing readings or missing periods. One reading produces three equal values. The table and CSV carry all three values. Use the individual percentile metrics to compare multiple series.

**Time to First Recorded Export** is a capture metric. For each entry with a valid capture date, Explorer takes the earliest retained activity hour containing an export, even if that hour contains multiple exports. It subtracts the camera-local capture date from the UTC export date and takes the median of the nonnegative calendar-day differences. Same-day exports contribute zero. The two clocks may fall on different dates near midnight. The calculation excludes negative differences and entries without a usable date or event. The preset’s default **By Shoot** table and default CSV show the usable count and the count excluded for earlier export dates. With a breakdown, the default table keeps the **Excluded** column.

The earliest retained event may be later than the actual first export if Lightroom history was cleared, truncated or unrecognised. A last-export timestamp alone cannot establish the first export. Older snapshots without hourly history need a fresh import from a catalog that still has the relevant events. **Exports** continues to count recorded events by their own UTC dates.

### Metadata sources

**Lens Brand Source** groups by the provenance of the cleaned brand. Confirmed and Inferred reflect the resolver's evidence. Saved Rule covers a cleanup rule and Lens Decision covers a scoped identification. Unresolved and Missing Lens Description are explicit resolution outcomes and stay visible with Hide Unknown enabled.

**Focal Length (35mm) Source** shows Native EXIF when the original
equivalent is available. Camera Database and Crop Factor Override identify
the factor used to calculate the equivalent. An entry with no equivalent
is Unknown and follows the chart's missing-category settings.

### Recorded settings and copy status

**Lens Profile Corrections** and **Chromatic Aberration Removal** each
group entries by their own Develop flag. Enabled means the snapshot
records that flag. Not Recorded includes explicit off settings and
catalogue schemas that did not supply the field. Both categories stay
visible with Hide Unknown enabled. **Face Records** counts entries with
one or more Lightroom face records. No Faces Recorded includes entries
that Lightroom never analyzed. Null snapshot values use Unknown.

**Copy Status** uses the regular Explorer filters. Enable **Include
virtual copies** in **Media** to compare the copy and original groups. **Edited Rate**
divides the count of entries marked edited by all matching entries in
each group, including reset and untouched entries. It uses the same
edited flag as Overview. In a breakdown by a multi-valued dimension,
each group uses its own membership count.

### Grouped scatter plots

Scatter adds three choices to the standard metrics. **Cropped Count**
counts entries marked cropped. **Crop Rate** divides that count by all
matching entries in the group. **Average Frame Retained** averages
measured crop ratios on cropped entries only and expresses the result
as a percentage. A group can have a zero crop rate and no measured
retention. Keep it in the table and CSV, omit its point and show how
many groups have no point. Keep overlapping groups at their actual
coordinates with a shared tooltip and a count on the marker.

The Lightroom importer identifies a crop from its retained area, so every
crop it flags already has a measurement. Show the measurement count in a
tooltip only when a snapshot flags more crops than have ratios. Show the
Measured Crops column and subtitle caveat if any returned group has that
gap. A group with no crops has no retention average and no missing crop
measurements. CSV keeps both counts regardless of coverage.

Filter groups by minimum size before ranking. Develop requires ten entries
per known lens, ranks by cropped count and breaks ties by crop rate and
then name. Switching Table / Plot reuses the same 15 rows. In Explorer
choose All or Top N, change the rank or group by a different dimension.
Both axes have their own eligible counts and denominators where relevant.
Changing an axis can change the groups when ranking by X.

### Other charts

A pie's percentages describe the displayed slices, including any category
limit. Select a grouped bar or table to compare rates, averages or medians.
A running count requires a time dimension, an exposure or focal length
bucket, rating, crop factor or sensor format. Metric sorting would destroy
that sequence, so the editor allows either dimension direction.

When changing charts the editor removes inapplicable breakdowns and fixes
the map dimension to Country. An unsupported metric remains visible with
an explanation. Saving and exporting resume after a valid choice. An
incompatible saved chart shows guidance and keeps its original settings
until the user edits it.

### Up to four views on one card

**Chart Settings** always has an active tab. **+** copies its configuration
to a new tab and selects it. With multiple tabs, the name field lets you
replace the numbered placeholder. Leaving that field empty keeps the
generated name. **Remove view** selects the previous neighbour, or the next
one for the first tab. A lone tab keeps any existing name and disables
renaming. A lone numbered tab uses the chart title when saved.

A Quick Preset starts a complete panel. Carrying over the old tabs could
silently mix unrelated analyses on a saved card. A preset restores its own
tabs and initial selection, resets the title and size controls, and leaves
global filters in place. A multi-view example leads each page.

Built-in panels use the same format. Keep the original view first so
existing links retain their meaning. Only the active dashboard writes
its view choices to the URL. Keep stack scale across breakdown changes,
then copy all configurations into independently editable Explorer tabs.
Compare annual totals, lens and tag rankings across breakdowns. Keep
unknown secondary values when dropping them would change a category's
population. Rank countries separately by entries and by distinct local
dates. The full country table reports counts for every known country.

Compare the settings and names of **all** tabs in their original order
when highlighting a preset and checking for unsaved changes. Browsing
tabs alone needs no confirmation. Warn before dropping edits to any tab
or the shared card title and size. A failed board save keeps the draft
available for retry. Back can recover the chart settings from the URL.
Saving a panel covers every tab. Compare earlier history entries with the
current board so that a reload still distinguishes a saved tab from an
unsaved draft. Preserve unsupported metrics as a fixed placeholder in
history so choosing Count is a real change and can be undone. Keep
unrecognised stored metric names out of links. The draft title and size
only live in the save form.

Validate the color scale in every view on workspace import. When restoring
a previously saved workspace, fall back to adaptive coloring for an
invalid scale so a presentation setting cannot discard an entire card.

The underlined Count / 100% and Picks / 3★+ controls act on the selected
tab. Leave space for them on
the left of the view selector so the buttons stay put across chart types.
On narrow cards the views have their own row above the chart title.

For example, select Camera Model as the primary dimension and limit
**Categories** to the top three. Choose Lens as the breakdown and set
**Series** to the top four. Copy the tab and reverse the dimensions to
rank lenses first. Explorer ranks categories before choosing series, so
the two tabs can show different groups. Keeping limits beside their
dimensions makes their scope clear even on a horizontal chart.

The [view helpers](../src/lib/chartViews.ts) keep the active configuration
at the top level. Only that configuration feeds queries, medians, tables
and exports. Validate every tab before saving so a hidden invalid choice
cannot get stranded on the board. The title, size and global filters are
shared. Apply edits by card ID to the latest stored board to preserve
changes saved in another browser tab.

Explorer links store the selected chart in `e.*` and its one-based position
in `e.view`. The remaining charts follow tab order in `e.alt.*`, `e.alt2.*`
and `e.alt3.*`. A default single view needs no extra fields. When `e.view`
is present, `e.n` gives the tab count and defaults to two for earlier links.
The address bar and workspace keep custom names. Copy view link uses
numbered names unless the user opts into sharing personal details.
The navigation tests cover saved and shared views in [navigation links](../scripts/test-app-navigation-links.mjs) and editing, reload, tab removal and keyboard focus across chart types in [navigation filters](../scripts/test-app-navigation-filters.mjs).

## Calendar dates and exposures

Treat capture times as local camera readings. A timezone conversion would
change the hour and sometimes the shooting day. Require a real Gregorian
date and a valid clock if supplied. Retain historical scans before 1980.
Reject year zero and years beyond next year. For still photos, treat
1904-01-01 at explicit midnight as an invalid timestamp. Videos use the
reset filter below. A date alone has no hour. A clock reading
of midnight contributes zero seconds. The worker and DuckDB cleanup use
the same format pattern. Cleanup derives dimensions again from the stored
capture string so stale day and hour fields cannot disagree with medians.

### Possible video clock resets

Video timestamps can cluster at midnight on 1 January 1904 or 1 January
1970. These spikes can distort timelines and hour charts. Treating one
date as invalid prevented the Media checkbox from restoring all affected
videos. Preserve both dates because a timestamp alone cannot prove a reset.

During cleanup, flag a video only on those dates when its explicit local
clock reads zero. Lightroom can store midnight as `T00:00`. Zero fractional
seconds also count. Leave date-only videos and every other clock reading,
including `00:00:00.001`, unflagged. A timezone suffix does not shift the
clock. Rebuild the date and hour from the capture string on snapshot reload
so older snapshots with empty calendar fields work without a fresh import.

Activity Calendar's Captures measure excludes flagged timestamps from
the plotted counts, hourly drill-down and calendar range, including when
the Media opt-in is active. The other calendar measures use independent
Lightroom timestamps and follow the global filters.

Dated views omit flagged videos by default. In **Media**, choosing
**Videos only** or **Photos + Videos** reveals an unchecked option to
include them (`resets=1`). Keep it available even with zero matches.
Applying **Photos only** clears this choice. Included videos contribute to
their recorded years, days, midnight hour and medians. Unrelated invalid
dates stay excluded.

**Include invalid dates** (`invdate=1`) admits entries with missing or
invalid capture dates. It also includes flagged videos when the selected
media type includes videos, so Media hides the separate clock-reset
checkbox. A capture date filter still requires a matching date. Reset
restores the default date and copy exclusions.

Whole-catalog counts and snapshot exports always retain these rows.

### Shutter speeds

Shutter ranges include the longer endpoint. A nominal 1/2000 second
exposure belongs in the first bucket. At six decimal places its APEX Tv
value is 10.965784, which decodes to 0.000500000098656 seconds. A strict
comparison would put it in the next bucket.

Use half a unit in the last recorded decimal place (0.0000005 stops)
as the rounding allowance. Since seconds equal `2^(-Tv)`, multiply each
nominal upper limit by `2^0.0000005` plus a guard for floating-point error.
Use these precomputed `SHUTTER_BUCKET_CUTOFFS` for comparisons in the worker
and DuckDB. Keep the original seconds for medians and the nominal limits
for chart scales. Grouping by the rounded display string would also move
genuinely longer exposures. The sample generator uses exact durations.
The sample test checks the counts in each shutter and ISO bucket.

## Time of day

Compute the median of local seconds since midnight for each displayed series.
For example, 14:01 and 14:03 have a median of 14:02. The count in the 14:00
bucket cannot recover this. Omit missing clocks, retain fractional seconds
and round only the badge to the nearest minute, capped at 23:59.

If every clock in a series fits within a period shorter than 12 hours
across midnight, use that interval. For example, 23:50 and 00:10 give
00:00. There must be a gap longer than 12 hours between the last morning
clock and the first afternoon clock. Subtract one day from the afternoon
and evening observations before taking the median, then wrap it back
onto the clock. Decide separately for each displayed series, including
the remainder, after filtering. This describes a distribution of local times
and makes no assumption that the photos belong to the same shoot.

For wider distributions or an exact 12-hour tie, keep midnight-to-midnight
ordering. For example, 06:00 and 18:00 give 12:00. Interpolation places
the marker between visible ticks even when some hours are missing. Without
an exact value, omit the marker. The landing page uses the same calculation.

On hourly line and area charts, centre the clock labels and draw a tick
at each plotted hour. ECharts normally draws category ticks on the
boundaries between points. That puts the tick for 16:00 exactly where a
15:30 reference belongs. Keep the hour ticks aligned with the points
even when a narrow chart omits some labels. The rendering test in
`medianLines.test.ts` compares the tick and reference positions in pixels.

## Lens identification

Two photographers can record the same `24.0-70.0 mm f/2.8` description on
the same camera model and use different lenses. One photographer can also
change lenses over time. Keep the reported camera, lens, body serial and
measured optics intact. Resolve the model and the brand separately.

### Evidence and grouping

| Source | Meaning in Lens review |
| --- | --- |
| Confirmed | A manufacturer name or identifying model text in the reported data supports this field. A brand alone need not identify a model. |
| Inferred | A documented built-in lens matches both the exact camera and a known description. |
| Saved rule | Global cleanup supplied a different value from today's defaults or an explicit override. |
| User assigned | A decision in this snapshot set the field or the field follows from an assigned model. |
| Unresolved | Evidence is insufficient or the photographer chose to leave the group unresolved. |
| Missing | Empty or placeholder text such as `----` or `0.0 mm f/0.0`. Keep the items in the population. |

The [recognition rules](../src/lib/lensEvidence.ts) include manufacturer
references. Require the complete optical signature and code for Tamron A057
and A058. Group the physical and equivalent descriptions for the Sony
RX100, RX100 IV and RX1R II under their respective built-in ZEISS lenses.
Use the marketed lens brand here. Leave focal lengths, equivalents and
camera brand alone. A generic mount prefix, shooting aperture, focal length
or phone model cannot identify the lens. An adapter can explain a reported
Canon lens on a Sony body, so a mount mismatch cannot veto direct evidence.

Preserve enabled global rules and their order. Saved workspaces can contain
both bundled rules and personal edits. An ID alone cannot distinguish them,
and a rule that gives the same result as today's default may be
indistinguishable from it. Review older mappings in Cleanup Rules. Resetting
the global rules replaces personal mappings too.

DuckDB cleans each spelling, then [resolves](../src/lib/lensReview.ts) only
the observed combinations of raw camera, lens and active decision. Each
item must join to one result. Keep `lens_model` and `lens_brand`, their
individual sources, the reason and the decision ID in `photos_clean`.
The shared `lens` label qualifies a description by brand when more than
one brand occurs, including Unknown. Determine that once across the entire
snapshot so filters, charts, saved cards and CSV agree even after filtering.
An inactive decision or one matching no items cannot rename a filter.
Overview counts distinct non-missing descriptions. Gear measures brand
coverage over the entire filtered population and includes inferred brands
in the available count.

### Optical specifications

Lensfun and the name parser describe the resolved lens. A personal model
decision takes priority over the report. A compatible spelling or a saved
display alias can still resolve to the reported lens. When a focal range is
missing, a substantial EXIF spread can establish a zoom for that camera,
report and decision. A single observed focal length leaves the type unknown.

The [workspace](../src/lib/lensSpecOverrides.ts) can supply a lens type,
focal endpoints and rated maximum aperture at each end. Each supplied
field takes priority. A fixed focal length implies a prime. A focal range
or variable maximum aperture implies a zoom. Discard incompatible automatic
values, such as a zoom range on a corrected prime. Keep compatible fields
and all actual exposure settings. An observed range remains provisional
even if the user supplied the aperture.

Share ratings only after identifying a maker and model. Match the maker
before display formatting and ignore case, extra spaces, dash variants
and a repeated maker prefix. A unique reference entry can join two names
for the same model. Never use the camera mount to pick a shared definition
from competing matches. A display rename can retain the original identified
lens. A snapshot assignment selects the model for its own scope first.
An unidentified report such as “50mm” cannot receive a shared rating.

The **Variable aperture** trait uses the final **Aperture Type** classification.
It means the rated maximum aperture changes across the zoom range. For
example, an f/3.5–5.6 zoom qualifies even if every photo was shot at f/8.
Neither different shot apertures nor an observed zoom range establish this
trait. A corrected rating updates both the type and the trait together.
Use Aperture Type to compare Variable, Constant and Unknown. Use Lens Trait
to count overlapping properties such as stabilization and variable aperture.

Only record positive traits. A fisheye or panoramic design can be
identified explicitly. A reference with no such tag does not establish
a rectilinear design, so there is no separate projection dimension.
An existing card or link can still name this retired axis. Ask for a
replacement in Explorer before querying it. Substituting Lens Trait
would change which entries count and could count the same entry twice.

Explorer's **Primary Focal Class** and saved lens classes assign a lens to
one band using the geometric mean of its focal endpoints. **Focal Coverage**
includes every band touched by its range. A zoom can cover Wide even when
its optical class is Standard. The [Lens Specs filter](#filter-options)
uses the 35mm-equivalent focal length of each shot for its range choices.

Converter specifications describe the combined optical system when supported.
For a rear teleconverter, reference generation requires an identified bare
lens and a stated or recognizable converter factor. It preserves an adjusted
XML range that agrees with the expected range. The Sony 21mm f/2.8 report
describes the [FE 28mm lens with the SEL075UWC](https://www.sony.com/en-ae/electronics/converters-mount-adapters/sel075uwc/specifications).
Ambiguous combined ranges and apertures remain unknown.

Lens review and analytics use the validated Lensfun data from the same
committed catalog revision. A failed or slow request leaves name parsing
and scoped observations available. The next catalog load or Cleanup
application retries the reference request.

### Photographer review

**Cleanup Rules → Lenses** ranks groups by item count across the snapshot,
including items outside dashboard filters. **Needs review** combines
identification questions and incomplete ratings. Count each affected
group once, even if both the focal range and maximum aperture are missing.
A known model can still need specifications after a lens decision.
A single consistent report from a fixed lens camera can lack a rating
even though a missing brand alone would not prompt for identification.
Omit missing descriptions and respect deliberate unresolved decisions.
**All groups** remains available for inspecting or correcting them.

**Cleanup Rules → Lens Brands → Needs review** lists recorded lens descriptions whose maker is unresolved, including a fixed lens with complete focal length and aperture metadata. The badge counts report groups across the snapshot. Blank or placeholder labels and reports covered by a saved decision or an explicit brand mapping are omitted.

**Same body** requires a named, confirmed lens on the same recorded
camera and nonempty body serial, with matching focal and maximum aperture
ranges. Show the dates and counts of those other items so a photographer
can judge the match. **Apply match** proposes the whole report and opens
the decision form with the affected scope and item count. Offer it only
when every item has a known body serial and each body supports the same
model and brand. Leave partial evidence available in the scope editor.
Competing identities still matter when reopening a decision.

**Possible matches** uses [optical comparisons](../src/lib/lensSuggestions.ts)
with other confirmed models and the bundled Lensfun reference. A matching
mount improves rank. When a Lensfun identifier lacks readable optics, its
English name can supply a review candidate. This never creates same-body
evidence. Retain converter exclusions and reject invalid optical ranges
even when a more readable name is available for manual selection.
For a report with only a focal length, compare each candidate’s widest
rated aperture with the group’s smallest positive recorded f-number.
Flag and lower the rank of slower candidates, allowing about a sixth of
a stop for rounded EXIF values. Keep them selectable. A shooting aperture
does not establish the maximum aperture of a lens.
Other mounts remain possible with adapters. Where a
verified marketed month exists, show it for context. **All lenses** searches
the full reference, including lenses an adapter may describe differently.
Personal decisions provide completion text and **Used by you** results.
They never count as independent evidence. Opening review cannot alter
chart totals. Never assign a placeholder.

A decision matches the exact raw camera and lens, optionally a body serial
and inclusive local dates. Undated items match only unbounded dates. The
preview uses the same validated capture date and join as the final result.
Narrow competing matches by body or dates, or leave them unresolved.
Reject overlapping enabled decisions even on workspace import. A brand-only
decision preserves the model. Changing the model recalculates its brand
unless the photographer supplies one. Leaving a group unresolved restores
the raw label and blocks automatic identification. Disable or delete the
decision to see the underlying rules again.

The browser stores named profiles with the workspace. A [catalog identifier](ingestion-test.md) shared by scans selects one profile across Lightroom imports, cached snapshots and downloaded snapshots. The SHA-256 of the exact snapshot bytes still identifies that snapshot for history and connects older unlinked profiles. Without Web Crypto leave personal decisions detached. **Reuse decisions** compares other profiles for explicit copying. Workspace JSON includes the decisions and any body serials used in them. A downloaded `.lrstat` contains no profile.

For a browser check, take a description shared by two cameras. Assign a
model to one body for a single year. Compare the preview with All groups,
then check Gear and the linked lens and brand filters. Verify the other
body and years remain unchanged. Reload, open another snapshot, preview a
copy, undo it and reimport the original workspace. Check the original
snapshot restores its decision and both populations retain their totals.

## Map selections and GPS coverage

GPS coverage requires a complete coordinate pair within latitude ±90° and
longitude ±180°. Keep explicit GPS at (0, 0). Ignore the unflagged zero
placeholder. A location name can exist independently of GPS. Preserve
Lightroom names and permit offline inference only when enabled. The local
lookup can identify land and nearby coastlines. Open ocean can stay unnamed.

Use exact coordinate pairs for cached results, including misses. Rounding
48.9928°N and 48.9932°N at 110°W gives the same key even though the atlas
places the points in different countries. For overlapping polygons use
the first containing feature in atlas order, regardless of the last photo.
Only try a nearest coast within 22.224 km when containment fails.

Keep a supplied Lightroom country even if the coordinates disagree. For
new imports, Location Source distinguishes `gps_polygon` (inside the atlas
polygon) and `gps_coastal` (an estimate). Both count towards LRStat Filled
and both are excluded when the offline GPS filter is off. The bundled sample
and existing snapshots with `offline_gps` have no recorded method. Keep
their generic label. Reimport the source catalogue to recalculate matches.

Treat the two longitude fields as west and east edges. West greater than
east crosses the date line. For example, 170°E through 170°W covers a
20° strip that excludes Greenwich. Both edges are inclusive and ±180°
represent the same meridian. An empty or invalid viewport matches nothing.
Use the same SQL for GPS queries and the applied catalog filter.

Cluster requests include a padded area for smooth panning. A cluster can
straddle the viewport boundary and the query can cap the number of clusters.
Count items from the underlying rows within the exact viewport, even on a
cache hit. Use cluster centres only for the displayed cluster count. When
the initial load and a pan overlap, only the newest request can publish
points, counts and readiness.

A GPS marker describes the entire grid cell. Show a country or city name
only when every item shares it. Count distinct known cities within each
cleaned country, keeping namesakes across borders separate. If some items
lack a country, report that alongside the known country count. Clicking
a cell with more than one country or with partial country coverage zooms
in. Filtering by any single country would discard part of that cell.

Show a pending count until a result matches both the current filters and
the measured viewport. A resize can happen before the browser delivers
its resize notification. **Filter view** synchronizes the renderer with
the panel and reads its bounds at the click. Subsequent pans, resizes,
fullscreen changes and mode switches only update the live view. They
leave the applied rectangle alone.

ECharts draws a single world. A pan across blank margins can move its
centre without changing the clipped bounds. Preserve that centre when
switching modes. If only one date-line edge is visible, place clusters
at both +180° and −180° on that edge, even when reusing the cached grid.

Run `npm run test:viewport` with Chrome installed. Playwright Core drives
both MapLibre and the forced ECharts fallback against a local three-photo
fixture with external requests blocked. The narrow panel shows one photo,
fullscreen shows three and closing it restores one. The tests also hold
a count query open, apply a filter in the same frame as a resize, and
check projected marker positions after a pan across the date line.

### Country values and the map camera

Countries uses cleaned country names, including Lightroom labels on photos without GPS. [Atlas spellings](../src/lib/atlasCountry.ts) connect alternate names such as Türkiye, Vatican City, Cape Verde and French Polynesia to their shapes. Preserve the displayed labels in Cleanup, rankings and filters. Clusters requires GPS, so its total can differ. Switching views preserves the camera within the new mode's zoom range and keeps any explicit location filter.

The [country name fixture](../src/lib/__tests__/fixtures/auditedCountryNames.ts) pins 86 additional spellings for 46 regions from English locale labels (en, en-GB, en-AU and en-CA) and the time zone database. Use exact names so results are independent of the browser's locale data. Check the intended region against the numeric atlas ID in `worldMapTiles.test.ts`. Several shapes have no ID and Australia shares an ID with Ashmore and Cartier Islands. Review those shapes individually. Leave missing regions unmatched. Refresh the small country index from sorted unique tile names when changing the atlas or its normalized keys.

The [map card](../src/components/WorldPhotoCoverageCard.tsx) owns the
live viewport for Travel, Explorer and custom dashboards. Travel also records
camera changes in its own history. Opening a map in Explorer passes the
current bounds in memory. The saved card records its selected mode.
Moving a board card keeps its camera by card ID until the board closes.
Only an explicit area filter affects other cards. Default shared links
omit that filter, Travel's bounds and custom view names.

When two spellings share a region, the map adds their counts before calculating the color scale. The count table, CSV and Travel rankings keep the individual spellings. For other map metrics, DuckDB groups the underlying readings by region before calculating the value and uses one of the catalog labels for that region. This keeps rates, medians and distinct file sizes accurate. Clusters have no stable row unit for export because their grid depends on the zoom and extends beyond the visible area. Use the exact viewport query for the count and date span. Both modes support PNG.
Embedded maps on primary-touch devices allow a single-finger page scroll.
MapLibre uses cooperative gestures. The ECharts fallback allows pinch zoom
and the zoom controls while embedded, with drag panning in full screen.

Selecting a shaded region filters to all its catalog spellings. A single-country cluster or a **Top Countries** bar selects that exact name. Selecting it again clears just the country filter. Test the actual filter state here. A date or area selection can leave a single region visible even when the country filter is empty or includes several names.

Use the normalized Natural Earth 1:10 million atlas for all catalogue
country maps and the local cluster basemap. The extra detail matters for
regional coastlines and small islands. Display resolution has no effect on
the ingestion worker's country lookup or coastal snap. Keep the immutable
polygons loaded across filter and legend changes. Atlas IDs can be missing
or repeated, so use the feature index for paint state and the normalized
country name to join metrics. Every displayed copy shares that state.

Only the [welcome maps](performance.md#welcome-page) use simplified
1:110 million shapes. They display fixed sample rows under a separate
ECharts registration. Keep these shapes out of the catalogue and lookup caches.
Check that every sample country has a shape when regenerating sample data.

In the initial comparison with 1:50 million, the compressed display module
grew from 236 to 979 kB. On an M4 Pro with Chrome and a restored 185k-item
snapshot, median time to the first coloured country rose from 509 to 931 ms
over six cold-cache runs. The page's JavaScript heap grew from 23 to 58 MiB.
Both atlases maintained about 60 renders per second while panning, even
with an 8× page CPU slowdown in a phone-sized viewport. The larger atlas
blocked the page for up to about a second during setup in that test.
Workers and GPU ran at host speed.

### Preparing the local map

Passing GeoJSON to MapLibre for each style change copied the whole world
to its worker each time. A URL alone also costs a full copy because
MapLibre 6.22 returns the parsed data to the page in `GeoJSONWorkerSource`.
Instead, one dedicated worker per page reads the bundled TopoJSON on first
use and builds a reusable index with MapLibre's own tiler and settings.
The page receives the ordered country names and transfers requested
vector tiles through the local `lrstat-atlas` protocol. No tile server is
needed. Include the source layer in country feature state so colours
and hover work on both sides of a tile boundary.

The atlas file is cacheable across ingestion, WebGL and ECharts. Each
consumer builds only what it needs. The country lookup index stays in
the ingestion worker. ECharts still keeps full polygons on the page
when its maps are used.

For a repeatable comparison, restore the 185k-item snapshot in Chrome,
open Travel from Overview, revisit it, then switch from Clusters back
to Countries. Time each action to the first rendered country with a
data colour. Use a local street style to remove network variance.
These are medians of three runs per build at 390 × 844 CSS pixels,
2× pixel density and 8× page CPU slowdown on the same M4 Pro.

| Measurement | 1:10m GeoJSON | 1:10m local tiles |
| --- | ---: | ---: |
| First visit | 2,288 ms | 1,052 ms |
| Revisit | 1,369 ms | 414 ms |
| Clusters to Countries | 1,039 ms | 105 ms |
| Longest page task on first visit | 936 ms | 137 ms |
| 95th percentile pan frame interval | 19 ms | 18 ms |
| Page JS heap after collection | 59.9 MiB | 16.6 MiB |

The heap row excludes workers and GPU memory. In a separate overview
check, the new tile worker held about 3 MiB of heap and 25 MiB of
backing storage. The slowdown applies to the page alone, so actual
phones may take longer to prepare tiles.

### Country colours and navigation

Both renderers use the same adaptive or linear scale. Keep the unscaled
value for tooltips. A measured zero is distinct from missing data. The
legend changes colour visibility only. Reset its range for a new metric
or population because the same slider position can mean a different value.

Use one MapLibre camera for Travel. Countries uses local data even online.
Clusters can add OpenFreeMap street detail when reachable. A failed request,
disconnect or retry changes only the style. Keep the same GPS grid and
bounds, and apply the latest points when a new style finishes loading.
Clip wide maps and PNG exports to one world centred on the camera. This
keeps the date line navigable without showing a second set of continents.

In Countries, stop zooming out at the scale **Reset zoom** chooses for
the current panel. Use the same bounds and padding for both. A short,
wide card needs side margins to keep Greenland and Cape Horn visible.
Zooming out further only adds empty space. Recalculate the minimum on
resize and release it in Clusters. Reaching the minimum still allows
panning across the date line. Reset also restores the original centre.

The display atlas omits Antarctica. Centre the overview on the midpoint
of the projected land bounds. A square Mercator canvas forces MapLibre
back to the equator and leaves a large empty area below the map. Let the
canvas grow vertically as the user zooms in. At regional zoom the canvas
can fill a tall panel. A second limit based on the panel width would
cut the map off at a square even when the camera can show more latitude.
Size it against the outer panel so that resizing the canvas cannot undo
the user's zoom. Refit the world on resize only at overview scale,
keeping the chosen longitude.
Regional views keep their zoom, so a larger panel can show more of the
surrounding area. Resizing never reapplies a location filter.

During zoom-out the canvas can still be taller than the fitted world.
Use equal camera padding above and below the map so MapLibre can reach
the final scale without first moving towards the equator. Resize the
canvas before the next paint when its height changes. Only a change
in the outer panel size should trigger a new fit. Otherwise a vertical
pan would be lost at the end of the zoom.

Keep **Filter view** in the toolbar when the camera shows the world.
Removing it can change how the title and controls wrap, which moves the
map and can resize the fullscreen viewport. Disable it until there is a
region to apply. Once applied, show **Clear filter** while the two areas
match. If the view changes, reserve the same space for **Update area**,
**Return to selected area** and **Clear**. Only Update replaces the
selected rectangle. Keep Return and Clear available at world scale.
Return fits the saved area to the current panel, which can show extra
land after a resize. Record only the camera change in browser history.

Switching to Clusters can show the points on the local atlas before
the street style arrives. MapLibre clears the canvas while replacing
the style, so the points can blink out even when the camera stays put.
Keep the last frame until the new style draws, including when the
viewport contains only ocean. Drop it immediately on movement or another
style change. For streets, allow partial progress after 500 ms since the
network can stall. For local tiles, give a slow processor up to two
seconds. This is a safety limit. A fast switch releases on the first
ready render. With a 900 ms delay injected into local tile requests,
the old limit exposed 450 ms of blank map. The new limit covered the
entire change. A 2.3 s stall still released the frame at two seconds.

Query the current grid on entry without the pan delay, since the user
may have zoomed in Countries since their last visit to Clusters.

If WebGL is unavailable or its context is lost, ECharts has one fixed
world copy. Clip blank margins and fit the wider strip of a wrapped view.
Preserve the full applied location filter until the user changes it.

### Map checks before changing the renderer or atlas

Countries starts with adaptive colouring. Travel and Explorer also offer linear and log colouring. Log maps measured values with `log(1 + value)`, so zero stays at the start of the ramp and small values can use more of the range. Missing measurements retain the no-data colour. Legend readouts, tooltips and exports use the original values. Travel keeps the scale in its link and passes it to Explorer and saved dashboard cards.

- Open Clusters, switch to Countries, zoom in and return to Clusters.
  Check that the points stay visible as streets replace the local map.
  Repeat at phone width and watch the top edge of the map while the
  loading label comes and goes. Pan during a slow load to check that
  the map responds immediately.
- To exercise a slow return from streets to Countries, delay the tile
  worker's replies by 900 ms after Clusters has drawn. The old frame
  should stay visible until the first coloured country draws. Repeat
  with a pan halfway through and check that the still disappears on
  movement. Rapidly toggle modes and check for leftover still frames.
- With four photos near Nadi and three near Apia, centre the map on 180°
  and apply **Filter view**. Going offline, switching modes and reconnecting
  should retain the same bounds and seven selected photos. With both
  clusters visible, the Clusters subtitle should report seven items.
- Compare the same country metric in Travel, Explorer and a saved card. Check hovering, keyboard and pointer legend controls, theme changes, fullscreen and PNG export. Changing a legend handle should leave the underlying rows alone. Check a fractional percentage and a missing value. Hover the colour scale on linear, adaptive and log maps. The 12-pixel band follows ECharts and compares positions on the rendered scale. The label shows the original metric. Only countries inside the selected range should light up. Leaving the scale should restore their colours without moving either handle or changing any filter.
- Test a phone-sized map and a wide desktop card at reset. Block WebGL
  separately from blocking tile requests to exercise both fallback paths.
  In Countries, try zooming out past reset with the wheel and keyboard.
  The minus button should be disabled until you zoom in. Repeat after
  leaving fullscreen and switching back from a wider Clusters view.
- Enter and exit fullscreen on Travel's World Photo Coverage in both modes,
  including on a short landscape screen. Check the rendered countries and
  clusters after resizing. Travel nests the map inside a stage, so the
  outer panel can have the correct height while the map collapses to zero.
  Explorer and saved cards place the map directly inside the panel.
  In portrait, check that the world has even space above and below it
  on entry and reset. Try a small wheel zoom in both directions and
  confirm it sticks. Repeat with the map panned across the date line.
  With animations enabled, pan to the South Pacific and zoom out one
  step to the overview. The centre should stay put as **Filter view**
  becomes disabled. Check that applying and clearing a filter leaves
  the header and map in place even when the toolbar wraps.
