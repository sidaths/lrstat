export const EXAMPLE_LINK_KEY = 'lrstat:example-link';

export function focusChartHeading(heading: HTMLElement | null | undefined) {
  if (!heading) return false;
  heading.tabIndex = -1;
  heading.style.scrollMarginBlockStart = '12px';
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: 'start', behavior: 'instant' });
  requestAnimationFrame(() => {
    if (document.activeElement !== heading) return;
    const pin = document.querySelector('.filter-surface[data-docked="true"]');
    const bottom = pin?.getBoundingClientRect().bottom ?? 0;
    if (heading.getBoundingClientRect().top < bottom + 12) {
      window.scrollBy({ top: heading.getBoundingClientRect().top - bottom - 12, behavior: 'instant' });
    }
  });
  return true;
}
