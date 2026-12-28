import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Eye,
  LayoutGrid,
  Minus,
  Moon,
  NotebookPen,
  Palette,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  X
} from 'lucide-react';
import {
  ACCENT_OVERRIDES,
  activePresetId,
  adjustedPresetId,
  CANVAS_GRIDS,
  countModifiedUiSettings,
  DEFAULT_UI_SETTINGS,
  FONT_FAMILIES,
  isDefaultUiSettings,
  NEW_NOTE_VIEWS,
  NOTE_FONT_FAMILIES,
  NOTE_VIEWS,
  UI_PRESETS,
  UI_SETTING_LIMITS
} from '../utils/uiSettings.mjs';
import { THEMES } from '../themes.mjs';
import useDialogFocus from '../utils/useDialogFocus';
import './UISettings.css';

const SECTIONS = Object.freeze([
  {
    id: 'typography',
    label: 'Typography',
    icon: Type,
    keys: ['fontFamily', 'noteFontFamily', 'textSize', 'noteTextSize', 'lineHeight', 'letterSpacing'],
  },
  {
    id: 'layout',
    label: 'Spacing & Layout',
    icon: LayoutGrid,
    keys: ['spacing', 'cornerRadius', 'noteWidth', 'outlineIndent'],
  },
  {
    id: 'notes',
    label: 'Notes & Editing',
    icon: NotebookPen,
    keys: ['newNoteView', 'noteView'],
  },
  {
    id: 'canvas',
    label: 'Canvas & Visuals',
    icon: Eye,
    keys: ['canvasGrid', 'gridSize', 'edgeWidth', 'highContrast', 'reduceMotion'],
  },
  {
    id: 'theme',
    label: 'Theme & Accent',
    icon: Palette,
    keys: ['accentOverride'],
  },
]);

const QUICK_THEME_IDS = ['dark', 'light', 'sepia', 'nord', 'dracula', 'tokyo-night'];

