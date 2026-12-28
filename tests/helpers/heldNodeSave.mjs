function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Control server commitment and client acknowledgment independently. A retry
// can dismiss its error banner while both of these stages are still pending.
export async function holdNodeSave(t, page, pattern) {
  const send = deferred();
  const acknowledge = deferred();
  const committed = deferred();
  committed.promise.catch(() => {});
  const handler = async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    await send.promise;
    try {
      const response = await route.fetch();
      committed.resolve({ status: response.status(), body: await response.json() });
      await acknowledge.promise;
      await route.fulfill({ response });
    } catch (error) { committed.reject(error); throw error; }
  };
  await page.route(pattern, handler);
  const cleanup = async () => {
    send.resolve(); acknowledge.resolve();
    await page.unroute(pattern, handler);
  };
  t.after(cleanup);
  return { send: send.resolve, acknowledge: acknowledge.resolve, committed: committed.promise, cleanup };
}
