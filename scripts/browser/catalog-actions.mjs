export async function downloadSnapshot(page) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /^Download \.lrstat/ }).click(),
  ]);
  return download;
}
