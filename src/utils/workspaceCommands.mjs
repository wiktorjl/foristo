// Commands describe their shortcut, scope and action together. Scope ownership
// is decided by the caller; editable fields keep their native key behavior.
export function createWorkspaceCommands(context) {
  const c = context;
  const commands = [
    { id: 'finder', scope: 'global', keys: ['k'], modifier: 'primary', run: c.finder },
    { id: 'maximize-modified', scope: 'global', keys: ['m'], modifier: 'any', run: c.maximize },
    { id: 'detail-maximize', scope: 'workspace', keys: ['m', 'd'], when: (event) => c.hasDetails() && (event.key.toLowerCase() === 'm' || event.shiftKey), run: (event) => { if (!event.repeat) c.maximize(); } },
    { id: 'projects', scope: 'workspace', keys: ['b'], when: (event) => !event.repeat, run: c.projects },
    { id: 'history', scope: 'canvas', keys: ['z'], modifier: 'primary', run: (event) => event.shiftKey ? c.redo() : c.undo() },
    { id: 'redo', scope: 'canvas', keys: ['y'], modifier: 'primary', run: c.redo },
    { id: 'select-all', scope: 'canvas', keys: ['a'], modifier: 'primary', run: c.selectAll },
    { id: 'copy-style', scope: 'canvas', codes: ['KeyC'], modifier: 'primary-alt', when: c.hasSelection, run: c.copyStyle },
    { id: 'paste-style', scope: 'canvas', codes: ['KeyV'], modifier: 'primary-alt', when: c.hasSelection, run: c.pasteStyle },
    { id: 'collapse', scope: 'canvas', keys: ['c'], run: (event) => { if (!event.repeat) c.collapse(); } },
    { id: 'navigate', scope: 'canvas', keys: ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'], stopPropagation: true, run: (event) => c.navigate(event.key, event.shiftKey) },
    { id: 'last-edited', scope: 'canvas', keys: ['l'], run: c.lastEdited },
    { id: 'fit', scope: 'canvas', keys: ['f', '0'], run: c.fit },
    { id: 'root', scope: 'canvas', keys: ['r'], run: c.root },
    { id: 'child', scope: 'canvas', keys: ['tab'], when: (event) => !event.shiftKey, run: c.child },
    { id: 'sibling', scope: 'canvas', keys: ['enter'], run: c.sibling },
    { id: 'rename', scope: 'canvas', keys: ['e', 'f2'], run: c.rename },
    { id: 'maximize', scope: 'canvas', keys: ['m', 'd'], when: (event) => event.key.toLowerCase() !== 'd' || event.shiftKey, run: c.maximize },
    { id: 'details', scope: 'canvas', keys: ['d', ' ', 'o'], run: c.details },
    { id: 'duplicate', scope: 'canvas', keys: ['d'], modifier: 'primary', when: (event) => !event.shiftKey && !event.altKey, run: (event) => { if (!event.repeat) c.duplicate(); } },
    { id: 'star', scope: 'canvas', keys: ['s'], run: c.star },
    { id: 'delete', scope: 'canvas', keys: ['backspace', 'delete'], when: c.hasSelection, run: c.remove },
    { id: 'close', scope: 'canvas', keys: ['escape'], preventDefault: false, run: c.close }
  ];
  return {
    commands,
    // `only`, when given, is the set of command ids allowed to run.
    dispatch(scope, event, only = null) {
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      const primary = event.metaKey || event.ctrlKey;
      const command = commands.find((command) => command.scope === scope && (!only || only.has(command.id)) &&
        // With Alt the key types a character of its own, such as ç, so its place counts.
        (command.codes ? command.codes.includes(event.code) : command.keys.includes(event.key.toLowerCase())) &&
        (command.modifier === 'primary-alt' ? primary && event.altKey : command.modifier === 'primary' ? primary && !event.altKey : command.modifier === 'any' ? modified : !modified) &&
        (!command.when || command.when(event)));
      if (!command) return false;
      if (command.preventDefault !== false) event.preventDefault();
      if (command.stopPropagation) event.stopPropagation();
      command.run(event);
      return true;
    }
  };
}
