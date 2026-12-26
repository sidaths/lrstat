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
