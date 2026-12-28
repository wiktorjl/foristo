import { useCallback, useState } from 'react';

// Dialog visibility is independent from graph and save state. Keeping it in one
// hook lets session resets close every surface without touching workspace data.
export default function useWorkspaceDialogs() {
  const [pendingDeleteNodeId, setPendingDeleteNodeId] = useState(null);
  // Several ideas to delete, or to choose a new parent for.
  const [pendingDeleteIds, setPendingDeleteIds] = useState(null);
  const [movingIds, setMovingIds] = useState(null);
  const [pendingDeleteMap, setPendingDeleteMap] = useState(null);
  const [historyMap, setHistoryMap] = useState(null);
  const [projectTransfer, setProjectTransfer] = useState(null);
  // The template gallery ({ mode: 'create' | 'insert' }) or saving one ({ mode: 'save' }).
  const [templateDialog, setTemplateDialog] = useState(null);
  // The image and PDF export: { scope: 'project' | 'selection' } while open.
  const [visualExport, setVisualExport] = useState(null);
  const [tourMapId, setTourMapId] = useState(null);
  // The project whose tour is shown to an audience.
  const [presentingMapId, setPresentingMapId] = useState(null);
  // The project whose tasks are listed.
  const [tasksMapId, setTasksMapId] = useState(null);
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [aiSetupRequest, setAISetupRequest] = useState(null);

  const resetDialogs = useCallback(() => {
    setPendingDeleteNodeId(null);
    setPendingDeleteIds(null);
    setMovingIds(null);
    setPendingDeleteMap(null);
    setHistoryMap(null);
    setProjectTransfer(null);
    setTemplateDialog(null);
    setVisualExport(null);
    setTourMapId(null);
    setPresentingMapId(null);
    setTasksMapId(null);
    setCmdPaletteOpen(false);
    setShowShortcutsModal(false);
    setAISetupRequest(null);
  }, []);

  return {
    pendingDeleteNodeId, setPendingDeleteNodeId,
    pendingDeleteIds, setPendingDeleteIds,
    movingIds, setMovingIds,
    pendingDeleteMap, setPendingDeleteMap,
    historyMap, setHistoryMap,
    projectTransfer, setProjectTransfer,
    templateDialog, setTemplateDialog,
    visualExport, setVisualExport,
    tourMapId, setTourMapId,
    presentingMapId, setPresentingMapId,
    tasksMapId, setTasksMapId,
    cmdPaletteOpen, setCmdPaletteOpen,
    showShortcutsModal, setShowShortcutsModal,
    aiSetupRequest, setAISetupRequest,
    resetDialogs
  };
}
