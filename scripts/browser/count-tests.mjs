import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

let registered = 0;

export function test() {
  registered++;
}

Object.assign(test, { skip: test, todo: test, only: test });
export { test as default, test as it };

function ignoreHook() {}
export { ignoreHook as before, ignoreHook as after, ignoreHook as beforeEach, ignoreHook as afterEach };

export async function countBrowserTests(files) {
  // Evaluate the lane's declarations, including cases created by loops and helpers.
  // Test bodies and fixture hooks run only in the real test processes.
  const previouslyRegistered = registered;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'node:test') return { url: import.meta.url, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
  try {
    for (const file of files) await import(pathToFileURL(file).href);
    return registered - previouslyRegistered;
  } finally {
    hooks.deregister();
  }
}
