import { lazy, Suspense } from 'react';
import DialogErrorBoundary from './DialogErrorBoundary';

const VersionHistoryDialog = lazy(() => import('./VersionHistoryDialog'));
const ProjectTransferDialog = lazy(() => import('./ProjectTransferDialog'));
const TemplateDialog = lazy(() => import('./TemplateDialog'));
const SaveTemplateDialog = lazy(() => import('./SaveTemplateDialog'));
const PasteTextDialog = lazy(() => import('./PasteTextDialog'));
const VisualExportDialog = lazy(() => import('./VisualExportDialog'));
const TasksDialog = lazy(() => import('./TasksDialog'));
const TourPresentation = lazy(() => import('./TourPresentation'));
const PresentationTourDialog = lazy(() => import('./PresentationTourDialog'));

// Lazy dialogs share one boundary so a failed chunk can be retried without
// taking down the workspace shell.
export default function WorkspaceDialogs({
  historyMap,
  prepareVersionHistory,
  onRestoreChosen,
  onRestoreVersion,
  onCloseHistory,
  projectTransfer,
  onCloseTransfer,
  onExportProject,
  onImportProject,
  templateDialog,
  templateActions,
  onCloseTemplates,
  nodes,
  visualExport,
  currentMap,
  tourMapId,
  tourNodes,
  edges,
  selectedNodeId,
  tourStops,
  onUpdateTour,
  onCloseTour,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  tourSaveState,
  onRetryTour,
  onReloadTour,
  onReloadAfterSaving,
  newBuildId,
  clipboard,
  tasks,
  presentation,
  onPresentTour,
  onCloseAll
}) {
  return (
    <DialogErrorBoundary
      resetKey={`${historyMap?.id || ''}:${projectTransfer?.mode || ''}:${templateDialog?.mode || ''}:${visualExport ? 'visual' : ''}:${tourMapId || ''}:${tasks ? 'tasks' : ''}:${presentation ? 'presentation' : ''}:${clipboard.textDialog ? 'text' : ''}`}
      onClose={onCloseAll}
      onReload={onReloadAfterSaving}
      newBuildAvailable={Boolean(newBuildId)}
    >
      <Suspense fallback={<span className="sr-only" role="status">Opening dialog…</span>}>
        {historyMap && <VersionHistoryDialog map={historyMap} nodes={nodes} edges={edges} prepare={prepareVersionHistory} onRestoreChosen={onRestoreChosen}
          onRestore={onRestoreVersion} onClose={onCloseHistory} />}

        {projectTransfer && <ProjectTransferDialog {...projectTransfer} onClose={onCloseTransfer}
          onExport={onExportProject} onImport={onImportProject} />}

        {templateDialog && (templateDialog.mode === 'save'
          ? <SaveTemplateDialog {...templateDialog} nodes={nodes} edges={edges} onSave={templateActions.saveTemplate} onClose={onCloseTemplates} />
          : <TemplateDialog {...templateDialog} onCreate={templateActions.createFromTemplate}
            onInsert={(graph, name) => templateActions.insertTemplate(graph, { ...templateDialog, name })} onClose={onCloseTemplates} />)}
        {visualExport && <VisualExportDialog {...visualExport} />}

        {currentMap && tourMapId === currentMap.id && <PresentationTourDialog key={currentMap.id}
          map={currentMap} nodes={tourNodes} edges={edges}
          selectedNodeId={selectedNodeId} stops={tourStops}
          onChange={onUpdateTour} onClose={onCloseTour} onPresent={onPresentTour}
          onUndo={onUndo} onRedo={onRedo} canUndo={canUndo} canRedo={canRedo}
          saveState={tourSaveState} onRetry={onRetryTour}
          onReload={onReloadTour} />}

        {presentation && <TourPresentation {...presentation} />}

        {tasks && <TasksDialog {...tasks} />}

        {clipboard.textDialog && <PasteTextDialog {...clipboard.textDialog} onAdd={clipboard.addText}
          onPasteIdeas={clipboard.onPaste} onClose={clipboard.closeTextDialog} />}
      </Suspense>
    </DialogErrorBoundary>
  );
}
