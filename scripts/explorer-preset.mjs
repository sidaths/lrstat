// Shuffle order differs between tabs, and Explorer can open on a later page.
export async function selectPreset(page, label) {
  const chip = page.locator('.preset-list').getByRole('button', { name: label, exact: true });
  await page.locator('.preset-chip').first().waitFor();
  if (await chip.count()) return chip.click();
  const pager = page.getByRole('navigation', { name: 'Preset pages' });
  const [currentPage, pageCount] = (await pager.locator('.chart-legend-pager-label').innerText()).split('/').map(Number);
  const previous = pager.getByRole('button', { name: 'Previous preset page' });
  const next = pager.getByRole('button', { name: 'Next preset page' });
  for (let i = currentPage - 1; i >= 1; i--) {
    await previous.click();
    await pager.getByText(`${i} / ${pageCount}`, { exact: true }).waitFor();
    if (await chip.count()) return chip.click();
  }
  if (currentPage < pageCount) {
    for (let i = 2; i <= pageCount; i++) {
      await next.click();
      await pager.getByText(`${i} / ${pageCount}`, { exact: true }).waitFor();
      if (i > currentPage && await chip.count()) return chip.click();
    }
  }
  throw new Error(`Could not find preset "${label}" across ${pageCount} pages`);
}
