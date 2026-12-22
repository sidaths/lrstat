// Queue real workspace operations behind a lock owned by the test. Always
// release it so a failed assertion cannot block subsequent browser actions.
export async function holdWorkspaceLock(page, action) {
  await page.evaluate(() => new Promise(ready => {
    void navigator.locks.request('lrstat.workspace.v1', () => new Promise(release => {
      window.releaseWorkspace = release;
      ready();
    }));
  }));
  try {
    await action();
  } finally {
    await page.evaluate(() => window.releaseWorkspace());
  }
}
