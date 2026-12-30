import { describe, it, expect } from 'vitest';
import { parseIsoDate } from '../dateFilters';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import {
  buildAreaExactMedianQuery,
  buildCameraInputsSql,
  buildCameraNamesSql,
  buildCleanupViewSql,
  buildLensContextSql,
  buildExplorerHeatmapQuery,
  buildExplorerQuery,
  buildFacetCondition,
  buildHeatmapQuery,
  buildWhereClause,
  createDefaultFilters,
} from '../sqlQueryBuilder';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';

describe('sqlQueryBuilder', () => {
  it('rejects edit-year heatmaps before trying to group capture rows', () => {
    const filters = createDefaultFilters();
    const metric = 'total_edit_seconds';
    expect(() => buildHeatmapQuery('edit_year', 'month', metric, filters)).toThrow(/group by Edit Year/);
    expect(() => buildExplorerHeatmapQuery({
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'heatmap', yDim: 'edit_year', metric,
    }, filters)).toThrow(/group by Edit Year/);
  });
  it('generates materialized cleanup table SQL with distinct-value CTEs and aliases', () => {
    const sql = buildCleanupViewSql(createDefaultCleanupRules());
    expect(sql).toContain('CREATE OR REPLACE TABLE photos_clean AS');
    const cameras = buildCameraNamesSql(createDefaultCleanupRules(), [{ raw: 'A', mid: 'A' }]);
    expect(buildCameraInputsSql(createDefaultCleanupRules())).toContain('distinct_cam AS');
    expect(sql).toContain('LEFT JOIN camera_metadata');
    const lensSql = buildLensContextSql(createDefaultCleanupRules());
    expect(lensSql).toContain('alias_lens');
    expect(sql).toContain('alias_country');
    expect(cameras).toContain('AS "brandIndex"');
    expect(lensSql).toContain('alias_lens_brand');
    expect(sql).toContain('cm_db.camera_brand');
    expect(sql).toContain('lm.lens_brand');
    expect(cameras).toContain('regexp_matches');
    expect(lensSql).toContain('lens_mid AS');
    expect(cameras).toContain("regexp_replace(mid_camera, '^Sony Alpha\\s+', 'Sony α', 'g')");

    const customRules = createDefaultCleanupRules();
    customRules.lens.postRegexes = [
      { id: 'lens-post-1', pattern: '\\s+USM$', replacement: '', enabled: true },
    ];
    const lensPostSql = buildLensContextSql(customRules);
    expect(lensPostSql).toContain("regexp_replace(mid_lens, '\\s+USM$', '', 'g')");
  });

  it('reads validated dates without rebuilding strings for each observation', () => {
    const sql = buildExplorerQuery({
      chartType: 'bar', xDim: 'year_month', yDim: 'month', breakdownDim: 'camera',
      metric: 'distinct_days', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
    }, createDefaultFilters());
    expect(sql).toContain('COUNT(DISTINCT capture_date)');
    expect(sql).not.toContain('printf(');
  });

  it('builds safe WHERE clauses from global filters', () => {
    const f = createDefaultFilters();
    f.yearFrom = 2020;
    f.yearTo = 2026;
    f.cameras = ["Sony 'Test' Camera"];
    f.minRating = 3;
    f.pick = 'picked';
    f.gps = 'with_gps';
    f.includeOfflineGps = false;
    f.keywords = ['Landscape', "Photographer's Pick"];
    f.shootNames = ['First', "O'Connor"];

    const where = buildWhereClause(f);
    expect(where).toContain('date_valid = TRUE');
    expect(where).toContain('is_virtual_copy = FALSE');
    expect(where).toContain('is_video = FALSE');
    expect(where).toContain('year >= 2020');
    expect(where).toContain('year <= 2026');
    expect(where).toContain("'Sony ''Test'' Camera'");
    expect(where).toContain('rating >= 3');
    expect(where).toContain('pick = 1');
    expect(where).toContain('has_gps = TRUE');
    expect(where).toContain("(location_source IN ('offline_gps', 'gps_polygon', 'gps_coastal')) IS NOT TRUE");
    expect(where).toContain("list_has_any(keywords, ['Landscape', 'Photographer''s Pick'])");
    expect(where).toContain("shoot_name IN ('First', 'O''Connor')");

    const withoutGps = createDefaultFilters();
    withoutGps.gps = 'without_gps';
    expect(buildWhereClause(withoutGps)).toContain('has_gps = FALSE');

    const grouped = createDefaultFilters();
    grouped.ratings = [4, 5];
    grouped.picks = ['picked', 'unflagged'];
    grouped.editStatus = 'unedited';
    const groupedWhere = buildWhereClause(grouped);
    expect(groupedWhere).toContain('rating IN (4, 5)');
    expect(groupedWhere).toContain('pick IN (1, 0)');
    expect(groupedWhere).toContain('is_edited = FALSE');

    const features = createDefaultFilters();
    features.editFeatures = ['ai_masks', 'cropped'];
    expect(buildWhereClause(features)).toContain('(has_ai_masks = TRUE OR is_cropped = TRUE)');

    const emptyCustom = createDefaultFilters();
    emptyCustom.camerasMatchNone = true;
    expect(buildWhereClause(emptyCustom)).toContain('1 = 0');

    const viewport = createDefaultFilters();
    viewport.locationBounds = { minLat: -95, maxLat: 42.5, minLon: -10.25, maxLon: 190 };
    const viewportWhere = buildWhereClause(viewport);
    expect(viewportWhere).toContain(
      'lat IS NOT NULL AND lon IS NOT NULL AND lat BETWEEN -90 AND 42.5 AND (lon BETWEEN -10.25 AND 180 OR lon = -180)'
    );

    const invalidViewport = createDefaultFilters();
    invalidViewport.locationBounds = { minLat: 50, maxLat: 20, minLon: 0, maxLon: 10 };
    expect(buildWhereClause(invalidViewport)).not.toContain('lat BETWEEN');
  });

  it('validates ISO dates and gives dateFrom/dateTo precedence over year bounds', () => {
    expect(parseIsoDate('2024-02-29')?.toISOString()).toBe('2024-02-29T00:00:00.000Z');
    expect(parseIsoDate('0004-02-29')?.toISOString()).toBe('0004-02-29T00:00:00.000Z');
    expect(parseIsoDate('0099-12-31')?.toISOString()).toBe('0099-12-31T00:00:00.000Z');
    for (const invalid of ['2023-02-29', '2024-02-30', '0000-01-01', '2024-13-01', '2024-1-1', '12023-01-01']) {
      expect(parseIsoDate(invalid)).toBeNull();
    }

    const dated = createDefaultFilters();
    dated.yearFrom = 2020;
    dated.yearTo = 2025;
    dated.dateFrom = '2023-03-01';
    dated.dateTo = '2023-06-30';
    const datedWhere = buildWhereClause(dated);
    expect(datedWhere).toContain("capture_date >= DATE '2023-03-01'");
    expect(datedWhere).toContain("capture_date <= DATE '2023-06-30'");
    expect(datedWhere).not.toContain('year >= 2020');
    expect(datedWhere).not.toContain('year <= 2025');

    const invalidDate = createDefaultFilters();
    invalidDate.yearFrom = 2021;
    invalidDate.dateFrom = '2024-02-30';
    invalidDate.dateTo = "2023-06-30' OR 1=1";
    const invalidWhere = buildWhereClause(invalidDate);
    expect(invalidWhere).not.toContain('capture_date >=');
    expect(invalidWhere).not.toContain('capture_date <=');
    expect(invalidWhere).toContain('year >= 2021');

    const disjoint = createDefaultFilters();
    disjoint.yearFrom = 2020;
    disjoint.dateFrom = '2023-01-01';
    disjoint.years = [2024, 2020, 2024];
    const disjointWhere = buildWhereClause(disjoint);
    expect(disjointWhere).toContain('year IN (2024, 2020)');
    expect(disjointWhere).not.toContain('year >= 2020');
    expect(disjointWhere).not.toContain('capture_date >=');
  });

  it('unions models and brands within each picker before excluding individual models', () => {
    const sql = buildWhereClause({
      ...createDefaultFilters(),
      cameras: ['Body'], cameraBrands: ['A'], excludedCameras: ["A's old body"],
      lenses: ['50mm'], lensBrands: ['B'], excludedLenses: ["B's zoom"],
    });
    expect(sql).toContain(
      "(camera IN ('Body') OR camera_brand IN ('A')) AND camera NOT IN ('A''s old body')" +
      " AND (lens IN ('50mm') OR lens_brand IN ('B')) AND lens NOT IN ('B''s zoom')"
    );
  });

  it('builds parenthesized facet conditions omitting the target facet', () => {
    const f = createDefaultFilters();
    f.cameras = ['Sony A7 IV'];
    f.lenses = ['Sony 35mm F1.4 GM'];
    f.editFeatures = ['ai_masks', 'cropped'];

    const camFacet = buildFacetCondition(f, {
      cameras: [],
      cameraBrands: [],
      camerasMatchNone: false,
    });
    expect(camFacet.startsWith('(') && camFacet.endsWith(')')).toBe(true);
    expect(camFacet).not.toContain('camera IN');
    expect(camFacet).toContain("lens IN ('Sony 35mm F1.4 GM')");
    expect(camFacet).toContain('(has_ai_masks = TRUE OR is_cropped = TRUE)');

    const bare = createDefaultFilters();
    bare.excludeInvalidDates = false;
    bare.excludeVirtualCopies = false;
    bare.media = 'all';
    expect(buildFacetCondition(bare, {})).toBe('TRUE');
  });

  it('builds UNNEST queries for keyword and collection dimensions', () => {
    const filters = createDefaultFilters();
    const sql = buildExplorerQuery(
      {
        chartType: 'hbar',
        xDim: 'keyword',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 15,
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(sql).toContain('UNNEST(keywords) AS kw_unnest');
    expect(sql).not.toContain('CROSS JOIN UNNEST');
    expect(sql).toContain('LIMIT 15');
  });

  it('builds Top-N with a separate remainder for stacked breakdown charts', () => {
    const filters = createDefaultFilters();
    const stacked = buildExplorerQuery(
      {
        chartType: 'stacked_bar_100',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'camera',
        metric: 'pct',
        topN: 8,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(stacked).toContain('top_series AS');
    expect(stacked).toContain('THEN b_raw END AS series_val');
    expect(stacked).toContain('remainder_label AS (');
    expect(stacked).toContain('LIMIT 8');

    const heatmap = buildHeatmapQuery('focal_length_bucket', 'aperture_bucket', 'count', filters);
    expect(heatmap).toContain('GROUP BY 1, 2');
  });

  it('places NULLS LAST after ASC/DESC for year ordering in explorer and heatmaps', () => {
    const filters = createDefaultFilters();
    const singleAsc = buildExplorerQuery(
      {
        chartType: 'line',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'cumulative',
        topN: 10,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(singleAsc).toContain('TRY_CAST(x_val AS INTEGER) ASC NULLS LAST');
    expect(singleAsc).not.toMatch(/NULLS LAST\s+(ASC|DESC)/i);

    const breakdownDesc = buildExplorerQuery(
      {
        chartType: 'stacked_bar',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'camera',
        metric: 'count',
        topN: 10,
        sortOrder: 'dim_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(breakdownDesc).toContain('TRY_CAST(b.x_val AS INTEGER) DESC NULLS LAST');
    expect(breakdownDesc).not.toMatch(/NULLS LAST\s+(ASC|DESC)/i);

    const yearMonthHeatmap = buildHeatmapQuery('year', 'month', 'count', filters);
    expect(yearMonthHeatmap).toContain('TRY_CAST(x_val AS INTEGER) ASC NULLS LAST');
    expect(yearMonthHeatmap).not.toMatch(/NULLS LAST\s+(ASC|DESC)/i);
  });

  it('supports new develop, merge, retouch, enhance, and white-balance dimensions', () => {
    const filters = createDefaultFilters();
    const gpsQuery = buildExplorerQuery(
      {
        chartType: 'pie',
        xDim: 'gps_status',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 5,
        sortOrder: 'dim_asc',
        hideUnknown: false,
      },
      filters
    );
    expect(gpsQuery).toContain("CASE WHEN has_gps THEN 'With GPS' ELSE 'Without GPS' END");

    const locSrcQuery = buildExplorerQuery(
      {
        chartType: 'pie',
        xDim: 'location_source',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 5,
        sortOrder: 'dim_asc',
        hideUnknown: false,
      },
      filters
    );
    expect(locSrcQuery).toContain("WHEN 'gps_coastal' THEN 'GPS coastal estimate'");

    const retouchQuery = buildExplorerQuery(
      {
        chartType: 'hbar',
        xDim: 'retouch_type',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 10,
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(retouchQuery).toContain("END != 'None'");

    const pvQuery = buildExplorerQuery(
      {
        chartType: 'stacked_bar',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'process_version',
        metric: 'count',
        topN: 10,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(pvQuery).toContain('process_version');

    const brandFilters = createDefaultFilters();
    brandFilters.cameraBrands = ['Sony'];
    brandFilters.lensBrands = ['Tamron'];
    const brandWhere = buildWhereClause(brandFilters);
    expect(brandWhere).toContain("camera_brand IN ('Sony')");
    expect(brandWhere).toContain("lens_brand IN ('Tamron')");

    const brandExplorer = buildExplorerQuery(
      {
        chartType: 'stacked_bar_100',
        xDim: 'camera_brand',
        yDim: 'month',
        breakdownDim: 'lens_brand',
        metric: 'count',
        topN: 10,
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(brandExplorer).toContain('camera_brand AS x_val');
    expect(brandExplorer).toContain('lens_brand AS b_raw');
    expect(brandExplorer).toContain("camera_brand != 'Unknown'");
    expect(brandExplorer).toContain("lens_brand != 'Unknown'");
  });

  it('supports up to 50 topN series and percentile-based top series selection', () => {
    const filters = createDefaultFilters();
    const top50 = buildExplorerQuery(
      {
        chartType: 'stacked_hbar',
        xDim: 'camera',
        yDim: 'month',
        breakdownDim: 'lens',
        metric: 'count',
        topN: 50,
        topMode: 'count',
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(top50).toContain('LIMIT 50');

    const pctBreakdown = buildExplorerQuery(
      {
        chartType: 'stacked_hbar',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'lens',
        metric: 'count',
        topN: 10,
        topMode: 'percentile',
        topPercentile: 90,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(pctBreakdown).toContain('prev_cum < total_cnt * 0.9000');
    expect(pctBreakdown).toContain('LIMIT 50');

    const pctSingle = buildExplorerQuery(
      {
        chartType: 'hbar',
        xDim: 'lens',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 10,
        topMode: 'percentile',
        topPercentile: 85,
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(pctSingle).toContain('prev_cum < total_cnt * 0.8500');
    expect(pctSingle).toContain('LIMIT 50');
  });

  it('supports separate primary category (xTopN/xTopMode) and breakdown series limits', () => {
    const filters = createDefaultFilters();
    const dualCount = buildExplorerQuery(
      {
        chartType: 'stacked_hbar',
        xDim: 'camera',
        yDim: 'lens',
        breakdownDim: 'lens',
        metric: 'count',
        xTopN: 15,
        topN: 50,
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(dualCount).toContain('raw_base AS (');
    expect(dualCount).toContain('top_x AS (');
    expect(dualCount).toContain('LIMIT 15');
    expect(dualCount).toContain('SEMI JOIN top_x tx ON rb.x_val IS NOT DISTINCT FROM tx.x_val');
    expect(dualCount).toContain('LIMIT 50');
    expect(dualCount.match(/x_totals AS \(/g)).toHaveLength(1);

    const dualPercentile = buildExplorerQuery(
      {
        chartType: 'stacked_hbar',
        xDim: 'camera',
        yDim: 'lens',
        breakdownDim: 'lens',
        metric: 'count',
        xTopMode: 'percentile',
        xTopPercentile: 80,
        topN: 25,
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      filters
    );
    expect(dualPercentile).toContain('x_ranked AS (');
    expect(dualPercentile).toContain('prev_cum < total_cnt * 0.8000');
    expect(dualPercentile).toContain('LIMIT 50');
    expect(dualPercentile).toContain('LIMIT 25');

    const fixedX = buildExplorerQuery(
      {
        chartType: 'stacked_bar',
        xDim: 'year_month',
        yDim: 'month',
        breakdownDim: 'camera',
        metric: 'count',
        xTopN: 3,
        topN: 10,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(fixedX).not.toContain('top_x AS (');
    expect(fixedX).toContain('LIMIT 10');
  });

  it('derives focal_length_35mm and focal_length_35mm_bucket and supports filtering/querying them', () => {
    const rules = createDefaultCleanupRules();
    const viewSql = buildCleanupViewSql(rules);
    expect(viewSql).toContain('LEFT JOIN camera_metadata cm_db');
    expect(viewSql).toContain('cm_db.crop_factor AS sensor_crop_factor');
    expect(viewSql).toContain("COALESCE(cm_db.camera_mount, 'Unknown') AS camera_mount");
    expect(viewSql).toContain("COALESCE(cm_db.camera_type, 'Unknown') AS camera_type");
    expect(viewSql).toContain('AS aperture_35mm');
    expect(viewSql).toContain('AS aperture_35mm_bucket');
    expect(viewSql).toContain('AS sensor_format');
    expect(viewSql).toContain('ROUND(p.focal_length * cm_db.crop_factor, 1)');
    expect(viewSql).toContain('ROUND(p.aperture * cm_db.crop_factor, 2)');
    expect(viewSql).toContain('AS focal_length_35mm');
    expect(viewSql).toContain('AS focal_length_35mm_bucket');
    expect(viewSql).not.toContain('p.focal_length_35mm_raw');

    const nativeViewSql = buildCleanupViewSql(rules, { hasNativeFocal35: true });
    expect(nativeViewSql).toContain('p.focal_length_35mm_raw');
    expect(nativeViewSql).toContain('COALESCE(');

    const filters = createDefaultFilters();
    filters.focalLength35mmBuckets = ['25–34 mm', '35–49 mm'];
    filters.focalLengthBucket = '15–24 mm';
    filters.sensorFormats = ['Full Frame', 'APS-C'];
    filters.cameraTypes = ['Mirrorless'];
    filters.cameraMounts = ['Sony E'];
    const where = buildWhereClause(filters);
    expect(where).toContain("focal_length_35mm_bucket IN ('25–34 mm', '35–49 mm')");
    expect(where).toContain("focal_length_bucket = '15–24 mm'");
    expect(where).toContain("sensor_format IN ('Full Frame', 'APS-C')");
    expect(where).toContain("camera_type IN ('Mirrorless')");
    expect(where).toContain("camera_mount IN ('Sony E')");

    const emptySpecs = createDefaultFilters();
    emptySpecs.sensorFormatsMatchNone = true;
    expect(buildWhereClause(emptySpecs)).toContain('1 = 0');

    const single35 = buildExplorerQuery(
      {
        chartType: 'bar',
        xDim: 'focal_length_35mm_bucket',
        yDim: 'aperture_bucket',
        breakdownDim: 'none',
        metric: 'avg_focal_length_35mm',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      createDefaultFilters()
    );
    expect(single35).toContain('focal_length_35mm_bucket AS x_val');
    expect(single35).toContain('ROUND(AVG(focal_length_35mm), 1)');
    expect(single35).toContain("focal_length_35mm_bucket != 'Unknown'");

    const stacked35 = buildExplorerQuery(
      {
        chartType: 'stacked_bar',
        xDim: 'camera_brand',
        yDim: 'aperture_bucket',
        breakdownDim: 'focal_length_35mm_bucket',
        metric: 'avg_focal_length_35mm',
        topN: 8,
        sortOrder: 'metric_desc',
        hideUnknown: true,
      },
      createDefaultFilters()
    );
    expect(stacked35).toContain('focal_length_35mm,');
    expect(stacked35).toContain('ROUND(AVG(focal_length_35mm), 1)');

    const heatmap35 = buildHeatmapQuery(
      'focal_length_35mm_bucket',
      'aperture_bucket',
      'count',
      createDefaultFilters()
    );
    expect(heatmap35).toContain('focal_length_35mm_bucket AS x_val');
    expect(heatmap35).toContain("focal_length_35mm_bucket != 'Unknown'");

    const cropDimSingle = buildExplorerQuery(
      {
        chartType: 'bar',
        xDim: 'crop_factor',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 10,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      createDefaultFilters()
    );
    expect(cropDimSingle).toContain("printf('%.1f×', ROUND(sensor_crop_factor, 1))");
    expect(cropDimSingle).toContain("TRY_CAST(REPLACE(x_val, '×', '') AS DOUBLE) ASC NULLS LAST");
    expect(cropDimSingle).toContain('sensor_crop_factor IS NOT NULL');

    const cropMetricSingle = buildExplorerQuery(
      {
        chartType: 'line',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'avg_crop_factor',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      createDefaultFilters()
    );
    expect(cropMetricSingle).toContain('ROUND(AVG(sensor_crop_factor), 2)');

    const cropMetricBreakdown = buildExplorerQuery(
      {
        chartType: 'stacked_bar',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'camera_brand',
        metric: 'avg_crop_factor',
        topN: 8,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      createDefaultFilters()
    );
    expect(cropMetricBreakdown).toContain('sensor_crop_factor');
    expect(cropMetricBreakdown).toContain('ROUND(AVG(sensor_crop_factor), 2)');

    const cropHeatmap = buildHeatmapQuery(
      'crop_factor',
      'focal_length_35mm_bucket',
      'count',
      createDefaultFilters()
    );
    expect(cropHeatmap).toContain(
      "printf('%.1f×', ROUND(sensor_crop_factor, 1)) ELSE 'Unknown' END AS x_val"
    );
    expect(cropHeatmap).toContain('focal_length_35mm_bucket AS y_val');

    const formatQuery = buildExplorerQuery(
      {
        chartType: 'hbar',
        xDim: 'sensor_format',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'avg_aperture_35mm',
        topN: 10,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      createDefaultFilters()
    );
    expect(formatQuery).toContain('sensor_format AS x_val');
    expect(formatQuery).toContain('ROUND(AVG(aperture_35mm), 2)');
    expect(formatQuery).toContain("sensor_format != 'Unknown'");

    const mountBreakdown = buildExplorerQuery(
      {
        chartType: 'stacked_bar',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'camera_mount',
        metric: 'avg_aperture_35mm',
        topN: 8,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      createDefaultFilters()
    );
    expect(mountBreakdown).toContain('camera_mount AS b_raw');
    expect(mountBreakdown).toContain('aperture_35mm,');
    expect(mountBreakdown).toContain('ROUND(AVG(aperture_35mm), 2)');
  });

  it('builds exact numeric median SQL only for bucketed EXIF Area charts', () => {
    const filters = createDefaultFilters();

    const focal35Sql = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'focal_length_35mm_bucket',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(focal35Sql).toContain('SELECT MEDIAN(focal_length_35mm) AS x_median');
    expect(focal35Sql).toContain('focal_length_35mm IS NOT NULL AND focal_length_35mm > 0');
    expect(focal35Sql).toContain("focal_length_35mm_bucket != 'Unknown'");

    const apertureSql = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'aperture_bucket',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'pct',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(apertureSql).toContain('SELECT MEDIAN(aperture) AS x_median');

    const aperture35Sql = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'aperture_35mm_bucket',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'cumulative',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: false,
      },
      filters
    );
    expect(aperture35Sql).toContain('SELECT MEDIAN(aperture_35mm) AS x_median');
    expect(aperture35Sql).not.toContain("aperture_35mm_bucket != 'Unknown'");

    const shutterSql = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'shutter_bucket',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(shutterSql).toContain('SELECT MEDIAN(shutter_seconds) AS x_median');

    const isoSql = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'iso_bucket',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(isoSql).toContain('SELECT MEDIAN(iso) AS x_median');

    const focalWithKeywordBreakdown = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'focal_length_bucket',
        yDim: 'month',
        breakdownDim: 'keyword',
        metric: 'count',
        topN: 10,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(focalWithKeywordBreakdown).toContain('WITH base AS (');
    expect(focalWithKeywordBreakdown).toContain('top_series AS (');
    expect(focalWithKeywordBreakdown).toContain('MEDIAN(median_val) AS x_median');
    expect(focalWithKeywordBreakdown).toContain('GROUP BY series_val');
    expect(focalWithKeywordBreakdown).toContain('UNNEST(keywords) AS kw_unnest');
    expect(focalWithKeywordBreakdown).toContain("kw_unnest IS NOT NULL AND kw_unnest != ''");

    const lineFocalSql = buildAreaExactMedianQuery(
      {
        chartType: 'line',
        xDim: 'focal_length_35mm_bucket',
        yDim: 'month',
        breakdownDim: 'camera',
        metric: 'count',
        topN: 8,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(lineFocalSql).toContain('WITH base AS (');
    expect(lineFocalSql).toContain('THEN focal_length_35mm END AS median_val');
    expect(lineFocalSql).toContain('MEDIAN(median_val) AS x_median');
    expect(lineFocalSql).toContain('GROUP BY series_val');

    const yearCumSql = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'year',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'cumulative',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(yearCumSql).toContain(
      "SELECT MEDIAN(DATEDIFF('day', DATE '1970-01-01', capture_date)) AS x_median"
    );
    expect(yearCumSql).toContain('year IS NOT NULL');

    const yearMonthSql = buildAreaExactMedianQuery(
      {
        chartType: 'area',
        xDim: 'year_month',
        yDim: 'month',
        breakdownDim: 'none',
        metric: 'count',
        topN: 20,
        sortOrder: 'dim_asc',
        hideUnknown: true,
      },
      filters
    );
    expect(yearMonthSql).toContain(
      "SELECT MEDIAN(DATEDIFF('day', DATE '1970-01-01', capture_date)) AS x_median"
    );
    expect(yearMonthSql).toContain('capture_date IS NOT NULL');

    // Non-area, non-exact-median, or non-count/metric-sorted queries return null
    expect(
      buildAreaExactMedianQuery(
        {
          chartType: 'area',
          xDim: 'month',
          yDim: 'year',
          breakdownDim: 'none',
          metric: 'count',
          topN: 12,
          sortOrder: 'dim_asc',
          hideUnknown: true,
        },
        filters
      )
    ).toBeNull();
    expect(
      buildAreaExactMedianQuery(
        {
          chartType: 'bar',
          xDim: 'focal_length_35mm_bucket',
          yDim: 'month',
          breakdownDim: 'none',
          metric: 'count',
          topN: 20,
          sortOrder: 'dim_asc',
          hideUnknown: true,
        },
        filters
      )
    ).toBeNull();
    expect(
      buildAreaExactMedianQuery(
        {
          chartType: 'area',
          xDim: 'hour',
          yDim: 'month',
          breakdownDim: 'none',
          metric: 'count',
          topN: 24,
          sortOrder: 'dim_asc',
          hideUnknown: true,
        },
        filters
      )
    ).toContain('MEDIAN(capture_seconds)');
    expect(
      buildAreaExactMedianQuery(
        {
          chartType: 'area',
          xDim: 'focal_length_35mm_bucket',
          yDim: 'month',
          breakdownDim: 'none',
          metric: 'avg_iso',
          topN: 20,
          sortOrder: 'dim_asc',
          hideUnknown: true,
        },
        filters
      )
    ).toBeNull();
    expect(
      buildAreaExactMedianQuery(
        {
          chartType: 'area',
          xDim: 'focal_length_35mm_bucket',
          yDim: 'month',
          breakdownDim: 'none',
          metric: 'count',
          topN: 20,
          sortOrder: 'metric_desc',
          hideUnknown: true,
        },
        filters
      )
    ).toBeNull();
    expect(
      buildAreaExactMedianQuery(
        {
          chartType: 'area',
          xDim: 'focal_length_35mm_bucket',
          yDim: 'month',
          breakdownDim: 'none',
          metric: 'count',
          topN: 20,
          sortOrder: 'metric_asc',
          hideUnknown: true,
        },
        filters
      )
    ).toBeNull();
  });

  it('projects lens optical categories, filters them (IN / list_contains / MatchNone), and queries all six dimensions', () => {
    const viewSql = buildCleanupViewSql(createDefaultCleanupRules());
    for (const col of [
      "COALESCE(lm.lens_type, 'Unknown') AS lens_type",
      "COALESCE(lm.lens_focal_class, 'Unknown') AS lens_focal_class",
      "COALESCE(lm.lens_focal_classes, []::VARCHAR[]) AS lens_focal_classes",
      "COALESCE(lm.lens_speed_class, 'Unknown') AS lens_speed_class",
      "COALESCE(lm.lens_aperture_type, 'Unknown') AS lens_aperture_type",
      "COALESCE(lm.lens_traits, []::VARCHAR[]) AS lens_traits",
    ]) {
      expect(viewSql).toContain(col);
    }

    const filtered = createDefaultFilters();
    filtered.lensTypes = ['Prime'];
    filtered.lensSpeedClasses = ['Fast (≤f/1.8)', 'Bright (>f/1.8–f/2.8)'];
    filtered.lensApertureTypes = ['Constant'];
    filtered.lensFocalClasses = ['Standard (35–<70mm)'];
    filtered.lensFocalCoverages = ['Wide (24–<35mm)', 'Standard (35–<70mm)'];
    filtered.lensTraits = ['Stabilized', 'Macro'];

    const where = buildWhereClause(filtered);
    expect(where).toContain("lens_type IN ('Prime')");
    expect(where).toContain("lens_speed_class IN ('Fast (≤f/1.8)', 'Bright (>f/1.8–f/2.8)')");
    expect(where).toContain("lens_aperture_type IN ('Constant')");
    expect(where).toContain("lens_focal_class IN ('Standard (35–<70mm)')");
    expect(where).toContain(
      "(list_contains(lens_focal_classes, 'Wide (24–<35mm)') OR list_contains(lens_focal_classes, 'Standard (35–<70mm)'))"
    );
    expect(where).toContain(
      "(list_contains(lens_traits, 'Stabilized') OR list_contains(lens_traits, 'Macro'))"
    );

    for (const key of [
      'lensTypesMatchNone',
      'lensSpeedClassesMatchNone',
      'lensApertureTypesMatchNone',
      'lensFocalClassesMatchNone',
      'lensFocalCoveragesMatchNone',
      'lensTraitsMatchNone',
    ] as const) {
      const f = createDefaultFilters();
      f[key] = true;
      expect(buildWhereClause(f)).toContain('1 = 0');
    }

    const baseCfg = {
      chartType: 'hbar' as const,
      yDim: 'month' as const,
      breakdownDim: 'none' as const,
      metric: 'count' as const,
      topN: 10,
      sortOrder: 'dim_asc' as const,
      hideUnknown: true,
    };

    const lensTypeSql = buildExplorerQuery({ ...baseCfg, xDim: 'lens_type' }, createDefaultFilters());
    expect(lensTypeSql).toContain('lens_type AS x_val');
    expect(lensTypeSql).toContain("CASE x_val WHEN 'Prime' THEN 0 WHEN 'Zoom' THEN 1 WHEN 'Unknown' THEN 2 ELSE 999 END");
    expect(lensTypeSql).toContain("lens_type != 'Unknown'");

    const speedSql = buildExplorerQuery({ ...baseCfg, xDim: 'lens_speed_class' }, createDefaultFilters());
    expect(speedSql).toContain('lens_speed_class AS x_val');
    expect(speedSql).toContain("WHEN 'Fast (≤f/1.8)' THEN 0");
    expect(speedSql).toContain("lens_speed_class != 'Unknown'");

    const apTypeSql = buildExplorerQuery({ ...baseCfg, xDim: 'lens_aperture_type' }, createDefaultFilters());
    expect(apTypeSql).toContain('lens_aperture_type AS x_val');
    expect(apTypeSql).toContain("WHEN 'Constant' THEN 0 WHEN 'Variable' THEN 1");
    expect(apTypeSql).toContain("lens_aperture_type != 'Unknown'");

    const focalClassSql = buildExplorerQuery({ ...baseCfg, xDim: 'lens_focal_class' }, createDefaultFilters());
    expect(focalClassSql).toContain('lens_focal_class AS x_val');
    expect(focalClassSql).toContain("WHEN 'Ultra-Wide (<24mm)' THEN 0");
    expect(focalClassSql).toContain("lens_focal_class != 'Unknown'");

    const covSql = buildExplorerQuery({ ...baseCfg, xDim: 'lens_focal_coverage' }, createDefaultFilters());
    expect(covSql).toContain('UNNEST(lens_focal_classes) AS lcov_unnest');
    expect(covSql).toContain("lcov_unnest IS NOT NULL AND lcov_unnest != ''");
    expect(covSql).toContain("WHEN 'Ultra-Wide (<24mm)' THEN 0");

    const traitSql = buildExplorerQuery({ ...baseCfg, xDim: 'lens_trait' }, createDefaultFilters());
    expect(traitSql).toContain('UNNEST(lens_traits) AS ltrait_unnest');
    expect(traitSql).toContain("ltrait_unnest IS NOT NULL AND ltrait_unnest != ''");
  });
});
