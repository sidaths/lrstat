export async function openDashboard(page, name) {
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  const link = nav.getByRole('link', { name, exact: true });
  // The row may have been resized just before this interaction.
  await nav.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (!await link.isVisible()) {
    await nav.getByRole('button', { name: 'More dashboards', exact: true }).click();
  }
  await link.click();
}

// Use the real first-save flow so these tests start with a fresh workspace.
export async function saveFirstChart(page, title) {
  const panel = page.getByRole('region', { name: 'Save to Dashboard' });
  await panel.getByRole('button', { name: /^Save(?: as new)?$/ }).click();
  const manager = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await manager.getByLabel('Dashboard name').fill('My charts');
  await manager.getByRole('button', { name: 'Create dashboard and save chart', exact: true }).click();
  await manager.waitFor({ state: 'hidden' });
  if (title) await page.getByText(`Saved "${title}" to My charts`, { exact: true }).waitFor();
}

// Lock and retry tests need a destination in place before a save starts.
export async function createEmptyDashboard(page) {
  const source = page.url();
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  await nav.getByRole('button', { name: 'Dashboards', exact: true }).click();
  const manager = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await manager.getByRole('button', { name: 'New dashboard', exact: true }).click();
  await manager.getByLabel('Dashboard name').fill('My charts');
  await manager.getByRole('button', { name: 'Create dashboard', exact: true }).click();
  await page.getByRole('heading', { name: 'My charts', exact: true }).waitFor();
  await page.goBack();
  await page.waitForURL(source);
}
