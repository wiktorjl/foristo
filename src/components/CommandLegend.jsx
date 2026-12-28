import React, { useRef } from 'react';
import { X } from 'lucide-react';
import useDialogFocus from '../utils/useDialogFocus';
import './CommandLegend.css';

export default function CommandLegend({ onClose }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  useDialogFocus(true, dialogRef, onClose, closeRef);

  const isMac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform);
  const modifier = isMac ? '⌘' : 'Ctrl';
  const sections = [
    {
      id: 'navigate', title: 'Navigate',
      commands: [
        { label: 'Find projects, ideas & notes', keys: [[modifier, 'K']] },
        { label: 'Toggle mind map / notes (outside text fields)', keys: [[modifier, '\\']] },
        { label: 'Open or close Settings', keys: [[modifier, ',']] },
        { label: 'Switch or manage projects', keys: [['B']] },
        { label: 'Select a node', keys: [['↑', '↓', '←', '→']] },
        { label: 'Collapse or expand branch', keys: [['C']] },
        { label: 'Go back to the previous idea, or forward', keys: [[isMac ? '⌥' : 'Alt', '←'], [isMac ? '⌥' : 'Alt', '→']] },
        { label: 'Jump to last edited', keys: [['L']] },
        { label: 'Fit the whole map', keys: [['F']] },
        { label: 'Center on root', keys: [['R']] },
        { label: 'Open or close details', keys: [['D'], ['Space']] },
        { label: 'Maximize or restore details', keys: [['M']] }
      ]
    },
    {
      id: 'edit', title: 'Create & edit',
      commands: [
        { label: 'Add a child', keys: [['Tab']] },
        { label: 'Add a sibling below or above', keys: [['Enter'], ['Shift', 'Enter']] },
        { label: 'Edit label', keys: [['E']] },
        { label: 'Star or unstar', keys: [['S']] },
        { label: 'Choose a branch parent', keys: [['P']] },
        { label: 'Copy or cut ideas with everything inside', keys: [[modifier, 'C'], [modifier, 'X']] },
        { label: 'Paste ideas or text under the selected idea', keys: [[modifier, 'V']] },
        { label: 'Duplicate', keys: [[modifier, 'D']] },
        { label: 'Copy the idea’s style', keys: [[isMac ? '⌥' : 'Alt', modifier, 'C']] },
        { label: 'Paste the style to the selected ideas', keys: [[isMac ? '⌥' : 'Alt', modifier, 'V']] },
        { label: 'Delete a non-root node', keys: [['Backspace']] },
        { label: 'Insert a template, or save a branch as one', gesture: 'Right-click an idea' },
        { label: 'More actions, such as Format or Add boundary', keys: [['Shift', 'F10']] },
        { label: 'Rename a focused boundary or summary', keys: [['F2']] },
        { label: 'Cancel or close details', keys: [['Esc']] }
      ]
    },
    {
      id: 'select', title: 'Select several ideas',
      commands: [
        { label: 'Add or remove an idea', keys: [['Shift', 'Click'], [modifier, 'Click']] },
        { label: 'Select an area (add to the selection)', keys: [['Shift', 'Drag'], [modifier, 'Shift', 'Drag']] },
        { label: 'Extend the selection', keys: [['Shift', '↑ ↓ ← →']] },
        { label: 'Select every visible idea', keys: [[modifier, 'A']] },
        { label: 'Back to one idea', keys: [['Esc']] },
        { label: 'Deselect everything', gesture: 'Click the empty map' },
        { label: 'Move, align, star or delete them', gesture: 'Drag one, or use the selection toolbar' }
      ]
    },
    {
      id: 'pointer', title: 'Move the map',
      commands: [
        { label: 'Move node & descendants', gesture: 'Drag node' },
        { label: 'Move only this node', keys: [['Shift', 'Drag']] },
        { label: 'Change a branch’s parent', gesture: 'Drag parent edge onto new parent' },
        { label: 'Reconnect a detached branch', gesture: 'Reconnect branch → choose parent' },
        { label: 'Arrange the map', gesture: 'Layout → choose a layout' },
        { label: 'Pan the canvas', gesture: 'Drag background' },
        { label: 'Zoom', gesture: 'Scroll or pinch' }
      ]
    },
    {
      id: 'notes', title: 'Notes',
      commands: [
        { label: 'Switch reading / editing', keys: [[modifier, 'E']] },
        { label: 'Find a note in any project', keys: [[modifier, 'K']] },
        { label: 'Show the note on the mind map (outside text fields)', keys: [[modifier, '\\']] },
        { label: 'Undo a move, rename or deletion (outside text fields)', keys: [[modifier, 'Z']] },
        { label: 'Move a note and everything in it', gesture: 'Drag it onto another note' },
        { label: 'Save now (notes also save on their own)', keys: [[modifier, 'S']] },
        { label: 'Bold or italic', keys: [[modifier, 'B'], [modifier, 'I']] },
        { label: 'Strikethrough or inline code', keys: [[modifier, 'Shift', 'X'], [modifier, 'Shift', 'C']] },
        { label: 'Continue a list, task or quote', keys: [['Enter']] },
        { label: 'Link to another note or idea', keys: [['[[']] },
        { label: 'Insert an image into a note', gesture: 'Paste, drop, or Insert image' },
        { label: 'Indent or outdent a list item', keys: [['Tab'], ['Shift', 'Tab']] }
      ]
    },
    {
      id: 'history', title: 'History & help',
      commands: [
        { label: 'Undo', keys: [[modifier, 'Z']] },
        { label: 'Redo', keys: [isMac ? ['⌘', 'Shift', 'Z'] : ['Ctrl', 'Y']] },
        { label: 'Export a branch as an image or PDF', gesture: 'Right-click an idea → Export branch' },
        { label: 'Open this legend', keys: [['?']] }
      ]
    }
  ];

  return (
    <div className="command-legend-backdrop" onClick={onClose}>
      <div ref={dialogRef} className="command-legend" role="dialog" aria-modal="true"
        aria-labelledby="command-legend-title" aria-describedby="command-legend-description"
        tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <header className="command-legend-header">
          <div>
            <h2 id="command-legend-title">Commands &amp; shortcuts</h2>
            <p id="command-legend-description">A quick reference for your workspace.</p>
          </div>
          <button ref={closeRef} type="button" className="command-legend-close"
            onClick={onClose} aria-label="Close command legend"><X size={18} /></button>
        </header>

        <div className="command-legend-body" role="region" aria-label="Command reference" tabIndex={0}>
          <section className="command-touch-guide" aria-labelledby="legend-touch">
            <h3 id="legend-touch">On a touch screen</h3>
            <dl className="command-legend-list">
              <div className="command-legend-row"><dt>Organize ideas</dt><dd>Open Details, then use More → Add child and write or delete the idea.</dd></div>
              <div className="command-legend-row"><dt>Copy, cut and paste</dt><dd>Select an idea, then choose More under the map.</dd></div>
              <div className="command-legend-row"><dt>Draw a boundary or summary</dt><dd>Select an idea, then tap More → Add boundary or Add summary. Tap its line or label to change it.</dd></div>
              <div className="command-legend-row"><dt>Format ideas</dt><dd>Open Details, then Style. Format on the map shows changes as you make them.</dd></div>
              <div className="command-legend-row"><dt>Write and attach files</dt><dd>Open Details, then choose Notes, Style, Files, or Links.</dd></div>
              <div className="command-legend-row"><dt>Manage this project</dt><dd>Open the menu beside the project title. It also exports the map, or the selected branch, as an image or PDF.</dd></div>
              <div className="command-legend-row"><dt>Use templates</dt><dd>Select an idea, open Find and type “template” to insert one or save the branch as one.</dd></div>
              <div className="command-legend-row"><dt>Select several ideas</dt><dd>Tap Select in the bottom toolbar, then tap ideas. Done leaves.</dd></div>
              <div className="command-legend-row"><dt>Move around the map</dt><dd>Drag the background to pan; pinch to zoom.</dd></div>
            </dl>
            <p>Keyboard shortcuts remain available when a keyboard is connected.</p>
          </section>
          {sections.map((section) => (
            <section key={section.id} aria-labelledby={`legend-${section.id}`}>
              <h3 id={`legend-${section.id}`}>{section.title}</h3>
              <dl className="command-legend-list">
                {section.commands.map((command) => (
                  <div className="command-legend-row" key={command.label}>
                    <dt>{command.label}</dt>
                    <dd>
                      {command.gesture ? <span className="command-gesture">{command.gesture}</span> :
                        command.keys.map((keys, index) => (
                          <React.Fragment key={index}>
                            {index > 0 && <span className="command-key-alternative">or</span>}
                            <span className="command-key-combo">
                              {keys.map((key) => <kbd key={key} title={key === '⌘' ? 'Command' : undefined}>{key}</kbd>)}
                            </span>
                          </React.Fragment>
                        ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <footer className="command-legend-footer">
          Click the canvas to use node shortcuts. <span><kbd>Shift</kbd> + <kbd>Tab</kbd> moves focus out.</span>
        </footer>
      </div>
    </div>
  );
}
