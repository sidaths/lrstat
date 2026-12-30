# LRStat

**100% client-side analytics for Adobe Lightroom Classic (`.lrcat`) catalogs.**

Explore years of camera gear, lens habits, travel locations, culling rates, and Lightroom Develop & AI edits directly in your browser. Your `.lrcat` catalog never leaves your machine and is never modified.

---

## Key Features

- **Read-only Lightroom import.** A local worker reads SQLite pages through `File.slice()` with a 32 MiB cache of 64 KiB blocks. It reads ahead on sequential access, checks [current Develop settings](docs/lightroom-catalog.md#current-develop-settings) for active tools and summarizes history without retaining the settings text or individual steps. It reads up to 4 KiB per XMP packet for [six capture and altitude fields](docs/analytics-semantics.md#capture-settings-from-xmp). The snapshot keeps the readings and their status. Up to three additional [local workers](docs/ingestion-test.md#progress-and-parallel-reads) decode the prefixes. The import dialog shows scan progress, a time estimate and live photo, video and GPS counts.
- **Compact `.lrstat` Parquet Snapshots:** Exports catalog analytics into a ZSTD-compressed Apache Parquet `.lrstat` file (size varies with catalog content) with embedded `KV_METADATA` provenance (original `.lrcat` filename, processed timestamp, scan duration, catalog size, bytes read from disk, GPS/location coverage counts, and Lightroom DB version).
- **Browser cache:** IndexedDB tracks the [active snapshot](docs/snapshot-storage.md). Its bytes live in the Origin Private File System (OPFS) when available or in IndexedDB. Reopen your saved `.lrstat` or source catalog once when switching from the previous cache layout.
- **Offline GPS → Country Reverse-Geocoding:** Automatically infers missing country labels from EXIF GPS coordinates using bundled Natural Earth 10m country polygons (`world-atlas`, lazy-loaded in the ingestion worker) with a 12 nautical mile (22.224 km, UNCLOS territorial sea) coastal snap fallback—completely offline and free—while separately tracking locations included in Lightroom vs. filled by LRStat.
- **35mm-Equivalent Normalization & Camera Metadata:** Normalizes focal lengths and depth-of-field aperture equivalents across medium format, full-frame, APS-C, Micro Four Thirds, 1", compact, and drone sensors using a compact offline v2 camera database (`camera-sensors.json`) that also supplies canonical camera names, brands, lens mounts, and camera types; defaults dashboards to 35mm-equivalent focal lengths while preserving actual optical values in Chart Explorer and custom dashboards.
- **5 Curated Analytics Dashboards:**
  - **Overview:** Summary KPIs, shots per year by camera model, year × month heatmap, shooting cadence by hour (with vertical median `HH:MM` indicator), ratings, pick/reject flags, color labels, and yearly EXIF parameter averages (including 35mm-equivalent focal length). The **Data completeness** card offers selection coverage, edit time estimates at three maximum gaps, and Catalog & Snapshot Info.
  - **Gear & Optics:** Camera model and lens usage, sensor format and lens mount breakdowns, shutter/aperture/35mm-equivalent focal-length/ISO distributions, exposure compensation by capture year, program or metering mode, and a focal-length × aperture heatmap.
  - **Travel & Map:** Interactive **Country Choropleth** and dynamically re-clustered **GPS Density Points** map (zoom/pan viewport clustering), clickable With/Without GPS KPIs, yearly GPS coverage, Lightroom vs. LRStat location breakdowns, top countries/cities, and top shoots/trips.
  - **Culling & Tags:** Independent pick and 3★ or higher rates by camera model and lens, file formats, virtual copies, keywords, and collections.
  - **Develop & AI:** Deep dive into Lightroom editing workflows—adjusted vs. reset vs. untouched, crops & retained frame %, masks & AI masks, B&W, HDR edit mode, HDR/Panorama photo merges, Retouching & Generative Remove, AI Denoise / Super Resolution / Raw Details, Point Color, Lens Blur, external edits, and process versions. [Recorded tool usage](docs/analytics-semantics.md#develop-dashboard-history-views) compares capture years. Estimated edit time compares UTC edit years or capture years and includes a capture-year table with median and total durations.
- **Chart Explorer and custom dashboards** let you combine dimensions with counts, rates and photographic measurements. Compare cameras, lenses, keywords, collections, GPS sources and photographic settings. Save charts to named dashboards or export PNG images and CSV data.
  - On ordered line and area charts, Photo Count, % of Total and Cumulative Count show the median capture date, time or setting along X. You can turn the line off.
  - For ISO, focal length, aperture and crop factor, enable a horizontal median to compare the chart with the individual photo readings. The label stays visible for a single series. With several series, hover, tap a series or focus the chart and use ↑ and ↓ to inspect the references. [How LRStat calculates medians](docs/analytics-semantics.md#median-populations).
- **Live Cleanup Rules:** Normalize noisy camera model names, lens models, and country strings dynamically using regex replacements and alias mappings—and inspect or override crop factors for each camera model—via a live DuckDB `photos_clean` table with no re-ingest required.
- **Global Filters & Themes:** Sticky filter bar (dates, **Camera Specs** for sensor format / camera type / lens mount, camera models, lenses, locations, **Ratings & Tags**, edits, media) plus click-to-cross-filter across charts, Workspace JSON export/import, and **System / Light / Dark** themes.

---

## How It Works

See the [Lightroom catalog guide](docs/lightroom-catalog.md) for the SQLite
tables, join keys and a worked example of an original and its virtual copy.

```text
Lightroom Classic (.lrcat)
  │  Read-only File.slice() reads (@journeyapps/wa-sqlite worker, 64 KiB blocks)
  │  Resolve lookups, decode APEX, validate dates, bucket values and infer countries offline
  │  Summarize history and saved settings
  ▼
Columnar Apache Arrow IPC stream
  ▼
In-Browser DuckDB-WASM
  ├─▶ photos_raw  ──▶ ZSTD Parquet export (.lrstat + embedded KV_METADATA) ──▶ OPFS / Download
  └─▶ photos_clean (live cleanup rules & camera-sensors.json v2 metadata) ──▶ React + Apache ECharts Dashboards
```

---

## Getting Started

### Prerequisites

- **Node.js** and **npm**. We recommend the [Node.js version pinned for CI](.node-version).

### Install & Run Locally

```bash
git clone git@github.com:sidaths/lrstat.git
cd lrstat
npm install
npm run dev
```

Open the local URL shown by Vite (default <http://localhost:5173/>). On the
welcome screen, choose **Import `.lrcat` or Open `.lrstat`** and select a
Lightroom Classic catalog or an exported LRStat snapshot.

LRStat can restore a cached catalog directly. To switch catalogs or snapshots
while one is open, choose **More actions → Import catalog or snapshot…**.
A successful import becomes the cached catalog for future visits. Other
tabs keep using their open catalog until they reload.

### Save to Google Drive

Configured builds can save `.lrstat` snapshots and workspaces to your own
Google Drive. See the [Drive guide](docs/cloud-storage.md) for setup,
workspace import, and how Sign out and Disconnect work.

### Bookmark or share a view

Bookmark the address bar to keep the current dashboard, filters and chart
settings. Back and Forward revisit applied changes. To try an example, append
`#/overview?sample=1&y=2023` to the app URL. That link opens the bundled
sample and shows 532 photos without replacing your cached catalog. Dashboards,
saved filters and cleanup rules created while you use the sample are saved
in this browser, unless you are working in a temporary recovery session.

On the welcome screen, use **Choose a chart question** below the preview to select one of 15 sample questions. The carousel scrolls past each question along the shorter route to your selection. Use the buttons on either side of the picker, the arrow keys on the preview track, or swipe to move one question at a time. Choosing a question or inspecting the preview pauses rotation until three minutes have passed without interaction. Rotation waits while the question picker is open or the preview is offscreen. **Pause auto-advance** keeps rotation paused until you choose **Resume auto-advance**. With reduced motion, choosing a question changes it immediately and auto-advance is disabled.

**Explore this example** opens that preview with its sample filters and selected measure, then focuses the result. Use Back to return to the same preview, measures and pause setting. Both maps open Travel & Map in the matching mode. In Clusters, zooming regroups the photos. The full camera history opens **Overview**, and the editing timeline opens **Develop & AI**. **Try Sample Catalog** opens your Home dashboard.

A regular link carries settings and uses the catalog open in the recipient's tab.
If the browser has no catalog, import one to continue from the bookmark.
Custom dashboard links use the board's ID and survive renaming and reordering.
If the board is missing, LRStat opens Home. After restoring a workspace
containing the board, choose **Open restored dashboard** to use the link.

Use **Export Workspace** and **Load Workspace** to transfer dashboards,
saved filters and cleanup rules. Loading opens a preview of the current
and incoming settings. Choose **Back up current workspace** for a copy or
**Replace workspace** to apply the file. A successful replacement keeps
one previous workspace. Get it from **More actions → Download previous
workspace** and load it the same way.

### Filter the catalog

Choose **Search** on the filter bar. Hover over the button to see which shortcuts are available in your browser. LRStat supports **Ctrl Shift Space**, **Ctrl Shift F**, **/** and, on Apple devices, **⌘ K**. It skips known browser and system conflicts and leaves the shortcuts alone while you type in a field. To disable the single-key shortcut in this browser, uncheck **Use / shortcut** beside Browse filters.

Search across all ten filters or choose a group to browse. For example, search for `Tokyo`, choose the city, then search for `Picked` and select it. The count previews both choices. Choose **Apply** or press **⌘ Enter** on Mac or **Ctrl Enter** on other platforms to update the dashboard in one step.

After typing a search, press **Enter** in the search box to check the listed results. Searches with up to 100 matches show every result. For broader searches, check how many results each group shows and use **Show more** to include another page. If several results compete for a single choice, such as a collection, choose one yourself. Use **↑** and **↓** to move through results and **Space** or **Enter** to toggle the focused item.

An item must match all selected filter groups. If the preview shows **0 matching**, try removing a filter. **⌘ Enter** and **Ctrl Enter** wait for the count and leave the dialog open at zero. You can still choose **Apply** to keep an empty result deliberately.

**Esc** clears the search text first. With an empty search box, **Esc** takes you back from a group to all ten filters. Your choices stay selected until you apply them or discard them with **Cancel** or a final **Esc**. The regular browser Find shortcut stays available.

Choose one or more shoots under **Media → Shoots / Folders**. To filter videos by extension, choose **Videos only** or **Photos + Videos** and select formats such as MP4 or MOV. **Ratings & Tags** lets you select several keywords along with a collection, ratings, flags and color labels. An item can match any selected keyword and any selected shoot. Search finds names beyond the first page. Selections from Travel and Culling appear in the same filters. [How LRStat counts these choices](docs/analytics-semantics.md#filter-options)

Search **Camera Models**, **Lenses** and **Locations** by the recorded name, a name from Cleanup or the current label. For example, try `ILCE-7RM3`, `Sony Alpha 7R III` or `Sony a7R III` in the sample. All three find **Sony α7R III**. Selecting it includes every photo grouped under that name.

In **Search** or an individual filter, you can type words in any order. Try `Sony GM` or `GM Sony` to find the three Sony GM lenses in the sample, then add `70-200` to narrow the list to one. Each word must match the same option, including its brand and earlier names.

In a picker with several groups, scroll up past the first group to reveal **Collapse all** and **Expand all**. Each action shows how many groups it controls.

In **Lens Specs**, select one or more **Primary Focal Class (35mm equiv.)**
ranges to match the settings used for each shot. Gear chart clicks select
the same ranges. Undo model exclusions in **Camera Models** or **Lenses**.
Under **Edits → Edit style**, select **HDR Edit** or **B&W**.
Checking both requires both styles. **Media → Include invalid dates**
includes missing capture dates and suspected video clock resets.

**Edits → Edit Types** has separate **Masks** and **AI Masks** groups. Choose a specific mask type or the broader **Masks** or **AI Masks** option.

In **Dates**, open the calendar and choose a start and end day. Choose
the same day twice for a single day. Use the arrows to move between months,
or click the month and year to scroll through years and pick a month.
**Whole month** selects the displayed month. Choose **Apply** to filter.

For years and decades, click a preset and Shift-click another to select
the range. Cmd-click on Mac or Ctrl-click elsewhere adds or removes a
preset. On a touchscreen, tap each preset to toggle it.

Use the keyboard button to type a date such as `2024-02-15` or a range
such as `2024-02-15..2024-03-03`. Leave either side of `..` empty for an
open-ended range.

Choose **Saved** in the catalog filter bar to open the **Saved filters** dialog and save the current filters by name. On a phone, use the bookmark icon. To reuse a set, choose it under **Load saved filters** and click **Apply filters**. Expand **Manage saved filters** to rename, replace with the current selection, reorder or remove the selected entry.

To compare two sets on the open catalog, choose **Compare** or the side-by-side columns icon on a phone, then choose the sets from the saved list. The comparison shows the matching population and separate pick and rating counts and rates. You can apply either selection from Compare. Workspace exports include saved filters, which can contain private labels or coordinates.

### Organise dashboards

New workspaces start with built-in dashboards only. Select **Dashboards**
at the end of the dashboard strip, then select **New dashboard**. On a
narrow screen, **Dashboards** is the last item under **More dashboards**.
You can also open **Dashboard Manager** from **More actions**.
Start with a blank dashboard or choose a template under **Start from**. Use **Year in Review** with a capture-year filter, **Keeper Review** to compare what you flagged, edited and exported, or **Archive Footprint** to review catalog growth and typical file sizes. Each template creates editable cards.

Drag a page with a mouse or pen, or drag its six-dot grip on touch. Drop
inside the list to reorder, or press Escape or drop outside to cancel. You
can also use **Move up** and **Move down**. Hide pages or select the house button on a visible
dashboard to make it **Home** when you visit the app without a view link. Hidden dashboards
remain available through the manager and their links. **Restore navigation
defaults** shows all dashboards in their original order and makes Overview
home. The **Dashboards** action always stays last.

To save your first chart from Chart Explorer, click **Save**. Dashboard
Manager asks for a dashboard name and lets you pick an icon. Creating
the dashboard also saves the chart. Later saves let you choose a dashboard
or create another one. Choose **Open dashboard** to visit the destination
after saving. Cards follow the open catalog and its global filters by default.

Open **Card filters** before saving to fix selected groups from the global filters. For example, fix Cameras to Canon on one card and Sony on another, then use the global date filter to change the period on both. Each card lists its fixed selections. To change or clear them, open the card in Explorer, adjust **Card filters**, and choose **Update card**. Fixed values stay in the workspace after a catalog or Cleanup change. If a value has disappeared, set the new value in the global filters and choose **Use** beside the affected filter on the card. Workspace exports include fixed selections. A board view link relies on the recipient’s workspace. From Explorer, include filters when copying a view link to share the preview’s effective selection.
Supported built-in charts offer an **Add to dashboard** bookmark button. Upgraded workspaces keep their existing boards and cards.

On a custom dashboard, select **Edit layout** to resize cards or reorder
them with the drag handle or arrow buttons. You can rename or duplicate a
card, or choose **Move or copy** to send it to another dashboard. After
removing a card, choose **Undo removal** to restore it. If you remove
several cards, each has its own restore button. Removals are available
after switching dashboards within the same session. Reloading or
replacing the workspace clears the list. Select **Done editing** when
you finish.

### Use the chart toolbar

When space is tight, open **Chart actions** beside the full screen button to find commands such as **Open in Chart Explorer**, **Add to dashboard** and **Save chart as PNG**. If the chart options move below the description, the action buttons reappear whenever they fit beside the title. The available commands depend on the chart. Press Escape to close a menu, then Escape again to leave full screen.

Choose a view by name. Where there is less room, the current view opens a list of all the views. The chart options and views stay together below the description when they need more room. **Min** on a chart is the **Threshold** setting in Explorer. For example, **Min: 50+** includes groups with at least 50 observations. Choose **None** to remove the minimum.

### Build charts in Chart Explorer

In **Chart Explorer**, find **Quick Presets** at the top of the sidebar above **Explore by**. To build a chart from scratch, choose **Captures**, **Develop** or **Exports** under **Explore by** and configure **View 1** under **Chart Settings**. Use **+** beside the tabs to copy the selected view, up to four views per card. With two or more tabs, use **View name** to replace a numbered placeholder. Each tab keeps its own settings. **Remove view** deletes the selected tab when there are at least two.

**Chart Settings** puts **Metric** next to **Chart Type**. Captures and Develop provide a metric picker. Export charts display their fixed measure, and scatter plots offer **X metric** and **Y metric** together. Choose the activity shown on a calendar from its chart controls.

In **Captures**, choose **Data Table** and **Customize columns**. Use **Add column** to choose more metrics, drag a column by its grip to move it, or activate the grip to choose a position. Use the trash button to remove a metric. The primary dimension is followed by up to five columns, including the breakdown when you use one. Set **Sort column** and **Sort Order** for the saved view. Click a table header or use its sort and filter buttons to inspect the rows. Saving the card keeps each view’s columns and configured sort order. CSV includes all result rows with the configured columns in display order.

Open **Parameter Averages by Year** from Overview in Chart Explorer to change its columns or save a copy. To build it yourself, group by **Year** and add the count, average aperture, average ISO, average focal length (35mm) and 35mm sources. Enable **Round exposure averages** to match Overview’s whole ISO and one decimal place for aperture. The source column shows counts in EXIF / Database / Override order and sorts and filters by their total.

Search **Quick Presets** by name, subject, chart style, metric or dimension. Search includes every view. For example, search “pick count treemap”, open **Top Keywords** and choose **Picks**. Selecting a preset loads all its views and can switch the active subject. A preset with a view for the current subject opens on that view. Choose **View chart** to jump to the result.

| Question | Quick Preset | What to look for |
| --- | --- | --- |
| Do the lenses I use most often have the highest pick rates? | Lens Use vs Pick Rate | Each dot represents a lens. Compare shooting days with pick rate. Adjust **Min** to include lenses with fewer than 50 photos. |
| When do I shoot, edit and export? | Shoot, Edit and Export | Compare weekday and hour across views. Captures use the camera clock. Develop actions and exports use UTC. |
| Which subjects account for my picks? | Top Keywords | Compare **Total** with **Picks**. A photo can contribute to several keywords. |
| Which shooting modes do I use on different cameras? | Modes by Camera Type | Compare exposure programs and metering modes. Unknown readings stay visible. |
| Has my framing changed as I switched cameras? | Focal Length over Time | Compare yearly averages in actual and 35mm-equivalent units. The dashed reference shows the photo median for each camera type. |
| Where is my storage going? | Recorded Storage | Compare known source-file sizes by extension, camera or capture year. Each source file counts once per group. |
| Am I getting more picks because I shoot more often? | Shooting Day Averages | Compare picks and volume per active day with the number of days you shot. A day with no picks still counts. |
| How much of each shoot have I flagged? | Flag Coverage | Compare the share picked or rejected with the share of flags that are picks. **Compare Shoots** plots one against the other. |
| When did I first and last use this kit? | Lens History or Camera History | **Use Dates** shows first and most recent use together, ordered by most recent use. **Active Days** shows shooting days and photos per shooting day. **Pick Rate** shows the share you picked. |
| How much footage did each camera record? | Video Duration | Compare total recorded minutes per year or camera. From Photos only, choose **Use videos for this card** to fix the card’s Media filter. The global filters stay in place. |
| How much does my ISO vary? | ISO Percentiles | The line tracks the median. The shaded band spans the 10th to 90th percentiles. Switch from hours to years or open the camera table. |
| How long did it take to export my photos? | Time to First Recorded Export | Compare median calendar days by capture year or shoot. The estimate compares the camera date with the earliest retained UTC export date. Missing history can affect the result. |

To build a history table yourself, start in **Captures** and choose **Data Table**. Pick Lens or Camera Model as the primary dimension, then add First Use and Most Recent Use. For the ISO band, choose **Line** and **None (Single Series)** for the breakdown. You can also select ISO P10 and ISO P90 as separate metrics. [See how Explorer calculates these measures](docs/analytics-semantics.md#shooting-days-flags-and-gear-history).

If you have unsaved edits, choose **Keep editing** and save the chart to a dashboard first, or choose **Load preset** to discard them. Your global filters stay in place. From a saved card, choose **Apply to card** or **Start new chart**. **Update card** commits changes to the original. Switching subjects under **Explore by** remembers the settings for each subject in that view.

Choose **Top Shooting Days** in **Quick Presets** to compare your busiest days with the days you flagged the most picks or rejects. **Total**, **Picks** and **Rejects** each rank ten dates using the camera clock and the current filters. Adjust **Categories → Top N** for each view. Select a bar to filter the catalog to that day.

To build your own, choose **Captures**, a vertical or horizontal bar chart, **Capture Date** as the primary dimension and **None (Single Series)** as the breakdown. For **Photo Count**, sort by **Most frequent first**. For **Pick Count** or **Reject Count**, choose **Metric Descending** to rank by that flag. **Oldest first** and **Newest first** select dates in chronological order.

**Captures** uses the camera clock for capture axes. It offers item counts,
photographic measurements, saved settings and lifetime edit time estimates.
**Develop** uses the UTC time of each recorded tool action. **Exports**
uses the UTC time of each recorded photo export. The global date filter
selects the associated photos by capture date in all three subjects.
Use **Edit dates** or **Export dates** to limit activity in just that view.
For example, select 2020 in the main filter bar and 2021 under **Edit dates**
to see which adjustments you made in 2021 to photos taken in 2020.

- **Exports by Year** counts repeat exports in the year each one happened.
- **Compare Develop Tools** plots a line for each tool by edit year.
  Open **Tools**, select the adjustments you want and choose **Apply**.
  For example, compare Texture and Clarity or compare Exposure with Local
  Exposure. **Selected** reviews your choices. **All tools** clears them.
  The selection belongs to this view and stays with a saved chart.
- **Develop Tools by Edit Year** shows the same activity as stacked bars.
  The default ranking groups less frequent tools into Other. Choosing
  specific tools displays each one even if it falls outside the top ten.
- On **Line** or **Area**, put edit or export years or year-months in
  date order to see each series' median date in UTC. Every recorded
  action or export counts, including repeat exports. Hover or tap a
  series, or focus the chart and press ↑ or ↓ to read its date.
- Search presets for “clarity” to find both **Saved Develop Tools** and the dated tool charts. Open **All Tools** in the saved tools preset to see how many photos have Clarity active at scan time. To count dated actions, choose **Compare Develop Tools**, then select Clarity under **Tools** if the catalog has recorded actions for it.
- To see when older photos were edited, choose **Develop**, **2D Heatmap**,
  **Edit Year (UTC)** on X and **Capture Year** on Y. Camera, lens and
  location also describe the [photo behind each action](docs/analytics-semantics.md#explorer-event-types).

Search **Quick Presets** for **Activity Calendar** or select **Calendar** under **Chart Settings**. Switch between **Captures**, **Edits**, and **Exports**. **Open at** defaults to **Auto**, which fits the matching dates for the active measure into the narrowest calendar period. Choose **Decades** to see the matching decades or choose **Decade**, **Year**, **Month**, or **Day** to open at the latest matching date. **Latest** jumps straight to the latest matching month.

Select a day to see individual hours or use the period links to browse months, years, and decades. Links and saved charts from Explorer open to the period you were browsing. When the calendar's filters change, it returns to **Auto** or the resolution you chose under **Open at**. **Download calendar totals as CSV** exports counts for the displayed period, with the granularity and clock in each row. UTC hour timestamps include a `Z` suffix. Use the camera button to save the displayed chart as PNG.

In Captures, use the **Filter to** funnel beside the period links to apply that period to the catalog and keep it open. Select the active funnel to clear the filter. If you replace an existing date filter, use **Undo capture date change** beside the funnel to restore it. The calendar refits when you clear or undo. Global date filters select items by capture date even when viewing edits and exports. Activity date ranges use UTC.

Calendar grids use the same color scale as a 2D heatmap. **Adaptive**
makes quieter days easier to distinguish when a few days dominate. Choose
**Linear** for equal steps in the counts. Hover over the scale to highlight
matching cells or focus a cell to see its count on the scale.

Under **Breakdowns**, each activity offers the same choices as a bar chart.
Search for “focal length range” to group photos by **Focal Length (Actual)**
or **Focal Length (35mm)**. Each activity keeps its own setting.
The defaults are Camera Model for Captures, Develop Tool for Develop and
Capture Year for Exports. Capture Year and Country refer to the original
photo, even when you are looking at edits or exports. On older snapshots
without hourly tool counts, Develop uses Country in place of Develop Tool.

Hover over a cell or focus it with the keyboard to see the split. The day
view stacks the same groups in each hourly bar. Use the legend below the
chart to hide or show a group, or choose **None (Single Series)** to see
totals alone. A photo with two keywords counts once under each keyword
and once in the calendar total.

Captures use the camera clock and omit dates flagged as possible video
clock resets, even when included in Media. Develop Actions and Exports
use UTC. Develop Actions counts recognized tool changes outside likely
batches. Exports counts every recorded photo export, including repeats.
Use **Captures** with **Last Export Date (UTC)** or **Last Export Month (UTC)** in Explorer
to count a photo once on its most recent export. Reimport the Lightroom
catalog to add hourly tool counts to an existing snapshot.

Other presets include **Recorded Export Rate by Flag**, **Develop Intensity by Flag**, **Exposure Compensation in Third Stops**, **Orientation Mix by Capture Year** and **Median File Size by Extension**. In **Overview**, choose **Edit Time** on the **Data completeness** card to compare estimates at three maximum gaps between actions.

The compass on a dashboard opens the whole panel in Explorer with the current view selected. On Overview, use **Days** to count distinct capture dates by month or **Calendar** to inspect individual dates. On Gear, compare how a lens was used across cameras, actual focal ranges and years.

Choose **World Photo Coverage** for two map views. **Countries** includes
named countries even when photos have no coordinates. **Clusters** counts
geotagged items in the visible area. Zooming changes the grouping.
Use **Filter view** to apply the area to the catalog. Pan and choose
**Update area** to change it, or **Return to selected area** to revisit it.
The zoom reset leaves the filter in place. Saving a card remembers the
selected view. Each map has its own zoom and position while the board
is open. Country data is available as a table and CSV in Explorer.
On touch devices, swipe through the embedded map to scroll the page. Use
two fingers to move a MapLibre map, or open the map in full screen to pan
with one finger. The map controls also provide zoom and reset.

Explorer and saved cards plot up to 40 doughnut slices. Heatmaps plot up to
120 columns and 48 rows, with up to 3,000 row and column intersections. When
a plot exceeds those limits, choose a smaller category list or narrower
filters. Explorer's table and CSV keep the full query result. Chart PNGs can
include legend entries from every page, with hidden series still hidden in
the plot. For a PNG that exceeds the image size limit, reduce the category or
series count in Explorer.

Choose **Scatter Plot** to compare two metrics for each group. Try
**Crop Aggressiveness by Lens** in Develop or Quick Presets. Lenses at
the lower right are cropped frequently and retain less of the frame.
The comparison starts with the 15 lenses with the most crops, each with
at least 10 matching items. Change the grouping, metrics, minimum size
or ranking in Explorer. A number inside a marker means several groups
share its coordinates. The table includes groups with missing readings.

For stacked bars with a breakdown, choose **Photo Count** and use
**Count / 100%** in the preview. For example, a bar for each year can
show the number of photos from each camera or each camera's share of
that year's photos. In **100%** mode the tooltip shows percentages.
Open the data table or download the CSV for the counts and totals behind
them. The underline shows the selected scale or culling rate. The raised
buttons switch between named views.

Open **Shots per Year by Camera Model** from Overview to compare the two
limits. **Categories** starts at **All** years. Choose **Top N** and
**Newest first** for the latest years. **Series** sets the number
of cameras to show separately within that selection.

Under **Primary Dimension**, **Sort Order** determines which categories
make the **Top N** cut. With Camera Model and **Top 10**, **Alphabetic A–Z**
takes the first ten names. **Most frequent first** takes the ten cameras
with the most matching photos, even when each bar adds up to 100%.

Use **Series Order** under **Breakdown** to rearrange the chart and its
legend. Dates and ranges start in ascending order. Names start with the
most frequent. For example, with cameras on the primary axis and focal
length as the breakdown, **Top 8** keeps the eight most common ranges.
**Ascending** draws those ranges from wide to long, followed by **Other**
if any ranges remain. You can also choose **Descending** or **Most
frequent first**. Each view remembers its own choice.

Under the preview, **Save to Dashboard** saves all the named views
together. They share the card title, size and global filters. Switch views
directly on the saved card. To edit its settings, use **Open in Chart Explorer**
on the card. Choose **Update card** to change the original, or **Save as new**
to keep a separate card at the chosen destination.

**More actions → Copy view link** includes every view's settings and omits
filters, map areas and custom view names by default. Tick the checkbox
in the preview to include those details.
The address bar always contains the full selection. Its fragment stays out
of hosting requests, but anyone with the link or access to browser history
can read labels and precise coordinates. In Travel, Explorer and custom
dashboards, Clusters can request street tiles for the visible area from OpenFreeMap.

### Find values to review

A dot on the **Cleanup** wrench means at least one category has values to
review. Each category badge counts rows across the open snapshot. Choose
**Needs review** in a category to see those rows and why they were flagged.
Counts in both selectors cover the full queue even when search narrows
the table.
One lens report can need both identification and a brand, so the categories
can overlap. Skipping a lens leaves it pending.

Click a data column heading to sort ascending, descending, then back to
the original order. Open the funnel beside a heading to filter that column.
Filters combine with each other and with search. Try `>=100` in **Items**
or `<1.5` in **Crop factor**. Press Escape in a filter to remove it.
Sorting or filtering a rule list leaves the saved processing order intact.

To edit a saved rule, select the pencil beside Delete. Change the match
or result in the form above the table, then choose **Save edit**. The rule
keeps its position and enabled state. **Cancel** or Escape returns to the
add form, including any values you had already typed there.

### Review names, brands and crop factors

Open **Cleanup Rules → Camera Models** and choose **Rename** next to a
recorded camera. Preview the resulting name, brand, crop factor and any
merge with another camera. Counts include the whole open snapshot, even
when search hides some rows. **Save global rename** applies to all catalogs
in this browser workspace, including when working on the sample.

In **Camera list**, select the source below a name to see how the recorded
text became the chart label. Select any step to open it in **Camera rules**.
Red **Changed** steps altered the name. Purple **Overridden** shows an
alternative database name displaced by a rule. Steps that made no change
stay clear. **Rename** creates or updates an exact alias after initial
replacements. **Global rename** marks every recorded spelling using a
custom mapping, including after a reload.

Four other categories have the same list, rule steps and full-screen editor.

- **Countries** shows each recorded spelling and its displayed name. **Maps to** identifies the region shaded for an alternate name such as Cape Verde. Select the name source to see the match, or open **Country rules → Map regions** to search all recognized names. Automatic matches keep the displayed spelling and stay out of **Needs review**. You can still rename a country across the workspace. Confirm any merge before saving. GPS coordinates stay unchanged.
- **Camera Brands** maps every camera sharing the displayed name.
- **Crop Factors** starts with the recorded camera. Choose the displayed
  name to target a shared label. Check the preview if another override
  already matches one of those cameras.
- **Lens Brands** shows the camera and any decision scope for each lens
  group. Use **Brand rules → 4. Final formatting** to change the displayed
  spelling after identification, for example `^Sigma$` to `SIGMA`. Lensfun
  suggestions still use the original maker. Unknown makers, assigned
  brands and deliberate unresolved decisions stay unchanged. Edit
  lens decisions in **Lenses**.

After a save, use **View changed** to clear search and isolate affected
rows. **Last edit** shows the old and new values. **Undo** and **Redo**
are available in the edited category, in both views, even after a trip to
a chart. One edit is kept across the workspace. Another successful edit
replaces it, including a lens decision. Reloading, changing catalogs,
importing a workspace or resetting rules clears this history.

**Reset all cleanup rules** lists the categories it would restore to their
defaults across every catalog in this workspace. The reset keeps saved
lens decisions and custom lens specifications. It cannot be undone.
See [cleanup safety](docs/cleanup-safety.md).

### Review ambiguous lenses

Open **Cleanup Rules → Lenses**. **Needs review** starts with the largest
groups needing identification or specifications. If there are none, the
panel opens **All groups**.

- Choose **Review** to identify a lens in this catalog. Compare evidence
  from the same body, inspect possible matches or search **All lenses**.
  Other mounts stay available for adapted lenses. Type your own model or
  assign just a brand if the reference is incomplete.
- Filter by **Missing specifications** to find incomplete ratings. Identify
  the maker and model first if the report only gives a description like
  “50mm”. Then choose **Specs**. Enter the type, focal length or zoom range
  in mm, and the widest aperture available at each end of the lens. Leave
  anything you don't know on **Automatic**. Remaining gaps stay pending.
- Specifications apply to this model on every camera in every catalog in
  this workspace. Check the current snapshot's affected count before saving.
  **All groups → Custom specifications** finds your edits. Use **Clear
  overrides** to restore automatic values. These changes leave your
  recorded focal lengths and apertures intact.
- **Edit scope** limits the decision by body and inclusive dates. Check
  the item count before saving. **Already correct** keeps the reported
  model immediately across the full report on that camera.
  **Apply match** previews a unique same-body model with its affected items.
  Choose **Save decision** to apply it.
- **Skip for now** defers a group for this session. **Review skipped** opens
  the deferred queue. **Leave unresolved** saves the reported label with
  unknown brand.
  Use **Decisions** to edit, disable or delete a saved choice.
- To change a spelling across catalogs, use **All groups → Rename**.
  Select the name source to see how a lens decision can override
  a rule. **Lens rules** opens the global processing steps.

### Reopening a catalog

Import the updated `.lrcat` as usual. LRStat recognizes a catalog by a local hash of its Lightroom identifier. New photos pick up existing lens choices when their recorded camera, lens, body and dates match the saved scope. Renaming the file is fine. Copies that retain the same Lightroom identifier share decisions. Other cleanup rules and lens specifications already apply across the workspace.

For an older workspace, open it and import your original `.lrcat` once. LRStat can link an earlier profile by an exact snapshot match or, on first identification, the same catalog filename and matching reports from at least two distinct camera serials. You can still use **Reuse decisions** for profiles with less evidence.

Workspace saves and exports automatically combine recognized versions into one profile per catalog. LRStat keeps compatible choices and drops ambiguous assignments. Cleanup shows the last edit time for rules, decisions and specifications changed here. Older entries can be undated.

Keep your workspace JSON alongside your snapshots. A downloaded `.lrstat` carries the catalog identifier when available, while your decisions stay in the workspace. With no catalog identifier, an exact snapshot can still reconnect to its own profile. Use **Reuse decisions** to review choices from a different or unrecognized catalog. See [lens identification](docs/analytics-semantics.md#lens-identification) for the evidence behind each match.

---

## Development Scripts

See [Analytics definitions and verification](docs/analytics-semantics.md) for
the populations behind the dashboard counts, sample expectations and how to
compare query timings.

The [CI guide](docs/ci.md) covers the checks on each PR, reproducing the
performance report and enabling the repository rules after the first run.

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local Vite development server |
| `npm run build` | Run TypeScript type-checking (`tsc --noEmit`) and build `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run test` | Run the unit tests and offline DuckDB-WASM integration tests |
| `npm run test:ci` | Exercise the CI tools with fixtures and a simulated GitHub API |
| `npm run test:browser` | Run all browser suites in installed Google Chrome |
| `node --test scripts/test-dates.mjs` | Check date drafts, saved links and touch selection |
| `node --test scripts/test-drive.mjs` | Exercise Drive across tabs with simulated Google responses |
| `npm run test:visual` | Run the [chart visual checks](docs/ci.md#chart-visual-checks) from the catalog suite in Chrome |
| `npm run check:privacy` | Scan tracked paths and indexed text. Append `-- --staged` to check only staged changes. |
| `npm run check:assets` | Verify the local Parquet modules and compare welcome charts with the sample without rewriting them |
| `npm run github:settings` | Audit repository settings using an administrator's GitHub CLI login. Read-only by default. |
| `npm run --silent report:performance -- measure` | Measure the bundled sample against an existing production build and print JSON |
| `npm run check:exports` | Find unused named declarations with TypeScript across source, tests and scripts. See [maintenance checks](docs/maintenance.md). |
| `npm run generate:sample -- --showcase-only` | Rebuild the welcome charts from the existing bundled snapshot. Check the captions against the [sample tests](src/lib/__tests__/sampleAnalytics.test.ts). |
| `npm run generate:sample` | Regenerate the bundled snapshot and welcome chart data locally. This rewrites both tracked sample assets. |
| `npm run test:navigation` | Check bookmarks, Back and Forward, sharing and filter restoration in Chrome |
| `npm run test:viewport` | Check Travel resize, mode switches and filters in installed Chrome using local fixtures and both map renderers |
| `npm run test:offline` | Check [welcome previews](docs/performance.md#welcome-page), deferred downloads and both [local Parquet modules](docs/offline-parquet.md) in Chrome against a production build |
| `npm run test:ingestion` | Follow a [read-only SQLite fixture](docs/ingestion-test.md) through worker import, cache, export, transfer and CSV in Chrome |
| `npm run test:storage` | Test failed writes, fallback, clear and reopening with native Chrome storage |
| `npm run test:catalog` | Check catalog replacement, downloads, [cleanup rollback](docs/cleanup-safety.md) and refreshed charts and exports in Chrome |
| `npm run bench:analytics` | Time local queries on the sample or pass `-- path/to/catalog.lrstat` |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run update:camera-db` | Fetch latest upstream camera sensor databases and rebuild `public/camera-sensors.json` (and `dist/` if present) |
| `npm run update:lens-db` | Refresh `public/lensfun.json` from Lensfun. Pass `-- /path/to/lensfun.tar.gz` to use a local Git archive. |
| `npm run update:iphone-db` | Fetch latest Apple iPhone EXIF identifier mappings and rebuild `src/lib/iphoneModelAliases.ts` |

---

## Repository Structure

```text
.
├── AGENTS.md                 # Developer & agent architecture/commit guidelines
├── index.html                # App entry & pre-paint theme initialization
├── vite.config.ts
├── firebase.json             # Firebase Hosting config (lrstat.com)
├── .firebaserc               # Firebase project alias
├── public/
│   └── camera-sensors.json   # Pruned offline v2 camera metadata & crop-factor lookup database
├── scripts/
│   ├── update-camera-db.mjs     # Standalone script to refresh camera-sensors.json from upstream sources
│   └── update-iphone-aliases.mjs # Standalone script to refresh src/lib/iphoneModelAliases.ts
└── src/
    ├── App.tsx               # App shell, navigation and dialogs
    ├── types/                # Filters, workspace, chart configs, snapshot metadata
    ├── workers/              # FileSliceVfs, SQLite projection, normalized photo schema, Arrow encoder
    ├── lib/                  # Catalog session, DuckDB, metric definitions, cleanup, geography and charts
    ├── components/           # Header, GlobalFilterBar, dialogs, Chart Explorer, custom dashboards, Cleanup Manager
    │   └── dashboards/       # Overview, Gear, Travel, Culling, Develop & AI views
    └── styles/               # Semantic design tokens (light/dark/system) and layout CSS
```

---

## Hosting (Firebase Hosting)

LRStat is configured for public, no-login static hosting on **Firebase Hosting** at `https://lrstat.com` via `firebase.json` and `.firebaserc`.

```bash
npm run deploy:hosting
```

Vite stamps the footer at build time, so make the release tag available
**before** building or deploying. No release hook or browser lookup is needed.
For example, a clean checkout at `v0.11` shows `v0.11`. Three first-parent
commits later it shows `v0.11+3`. Local changes add `-dev`. The version links
to the build commit on GitHub. That link only works once the commit is public.

Without a reachable release tag (including in a shallow checkout), the
footer shows `dev`. Without Git metadata it also omits the commit link.
Restart the dev server after changing commits or tags to refresh the label.

Everything runs 100% client-side in the user's browser; catalogs and snapshots are cached locally in OPFS/IndexedDB and can be exported/re-imported as `.lrstat` files.

---

## Tech Stack

- **UI & Charts:** React 19, TypeScript, Vite 8 (Rolldown), Apache ECharts, Lucide Icons
- **Client-Side Data Engine:** `@journeyapps/wa-sqlite` (custom read-only `FileSliceVfs`), Apache Arrow IPC, `@duckdb/duckdb-wasm`
- **Interactive Maps** use [MapLibre GL JS](https://maplibre.org/) with bundled country polygons. Countries and Clusters share a viewport across the date line. Clusters adds street detail when [OpenFreeMap](https://openfreemap.org/) is reachable. The browser requests tiles for the visible area directly from OpenFreeMap, which can reveal the area being viewed. Country charts need no external tiles. ECharts provides a Canvas fallback if WebGL is unavailable.
- **Offline geography** uses Natural Earth data from `world-atlas` and `topojson-client`. Catalogue maps draw at 1:10 million. The ingestion worker builds its own index at that scale for country lookup and a 12 NM coastal fallback. The welcome country and cluster maps share a smaller 1:110 million atlas.
- **Testing:** Vitest

---

## Data Sources & Attribution

LRStat bundles compact, offline reference datasets derived from the following open-source projects:

- **[Lensfun](https://github.com/lensfun/lensfun)** supplies camera crop factors and the [lens reference index](public/lensfun.json). Both credit the Lensfun contributors and use [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The lens index records the source revision. LRStat selects interchangeable lenses, normalizes makers and mounts, combines duplicate names and omits calibrations.
- **[Canon Camera Museum](https://global.canon/en/c-museum/lens.html)** supplies the [verified marketed months](scripts/canon-marketed.json) for exact Canon model and mount matches. Each entry records the product identifier. Dates provide context for review and do not restrict choices.
- **[LeaveStyleCode CameraDatabase](https://github.com/leavestylecode/CameraDatabase)** (`MIT`) — Secondary digital camera crop-factor and specification dataset.
- **[AliceVision SensorDB](https://github.com/alicevision/sensordb)** (`MPL-2.0`) — Tertiary EXIF sensor-width database covering drones, compacts, and legacy bodies.
- **[apple-device-identifiers](https://github.com/kyle-seongwoo-jun/apple-device-identifiers)** (`MIT`) — Hardware identifier to marketing name mappings for baked iPhone EXIF aliases (`src/lib/iphoneModelAliases.ts`).
- **[Natural Earth](https://www.naturalearthdata.com/)** via **[world-atlas](https://github.com/topojson/world-atlas)** (`ISC` / Public Domain) — Offline GPS country reverse-geocoding and world map boundaries.

Run `npm run update:camera-db` to fetch the latest upstream camera datasets and regenerate the compact pruned lookup file (`public/camera-sensors.json`, plus `dist/camera-sensors.json` when present) used at runtime, or `npm run update:iphone-db` to refresh the baked iPhone EXIF aliases.

---

## License

This project is licensed under the MIT License — see the [LICENSE](./LICENSE) file for details.

The GitHub link in the footer uses [mark-github-16 from Octicons](https://github.com/primer/octicons/blob/main/icons/mark-github-16.svg), © GitHub Inc. ([MIT license](public/assets/octicons/LICENSE.txt)).
