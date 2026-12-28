// Chooses the views notes open in (see src/utils/nodeViewMode.mjs) for every
// page of a browser context, for tests about one view rather than the defaults.
export function openNotesIn(context, views) {
  return context.addInitScript((chosen) => {
    if (!localStorage.getItem('turbo_ui_settings')) localStorage.setItem('turbo_ui_settings', JSON.stringify(chosen));
  }, views);
}