function formatLetterSpacing(value) {
  if (Math.abs(value) < 0.0005) return 'Normal';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}em`;
}

function formatSpacingLabel(value) {
  if (value <= 90) return `Compact · ${value}%`;
  if (value >= 115) return `Spacious · ${value}%`;
  return `${value}%`;
}

function formatRadiusLabel(value) {
  if (value === 0) return 'Sharp · 0%';
  if (value <= 60) return `Crisp · ${value}%`;
  if (value >= 130) return `Soft · ${value}%`;
  return `${value}%`;
}

function SliderControl({
  id,
  label,
  description,
  value,
  defaultValue,
  min,
  max,
  step,
  formatValue,
  lowLabel,
  midLabel,
  highLabel,
  disabled = false,
  onChange,
}) {
  const modified = value !== defaultValue;
  const percent = ((value - min) / (max - min)) * 100;
  const nudge = (delta) => {
    const precision = (String(step).split('.')[1] || '').length;
    const next = Math.min(max, Math.max(min, Number((value + delta).toFixed(precision))));
    onChange(next);
  };

  return (
    <div className={`ui-setting-control${disabled ? ' disabled' : ''}`}>
      <div className="ui-setting-head">
        <div className="ui-setting-label-group">
          <label htmlFor={id}>{label}</label>
          {description && <p className="ui-setting-desc">{description}</p>}
        </div>
        <div className="ui-setting-value-group">
          <span className={`ui-value-badge${modified ? ' modified' : ''}`}>{formatValue(value)}</span>
          {modified && !disabled && (
            <button
              type="button"
              className="ui-knob-reset"
              aria-label={`Reset ${label.toLowerCase()} to default`}
              title="Reset to default"
              onClick={() => onChange(defaultValue)}
            >
              <RotateCcw size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div className="ui-slider-row">
        <button
          type="button"
          className="ui-step-btn"
          aria-label={`Decrease ${label.toLowerCase()}`}
          disabled={disabled || value <= min}
          onClick={() => nudge(-step)}
        >
          <Minus size={13} aria-hidden="true" />
        </button>
        <input
          id={id}
          type="range"
          className="ui-range-input"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={formatValue(value)}
          style={{ '--slider-fill': `${percent}%` }}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <button
          type="button"
          className="ui-step-btn"
          aria-label={`Increase ${label.toLowerCase()}`}
          disabled={disabled || value >= max}
          onClick={() => nudge(step)}
        >
          <Plus size={13} aria-hidden="true" />
        </button>
      </div>
      {(lowLabel || midLabel || highLabel) && (
        <div className="ui-slider-ticks" aria-hidden="true">
          <span>{lowLabel}</span>
          <span>{midLabel}</span>
          <span>{highLabel}</span>
        </div>
      )}
    </div>
  );
}

function SwitchControl({ id, label, description, checked, onChange }) {
  return (
    <div className="ui-switch-row">
      <div className="ui-setting-label-group">
        <label htmlFor={id}>{label}</label>
        {description && <p className="ui-setting-desc">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        className={`ui-switch-btn${checked ? ' on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="ui-switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

function ChoiceControl({ id, label, description, options, value, onChange }) {
  return (
    <div className="ui-setting-block">
      <div className="ui-setting-label-group">
        <span className="ui-block-title" id={id}>{label}</span>
        <p className="ui-setting-desc">{description}</p>
      </div>
      <div className={`ui-segmented-group${options.length === 2 ? ' two' : ''}`} role="group" aria-labelledby={id}>
        {options.map((option) => (
          <button key={option.id} type="button" aria-pressed={value === option.id} title={option.description} onClick={() => onChange(option.id)}>
            {option.name}
          </button>
        ))}
      </div>
      <p className="ui-setting-desc">{options.find((option) => option.id === value)?.description}.</p>
    </div>
  );
}

function LivePreview({ settings }) {
  return (
    <aside className="ui-settings-preview" aria-label="Live preview">
      <div className="ui-preview-heading">
        <Sparkles size={14} aria-hidden="true" />
        <span>Live preview</span>
      </div>

      {/* Mind map mini preview */}
      <div className="ui-preview-card">
        <div className="ui-preview-caption">Mind map</div>
        <div className={`ui-preview-canvas grid-${settings.canvasGrid}`} style={{
          backgroundSize: `${Math.max(12, Math.round(settings.gridSize * 0.72))}px ${Math.max(12, Math.round(settings.gridSize * 0.72))}px`,
        }}>
          <svg className="ui-preview-edges" viewBox="0 0 240 100" aria-hidden="true">
            <path
              d="M 88 50 C 115 50, 115 28, 138 28"
              fill="none"
              stroke="var(--edge-trunk)"
              strokeWidth={settings.edgeWidth * 1.2}
              strokeLinecap="round"
            />
            <path
              d="M 88 50 C 115 50, 115 72, 138 72"
              fill="none"
              stroke="var(--edge-default)"
              strokeWidth={settings.edgeWidth}
              strokeLinecap="round"
            />
          </svg>
          <div className="ui-preview-node root">Roadmap</div>
          <div className="ui-preview-node branch top">Design</div>
          <div className="ui-preview-node branch bottom">Reading</div>
        </div>
      </div>

      {/* Notes mini preview */}
      <div className="ui-preview-card">
        <div className="ui-preview-caption">Notes &amp; reading</div>
        <div className="ui-preview-note">
          <div className="ui-preview-note-title">Weekly synthesis</div>
          <p className="ui-preview-note-body">
            Clear typography and comfortable spacing make long notes and <code>[[linked ideas]]</code> effortless to scan.
          </p>
          <blockquote className="ui-preview-note-quote">
            Good tools stay quiet until you need them.
          </blockquote>
        </div>
      </div>

      {/* Tree indentation mini preview */}
      <div className="ui-preview-card">
        <div className="ui-preview-caption">Notes tree</div>
        <div className="ui-preview-outline">
          <div className="ui-preview-outline-row active" style={{ '--preview-depth': 0 }}>
            <span className="ui-preview-dot" />
            <span>Core architecture</span>
          </div>
          <div className="ui-preview-outline-row" style={{ '--preview-depth': 1 }}>
            <span className="ui-preview-dot" />
            <span>Typography tokens</span>
          </div>
          <div className="ui-preview-outline-row" style={{ '--preview-depth': 2 }}>
            <span className="ui-preview-dot" />
            <span>Responsive spacing</span>
          </div>
        </div>
      </div>
    </aside>
  );
}

export default function UISettings({
  settings,
  onUpdate,
  onApplyPreset,
  onReset,
  preferenceSaved,
  theme,
  onSelectTheme,
  onOpenThemePicker,
  onClose,
}) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const bodyRef = useRef(null);
  const [activeSection, setActiveSection] = useState('typography');
  useDialogFocus(true, dialogRef, onClose, closeRef);

  const modifiedTotal = countModifiedUiSettings(settings);
  const isDefault = isDefaultUiSettings(settings);
  const currentPreset = activePresetId(settings);
  const adjustedPreset = adjustedPresetId(settings);
  const currentSectionMeta = SECTIONS.find((section) => section.id === activeSection) || SECTIONS[0];
  const currentSectionModified = countModifiedUiSettings(settings, currentSectionMeta.keys);
  const quickThemes = QUICK_THEME_IDS.map((id) => THEMES.find((item) => item.id === id)).filter(Boolean);

  const switchSection = (sectionId) => {
    setActiveSection(sectionId);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  return createPortal(
    <div
      className="ui-settings-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="ui-settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ui-settings-title"
        aria-describedby="ui-settings-description"
        ref={dialogRef}
        tabIndex={-1}
      >
        <header className="ui-settings-header">
          <div className="ui-settings-heading">
            <SlidersHorizontal size={22} aria-hidden="true" />
            <div>
              <h2 id="ui-settings-title">Display &amp; UI settings</h2>
              <p id="ui-settings-description">
                Customize text size, fonts, spacing, canvas visuals, and how notes open. Every change is saved immediately.
              </p>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="ui-settings-close"
            aria-label="Close display and UI settings"
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <div className="ui-settings-presets-bar">
          <span className="ui-presets-label">Presets</span>
          <div className="ui-presets-list" role="group" aria-label="Look and feel presets">
            {UI_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="ui-preset-pill"
                aria-pressed={currentPreset === preset.id || adjustedPreset === preset.id}
                title={adjustedPreset === preset.id ? `${preset.description}. Choose it again to undo your adjustments.` : preset.description}
                onClick={() => onApplyPreset(preset.id)}
              >
                {preset.name}{adjustedPreset === preset.id && <span className="ui-preset-adjusted"> · adjusted</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="ui-settings-shell">
          <nav className="ui-settings-nav" aria-label="Display settings categories">
            {SECTIONS.map((section) => {
              const Icon = section.icon;
              const changedCount = countModifiedUiSettings(settings, section.keys);
              return (
                <button
                  key={section.id}
                  type="button"
                  className="ui-settings-nav-item"
                  aria-current={activeSection === section.id ? 'page' : undefined}
                  onClick={() => switchSection(section.id)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{section.label}</span>
                  {changedCount > 0 && (
                    <span className="ui-nav-badge" aria-label={`${changedCount} customized`}>
                      {changedCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="ui-settings-content" ref={bodyRef}>
            <div className="ui-section-header">
              <h3>{currentSectionMeta.label}</h3>
              {currentSectionModified > 0 && (
                <button
                  type="button"
                  className="ui-section-reset"
                  onClick={() => onReset(currentSectionMeta.keys)}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>Reset section</span>
                </button>
              )}
            </div>

            {activeSection === 'typography' && (
              <div className="ui-section-stack">
                <div className="ui-setting-block">
                  <div className="ui-setting-head">
                    <div className="ui-setting-label-group">
                      <span className="ui-block-title" id="ui-font-family-label">Interface font</span>
                      <p className="ui-setting-desc">Applies to mind map cards, toolbars, and panels.</p>
                    </div>
                  </div>
                  <div className="ui-font-grid" role="group" aria-labelledby="ui-font-family-label">
                    {FONT_FAMILIES.map((font) => (
                      <button
                        key={font.id}
                        type="button"
                        className="ui-font-card"
                        aria-pressed={settings.fontFamily === font.id}
                        onClick={() => onUpdate({ fontFamily: font.id })}
                      >
                        <span className="ui-font-specimen" style={{ fontFamily: font.stack }} aria-hidden="true">Aa</span>
                        <span className="ui-font-meta">
                          <strong>{font.name}</strong>
                          <span>{font.description}</span>
                        </span>
                        {settings.fontFamily === font.id && <Check size={15} className="ui-font-check" aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ui-setting-block">
                  <div className="ui-setting-head">
                    <div className="ui-setting-label-group">
                      <span className="ui-block-title" id="ui-note-font-label">Notes &amp; reading font</span>
                      <p className="ui-setting-desc">Choose a dedicated typeface for long-form Markdown notes and descriptions.</p>
                    </div>
                  </div>
                  <div className="ui-segmented-group" role="group" aria-labelledby="ui-note-font-label">
                    {NOTE_FONT_FAMILIES.map((font) => (
                      <button
                        key={font.id}
                        type="button"
                        aria-pressed={settings.noteFontFamily === font.id}
                        style={font.stack !== 'inherit' ? { fontFamily: font.stack } : undefined}
                        onClick={() => onUpdate({ noteFontFamily: font.id })}
                      >
                        {font.name}
                      </button>
                    ))}
                  </div>
                </div>

                <SliderControl
                  id="ui-text-size"
                  label="Text size"
                  description="Scales labels on mind map cards and idea details."
                  value={settings.textSize}
                  defaultValue={DEFAULT_UI_SETTINGS.textSize}
                  min={UI_SETTING_LIMITS.textSize.min}
                  max={UI_SETTING_LIMITS.textSize.max}
                  step={UI_SETTING_LIMITS.textSize.step}
                  formatValue={(v) => `${v}%`}
                  lowLabel="85%"
                  midLabel="100%"
                  highLabel="130%"
                  onChange={(textSize) => onUpdate({ textSize })}
                />

                <SliderControl
                  id="ui-note-text-size"
                  label="Notes text size"
                  description="Base font size for Markdown notes in Live preview, Source, and Reading."
                  value={settings.noteTextSize}
                  defaultValue={DEFAULT_UI_SETTINGS.noteTextSize}
                  min={UI_SETTING_LIMITS.noteTextSize.min}
                  max={UI_SETTING_LIMITS.noteTextSize.max}
                  step={UI_SETTING_LIMITS.noteTextSize.step}
                  formatValue={(v) => `${v}px`}
                  lowLabel="13px"
                  midLabel="15.5px"
                  highLabel="22px"
                  onChange={(noteTextSize) => onUpdate({ noteTextSize })}
                />

                <SliderControl
                  id="ui-line-height"
                  label="Line height"
                  description="Vertical breathing room between lines of text across notes and cards."
                  value={settings.lineHeight}
                  defaultValue={DEFAULT_UI_SETTINGS.lineHeight}
                  min={UI_SETTING_LIMITS.lineHeight.min}
                  max={UI_SETTING_LIMITS.lineHeight.max}
                  step={UI_SETTING_LIMITS.lineHeight.step}
                  formatValue={(v) => v.toFixed(2)}
                  lowLabel="Tight"
                  midLabel="Default"
                  highLabel="Relaxed"
                  onChange={(lineHeight) => onUpdate({ lineHeight })}
                />

                <SliderControl
                  id="ui-letter-spacing"
                  label="Letter spacing"
                  description="Adjust tracking between characters for sharper scanning or easier reading."
                  value={settings.letterSpacing}
                  defaultValue={DEFAULT_UI_SETTINGS.letterSpacing}
                  min={UI_SETTING_LIMITS.letterSpacing.min}
                  max={UI_SETTING_LIMITS.letterSpacing.max}
                  step={UI_SETTING_LIMITS.letterSpacing.step}
                  formatValue={formatLetterSpacing}
                  lowLabel="Tight"
                  midLabel="Normal"
                  highLabel="Wide"
                  onChange={(letterSpacing) => onUpdate({ letterSpacing })}
                />
              </div>
            )}

            {activeSection === 'layout' && (
              <div className="ui-section-stack">
                <SliderControl
                  id="ui-spacing"
                  label="Spacing & density"
                  description="Controls padding and rhythm on cards, panels, and note blocks."
                  value={settings.spacing}
                  defaultValue={DEFAULT_UI_SETTINGS.spacing}
                  min={UI_SETTING_LIMITS.spacing.min}
                  max={UI_SETTING_LIMITS.spacing.max}
                  step={UI_SETTING_LIMITS.spacing.step}
                  formatValue={formatSpacingLabel}
                  lowLabel="Compact"
                  midLabel="Standard"
                  highLabel="Spacious"
                  onChange={(spacing) => onUpdate({ spacing })}
                />

                <SliderControl
                  id="ui-corner-radius"
                  label="Corner roundness"
                  description="Adjust the roundness of mind map cards, drawers, dialogs, and controls."
                  value={settings.cornerRadius}
                  defaultValue={DEFAULT_UI_SETTINGS.cornerRadius}
                  min={UI_SETTING_LIMITS.cornerRadius.min}
                  max={UI_SETTING_LIMITS.cornerRadius.max}
                  step={UI_SETTING_LIMITS.cornerRadius.step}
                  formatValue={formatRadiusLabel}
                  lowLabel="Sharp"
                  midLabel="Default"
                  highLabel="Soft"
                  onChange={(cornerRadius) => onUpdate({ cornerRadius })}
                />

                <SliderControl
                  id="ui-note-width"
                  label="Notes reading width"
                  description="Maximum line measure for the centered column in Notes."
                  value={settings.noteWidth}
                  defaultValue={DEFAULT_UI_SETTINGS.noteWidth}
                  min={UI_SETTING_LIMITS.noteWidth.min}
                  max={UI_SETTING_LIMITS.noteWidth.max}
                  step={UI_SETTING_LIMITS.noteWidth.step}
                  formatValue={(v) => `${v}px`}
                  lowLabel="Narrow"
                  midLabel="760px"
                  highLabel="Wide"
                  onChange={(noteWidth) => onUpdate({ noteWidth })}
                />

                <SliderControl
                  id="ui-outline-indent"
                  label="Notes tree indentation"
                  description="Horizontal step per nested level in the Notes folder tree."
                  value={settings.outlineIndent}
                  defaultValue={DEFAULT_UI_SETTINGS.outlineIndent}
                  min={UI_SETTING_LIMITS.outlineIndent.min}
                  max={UI_SETTING_LIMITS.outlineIndent.max}
                  step={UI_SETTING_LIMITS.outlineIndent.step}
                  formatValue={(v) => `${v}px`}
                  lowLabel="8px"
                  midLabel="10px"
                  highLabel="28px"
                  onChange={(outlineIndent) => onUpdate({ outlineIndent })}
                />
              </div>
            )}

            {activeSection === 'notes' && (
              <div className="ui-section-stack">
                <ChoiceControl
                  id="ui-new-note-view"
                  label="New and empty notes open in"
                  description="Notes and ideas without any text yet. Ctrl/⌘+E and double-click also switch from Reading to this view."
                  options={NEW_NOTE_VIEWS}
                  value={settings.newNoteView}
                  onChange={(newNoteView) => onUpdate({ newNoteView })}
                />
                <ChoiceControl
                  id="ui-note-view"
                  label="Notes with text open in"
                  description="Applies to Notes and to idea details, from the next note you open."
                  options={NOTE_VIEWS}
                  value={settings.noteView}
                  onChange={(noteView) => onUpdate({ noteView })}
                />
              </div>
            )}

            {activeSection === 'canvas' && (
              <div className="ui-section-stack">
                <div className="ui-setting-block">
                  <div className="ui-setting-head">
                    <div className="ui-setting-label-group">
                      <span className="ui-block-title" id="ui-canvas-grid-label">Canvas background</span>
                      <p className="ui-setting-desc">Choose the pattern behind your mind map.</p>
                    </div>
                  </div>
                  <div className="ui-grid-style-picker" role="group" aria-labelledby="ui-canvas-grid-label">
                    {CANVAS_GRIDS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className="ui-grid-style-card"
                        aria-pressed={settings.canvasGrid === option.id}
                        onClick={() => onUpdate({ canvasGrid: option.id })}
                      >
                        <span className={`ui-grid-swatch swatch-${option.id}`} aria-hidden="true" />
                        <strong>{option.name}</strong>
                        <span>{option.description}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <SliderControl
                  id="ui-grid-size"
                  label="Grid spacing"
                  description={settings.canvasGrid === 'none'
                    ? 'Select Dots or Grid above to adjust pattern spacing.'
                    : 'Distance between dots or grid lines on the canvas.'}
                  value={settings.gridSize}
                  defaultValue={DEFAULT_UI_SETTINGS.gridSize}
                  min={UI_SETTING_LIMITS.gridSize.min}
                  max={UI_SETTING_LIMITS.gridSize.max}
                  step={UI_SETTING_LIMITS.gridSize.step}
                  formatValue={(v) => `${v}px`}
                  lowLabel="Dense"
                  midLabel="Default"
                  highLabel="Wide"
                  disabled={settings.canvasGrid === 'none'}
                  onChange={(gridSize) => onUpdate({ gridSize })}
                />

                <SliderControl
                  id="ui-edge-width"
                  label="Connection thickness"
                  description="Stroke weight for hierarchy trunks, branches, and cross-links."
                  value={settings.edgeWidth}
                  defaultValue={DEFAULT_UI_SETTINGS.edgeWidth}
                  min={UI_SETTING_LIMITS.edgeWidth.min}
                  max={UI_SETTING_LIMITS.edgeWidth.max}
                  step={UI_SETTING_LIMITS.edgeWidth.step}
                  formatValue={(v) => `${v}px`}
                  lowLabel="Fine"
                  midLabel="2px"
                  highLabel="Bold"
                  onChange={(edgeWidth) => onUpdate({ edgeWidth })}
                />

                <div className="ui-toggles-group">
                  <SwitchControl
                    id="ui-high-contrast"
                    label="Higher border contrast"
                    description="Strengthens borders on cards, panels, popovers, and keyboard focus rings."
                    checked={settings.highContrast}
                    onChange={(highContrast) => onUpdate({ highContrast })}
                  />

                  <SwitchControl
                    id="ui-reduce-motion"
                    label="Reduce motion"
                    description="Disables UI transitions and pulse animations across the workspace."
                    checked={settings.reduceMotion}
                    onChange={(reduceMotion) => onUpdate({ reduceMotion })}
                  />
                </div>
              </div>
            )}

            {activeSection === 'theme' && (
              <div className="ui-section-stack">
                {theme && (
                  <div className="ui-setting-block">
                    <div className="ui-setting-head">
                      <div className="ui-setting-label-group">
                        <span className="ui-block-title">Color theme</span>
                        <p className="ui-setting-desc">
                          Active palette: <strong>{theme.name}</strong> ({theme.category}).
                        </p>
                      </div>
                      {onOpenThemePicker && (
                        <button
                          type="button"
                          className="ui-browse-themes-btn"
                          onClick={onOpenThemePicker}
                        >
                          <Palette size={14} aria-hidden="true" />
                          <span>Browse all {THEMES.length} themes</span>
                        </button>
                      )}
                    </div>
                    {onSelectTheme && (
                      <div className="ui-quick-themes" role="group" aria-label="Quick color themes">
                        {quickThemes.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="ui-quick-theme-card"
                            aria-pressed={theme.id === item.id}
                            onClick={() => onSelectTheme(item.id)}
                          >
                            <span
                              className="ui-quick-theme-swatch"
                              aria-hidden="true"
                              style={{
                                background: item.tokens['--bg-canvas'],
                                borderColor: item.tokens['--border-strong'],
                              }}
                            >
                              <i style={{ background: item.tokens['--bg-surface'] }} />
                              <i style={{ background: item.tokens['--accent-primary'] }} />
                            </span>
                            <span className="ui-quick-theme-name">
                              {item.mode === 'light' ? <Sun size={12} aria-hidden="true" /> : <Moon size={12} aria-hidden="true" />}
                              <span>{item.name}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="ui-setting-block">
                  <div className="ui-setting-head">
                    <div className="ui-setting-label-group">
                      <span className="ui-block-title" id="ui-accent-label">Accent color</span>
                      <p className="ui-setting-desc">
                        Keep the theme&apos;s built-in accent or override highlights, links, and focus rings.
                      </p>
                    </div>
                  </div>
                  <div className="ui-accent-grid" role="group" aria-labelledby="ui-accent-label">
                    {ACCENT_OVERRIDES.map((accent) => {
                      const active = settings.accentOverride === accent.id;
                      const dotColor = accent.swatch
                        ? (theme?.mode === 'light' ? accent.light.accent : accent.dark.accent)
                        : theme?.tokens?.['--accent-primary'];
                      return (
                        <button
                          key={accent.id}
                          type="button"
                          className="ui-accent-option"
                          aria-pressed={active}
                          onClick={() => onUpdate({ accentOverride: accent.id })}
                        >
                          <span className="ui-accent-dot" style={{ background: dotColor }} aria-hidden="true">
                            {active && <Check size={12} aria-hidden="true" />}
                          </span>
                          <span>{accent.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          <LivePreview settings={settings} />
        </div>

        <footer className="ui-settings-footer">
          <div className="ui-settings-status">
            <p aria-live="polite">
              {isDefault
                ? 'Using default display settings'
                : `${modifiedTotal} custom ${modifiedTotal === 1 ? 'setting' : 'settings'} active`}
            </p>
            <p className="ui-settings-storage-note" role={preferenceSaved ? undefined : 'status'}>
              {preferenceSaved
                ? 'Saved in this browser. Applies to all projects.'
                : 'Applied for this visit. Your browser could not save this preference.'}
            </p>
          </div>
          <div className="ui-settings-footer-actions">
            <button
              type="button"
              className="ui-settings-reset-all"
              disabled={isDefault}
              onClick={() => onReset()}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Reset to defaults</span>
            </button>
            <button type="button" className="ui-settings-done" onClick={onClose}>
              Done
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body
  );
}
