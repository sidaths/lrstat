// Shuffle order is different in each new tab. Start from the first page
// even when opening Explorer restored the active preset on a later page.
export async function selectPreset(page, label) {
  const chip = page.locator('.preset-list').getByRole('button', { name: label, exact: true });
  await page.locator('.preset-chip').first().waitFor();
  if (await chip.count()) return chip.click();
  const pager = page.getByRole('navigation', { name: 'Preset pages' });
  const pageCount = Number((await pager.locator('.chart-legend-pager-label').innerText()).split('/')[1]);
  const previous = pager.getByRole('button', { name: 'Previous preset page' });
  const next = pager.getByRole('button', { name: 'Next preset page' });
  for (let i = 1; i < pageCount && await previous.isEnabled(); i++) await previous.click();
  for (let i = 0; i < pageCount; i++) {
    if (await chip.count()) return chip.click();
    if (await next.isDisabled()) break;
    await next.click();
  }
  throw new Error(`Could not find preset "${label}" across ${pageCount} pages`);
}
