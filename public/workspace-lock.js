// Shared by the application and standalone policy pages. A Web Lock serializes
// callbacks, but Chrome can hand it to another renderer before that renderer
// sees the first tab's localStorage write. Publish a small receipt through
// IndexedDB and wait for the corresponding storage notification on handoff.
(() => {
  const key = 'lrstat.workspace.v1';
  const receiptKey = key + '.receipt';

  function receipt(value) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('lrstat-workspace-lock', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('writes');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction('writes', value ? 'readwrite' : 'readonly');
          const store = tx.objectStore('writes');
          const request = value ? store.put(value, key) : store.get(key);
          tx.oncomplete = () => resolve(request.result);
          tx.onabort = () => reject(tx.error);
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    });
  }

  async function waitForWrite() {
    const last = await receipt().catch(() => undefined);
    // This only coordinates live writers. Clearing site data or an interrupted
    // receipt write must not permanently lock the workspace.
    if (!last || Date.now() - last.time > 10000 || localStorage.getItem(receiptKey) === last.id) return;
    await new Promise((resolve, reject) => {
      const done = () => {
        if (localStorage.getItem(receiptKey) !== last.id) return;
        clearTimeout(timer);
        window.removeEventListener('storage', done);
        resolve();
      };
      const timer = setTimeout(() => {
        window.removeEventListener('storage', done);
        reject(new Error('Another tab is still saving the workspace. Please retry.'));
      }, 1500);
      window.addEventListener('storage', done);
      done();
    });
  }

  window.withWorkspaceLock = async action => {
    if (!navigator.locks) return action();
    return navigator.locks.request(key, async () => {
      try {
        localStorage.getItem(key);
      } catch {
        // Startup tolerates storage denial. Explicit saves report it.
        return action();
      }
      await waitForWrite();
      const before = localStorage.getItem(key);
      const result = await action();
      try {
        if (localStorage.getItem(key) !== before) {
          // Store the nonce after the actual data, in the same storage area.
          // No workspace, catalog data or stable identifier enters IndexedDB.
          const id = crypto.randomUUID();
          localStorage.setItem(receiptKey, id);
          await receipt({ id, time: Date.now() });
        }
      } catch {
        // The workspace itself was saved. Never report that save as failed.
        console.warn('Cross-tab coordination unavailable. Edit in one tab.');
      }
      return result;
    });
  };
})();
