export async function openProjectSwitcher(page) {
  const trigger = page.getByRole('button', { name: 'Projects', exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  return page.locator('#project-switcher');
}

export async function openProjectAction(page, name) {
  await (await openProjectSwitcher(page)).getByRole('button', { name, exact: true }).click();
}

export const openProjectImport = (page) => openProjectAction(page, 'Import project');

export const openProjectExport = (page) => openProjectAction(page, 'Export project');

// Opens a project by name from the top bar's project switcher.
export const openProject = (page, title) => openProjectAction(page, `Open project ${title}`);
