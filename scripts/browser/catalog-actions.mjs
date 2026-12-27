import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function downloadSnapshot(page) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /^Download \.lrstat/ }).click(),
  ]);
  return download;
}

export async function selectFile(page, file) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Import catalog or snapshot…', exact: true }).click();
  await page.locator('input[accept*=".lrcat"]').setInputFiles(file);
}

export async function checkCatalog(page, file, count) {
  await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
  await page.locator('.kpi-value').first().filter({ hasText: new RegExp('^' + count + '$') }).waitFor();
  const download = await downloadSnapshot(page);
  assert.deepEqual(await readFile(await download.path()), file.buffer);
}
