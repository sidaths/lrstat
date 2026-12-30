import { registerCatalogFixture, registerCatalogSnapshots } from './browser/catalog-fixture.mjs';
import { registerChartVisualTests } from './chart-visual-cases.mjs';

const { openApp } = registerCatalogFixture(import.meta.url);
const { snapshot } = registerCatalogSnapshots();
registerChartVisualTests(openApp, snapshot);
