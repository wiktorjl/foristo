const detailTabs = { Appearance: 'Style', 'Images & files': 'Files', Connections: 'Links' };

export async function openDetailTool(scope, name) {
  if (name === 'Node actions') {
    const trigger = scope.getByRole('button', { name: 'More idea actions', exact: true });
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
    return;
  }
  const tab = scope.getByRole('tab', { name: new RegExp(`^${detailTabs[name] || name}(?: |$)`) });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
}

export function detailNotesEditor(scope) {
  return scope.locator('[data-testid="detail-note-editor"] .cm-content');
}

export async function getDetailNotesValue(scope) {
  const editor = detailNotesEditor(scope);
  await editor.waitFor();
  return editor.evaluate((element) => {
    const view = element.cmTile?.root?.view || element.cmView?.view;
    return view ? view.state.doc.toString() : element.innerText;
  });
}

export async function setDetailNotesSelection(scope, anchor, head = anchor) {
  const editor = detailNotesEditor(scope);
  await editor.waitFor();
  return editor.evaluate((element, [a, h]) => {
    const view = element.cmTile?.root?.view || element.cmView?.view;
    if (!view) return null;
    view.focus();
    view.dispatch({ selection: { anchor: a, head: h } });
    const main = view.state.selection.main;
    return { anchor: main.anchor, head: main.head, from: main.from, to: main.to };
  }, [anchor, head]);
}

export async function getDetailNotesSelection(scope) {
  const editor = detailNotesEditor(scope);
  await editor.waitFor();
  return editor.evaluate((element) => {
    const view = element.cmTile?.root?.view || element.cmView?.view;
    if (!view) return null;
    const main = view.state.selection.main;
    return {
      focused: element === document.activeElement || element.contains(document.activeElement),
      value: view.state.doc.toString(),
      anchor: main.anchor,
      head: main.head,
      from: main.from,
      to: main.to
    };
  });
}

export async function fillDetailNotes(page, text, scope = page) {
  const editor = detailNotesEditor(scope);
  await editor.waitFor();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  if (text) await page.keyboard.insertText(text);
}
