export async function confirmWorkspaceReplacement(page) {
  const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
  await preview.getByRole('button', { name: 'Replace workspace', exact: true }).click();
  const complete = page.getByRole('dialog', { name: 'Workspace replaced' });
  await complete.getByRole('button', { name: 'Done', exact: true }).click();
  await complete.waitFor({ state: 'hidden' });
}
