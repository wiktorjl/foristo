import { setTimeout as delay } from 'node:timers/promises';

// Await asynchronous checks in Node; waitForFunction treats their Promises as truthy.
export async function waitFor(check, {
  timeout = 10_000,
  interval = 50,
  message = 'Timed out waiting for persisted state'
} = {}) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${message} (${timeout}ms)`)), timeout);
  });
  try {
    while (true) {
      const result = await Promise.race([check(), expired]);
      if (result) return result;
      await Promise.race([delay(interval), expired]);
    }
  } finally {
    clearTimeout(timer);
  }
}
