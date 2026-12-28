import { useEffect, useMemo, useRef, useState } from 'react';
import { descendants } from '../../shared/hierarchy.mjs';
import { hasTaskProgress, MAX_TEMPLATE_DESCRIPTION_LENGTH, MAX_TEMPLATE_IDEAS, MAX_TEMPLATE_NAME_LENGTH, templateFileCount } from '../../shared/templates.mjs';
import { api } from '../utils/api';
import { clientId } from '../utils/randomId.mjs';
import useDialogFocus from '../utils/useDialogFocus';
import './TemplateDialog.css';

const firstLine = (text) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEMPLATE_NAME_LENGTH).trim();

// Saves the open project, or the branches of nodeIds, as a personal template,
// and says beforehand what a template cannot hold.
export default function SaveTemplateDialog({ map, nodeIds, name: suggested, nodes, edges, onSave, onClose }) {
  const dialogRef = useRef(null);
  const nameRef = useRef(null);
  const busyRef = useRef(false);
  // One id for every attempt, so a retry after a lost reply saves one template.
  const [id] = useState(() => clientId('template'));
  const [own, setOwn] = useState([]);
  const [name, setName] = useState(() => firstLine(suggested || '') || 'My template');
  const [description, setDescription] = useState('');
  const [clearTasks, setClearTasks] = useState(true);
  const [keepFiles, setKeepFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!busyRef.current) onClose(); };
  useDialogFocus(true, dialogRef, close, nameRef);
  useEffect(() => { nameRef.current?.select(); }, []);
  // Without the list, saving under a name in use reports that instead.
  useEffect(() => { api.getTemplates().then(({ templates }) => setOwn(templates), () => {}); }, []);

  const { included, outerGroups } = useMemo(() => {
    if (!nodeIds) return { included: nodes, outerGroups: 0 };
    const ids = new Set(nodeIds.flatMap((nodeId) => descendants(edges, nodeId)));
    // Groups are stored on the idea above their members, which may stay behind.
    const groups = nodes.filter((node) => !ids.has(node.id)).flatMap((node) => node.groups || []);
    return { included: nodes.filter((node) => ids.has(node.id)), outerGroups: groups.filter((group) => group.node_ids.some((nodeId) => ids.has(nodeId))).length };
  }, [nodes, edges, nodeIds]);
  const files = useMemo(() => templateFileCount(included), [included]);
  const progress = useMemo(() => hasTaskProgress(included), [included]);
  const replaced = own.find((template) => template.id !== id && template.name.toLowerCase() === name.trim().toLowerCase());
  const tooMany = included.length > MAX_TEMPLATE_IDEAS;

  const submit = async (event) => {
    event.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError('');
    try {
      await onSave({ id, replaceId: replaced?.id, name, mapId: map.id, nodeIds, clearTasks: progress && clearTasks, keepFiles: files > 0 && keepFiles,
        // Replacing without writing a description keeps the one it had.
        ...(replaced && !description.trim() ? {} : { description }) });
      onClose();
    } catch (failure) {
      setError(failure.message || 'The template was not saved. Please try again.');
    }
    busyRef.current = false;
    setBusy(false);
  };

  return <div className="confirm-modal-backdrop" onClick={close}>
    <form ref={dialogRef} className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="save-template-title"
      aria-describedby="save-template-description" tabIndex={-1} aria-busy={busy} onClick={(event) => event.stopPropagation()} onSubmit={submit}>
      <h2 id="save-template-title" className="confirm-modal-title">{!nodeIds ? 'Save project as template' : nodeIds.length > 1 ? 'Save branches as template' : 'Save branch as template'}</h2>
      <p id="save-template-description" className="confirm-modal-desc">
        Keeps a copy of {included.length === 1 ? 'this idea' : `${included.length} ideas`} with notes, formatting, tasks, groups and the links between them. Later changes here do not change the template.</p>
      <label className="template-field">Name
        <input ref={nameRef} type="text" value={name} maxLength={MAX_TEMPLATE_NAME_LENGTH} required autoComplete="off" onChange={(event) => setName(event.target.value)} /></label>
      <label className="template-field">Description (optional)
        <textarea rows={2} value={description} maxLength={MAX_TEMPLATE_DESCRIPTION_LENGTH} placeholder={replaced?.description} onChange={(event) => setDescription(event.target.value)} /></label>
      {progress && <label className="confirm-modal-option">
        <input type="checkbox" checked={clearTasks} onChange={(event) => setClearTasks(event.target.checked)} />
        <span>Clear task progress<small>Tasks in the template start as to do, without due dates.</small></span></label>}
      {files > 0 && <label className="confirm-modal-option">
        <input type="checkbox" checked={keepFiles} onChange={(event) => setKeepFiles(event.target.checked)} />
        <span>Keep {files === 1 ? 'the attached file or image' : `${files} attached files and images`}<small>{keepFiles
          ? 'The template gets copies of its own, which count toward your storage.'
          : 'In notes, an image is replaced by its description.'}</small></span></label>}
      {outerGroups > 0 && <p className="template-omitted" role="note">{outerGroups === 1 ? 'A boundary or summary around these ideas is' : `${outerGroups} boundaries and summaries around these ideas are`} left
        out. To keep {outerGroups === 1 ? 'it' : 'them'}, save the branch of the idea above.</p>}
      {replaced && <p className="template-omitted" role="status">You already have “{replaced.name}”. Saving replaces its ideas.</p>}
      {tooMany && <p role="alert" className="rail-form-error">A template can hold at most {MAX_TEMPLATE_IDEAS} ideas. Save a smaller branch.</p>}
      {error && <p role="alert" className="rail-form-error">{error}</p>}
      <div className="confirm-modal-actions">
        <button type="button" className="confirm-btn cancel" onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" className="confirm-btn template-primary" disabled={busy || tooMany || !name.trim()}>
          {busy ? 'Saving…' : replaced ? 'Replace template' : 'Save template'}</button>
      </div>
    </form>
  </div>;
}
