// Presses "Retry saving". Failed saves are also retried automatically, so once
// a test lets them through, one can succeed and take the notice away first.
// Callers check what was saved; only a button that is still there is a failure.
export async function retrySaving(scope) {
  const button = scope.getByRole('button', { name: 'Retry saving', exact: true });
  try { await button.click({ timeout: 5000 }); }
  catch (error) { if (await button.count()) throw error; }
}
