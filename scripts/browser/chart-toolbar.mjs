const focused = scope => scope.locator(':focus');
const actionsTrigger = scope => scope.getByRole('button', { name: 'Chart actions', exact: true });
const actionsMenu = scope => scope.getByRole('menu', { name: /^Chart actions for / });

export const previewChart = page => page.locator('.explorer-preview > section.card').first();
export const chartCard = (page, title) => page.locator('section.card').filter({
  has: page.getByRole('heading', { name: title, exact: true }),
});

export const directChartViews = scope => scope.locator('.chart-view-switch:visible');
export const chartViewPicker = scope => scope.locator('.chart-view-picker:visible');
export const chartViews = scope => directChartViews(scope).or(chartViewPicker(scope));
export const chartMinimum = scope => scope.locator('.chart-minimum:visible');
export const selectedChartView = (scope, name) =>
  directChartViews(scope).getByRole('button', { name, exact: true, pressed: true })
    .or(chartViewPicker(scope).and(scope.getByRole('button', { name: new RegExp(', ' + RegExp.escape(name) + '$') })));

async function openViewOptions(scope, { keyboard = false, touch = false } = {}) {
  const picker = chartViewPicker(scope);
  if (keyboard) await picker.press('Enter');
  else if (touch) await picker.tap();
  else await picker.click();
  return scope.locator('.card-toolbar').getByRole('listbox');
}

export async function chooseChartView(scope, name, { keyboard = false, touch = false } = {}) {
  await chartViews(scope).waitFor();
  let choice = directChartViews(scope).getByRole('button', { name, exact: true });
  if (await chartViewPicker(scope).isVisible()) {
    const options = await openViewOptions(scope, { keyboard, touch });
    choice = options.getByRole('option', { name, exact: true });
  }
  if (keyboard) await choice.press('Enter');
  else if (touch) await choice.tap();
  else await choice.click();
}

export async function chartViewLabels(scope) {
  await chartViews(scope).waitFor();
  if (!await chartViewPicker(scope).isVisible()) {
    return directChartViews(scope).getByRole('button').allTextContents();
  }
  const options = await openViewOptions(scope);
  const labels = await options.getByRole('option').allTextContents();
  await focused(options).press('Escape');
  await options.waitFor({ state: 'hidden' });
  return labels.map(label => label.trim());
}

export async function setChartMinimum(scope, name) {
  await chartMinimum(scope).click();
  const popup = scope.getByRole('listbox');
  await popup.getByRole('option', { name, exact: true }).click();
}

async function resolveChartAction(scope, action, { byTitle = false } = {}) {
  const direct = byTitle ? scope.getByTitle(action, { exact: true }).and(scope.getByRole('button'))
    : scope.getByRole('button', { name: action, exact: true });
  const trigger = actionsTrigger(scope);
  const menu = actionsMenu(scope);
  const item = byTitle ? menu.getByTitle(action, { exact: true }).and(menu.getByRole('menuitem'))
    : menu.getByRole('menuitem', { name: action, exact: true });
  await direct.or(trigger).first().waitFor();
  if (await direct.isVisible()) return direct;
  if (!await menu.isVisible()) await trigger.click();
  return item;
}

export function getChartAction(scope, name) {
  return resolveChartAction(scope, name);
}

export async function clickChartAction(scope, name) {
  await (await getChartAction(scope, name)).click();
}

export function getChartPng(scope) {
  return resolveChartAction(scope, 'Save chart screenshot (PNG)', { byTitle: true });
}

export async function waitForChartPng(scope) {
  const plot = scope.locator('.chart-host[aria-busy]');
  if (await plot.count()) {
    await scope.locator('.chart-host[aria-busy="false"]').waitFor();
    return;
  }
  const menu = actionsMenu(scope);
  const wasOpen = await menu.isVisible();
  const png = await getChartPng(scope);
  await png.and(scope.locator(':enabled')).waitFor();
  if (!wasOpen && await menu.isVisible()) await focused(menu).press('Escape');
}
