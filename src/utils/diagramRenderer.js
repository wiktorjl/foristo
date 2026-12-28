import mermaid from 'mermaid';

// Loaded with the first diagram. Strict mode sanitizes the drawing and turns
// off click handlers, links to scripts and HTML in labels.
let nextId = 1;

export async function renderDiagram(source) {
  const style = getComputedStyle(document.body);
  const color = (name) => style.getPropertyValue(name).trim();
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false, theme: 'base',
    fontFamily: style.fontFamily,
    themeVariables: {
      darkMode: document.documentElement.style.colorScheme === 'dark',
      background: color('--bg-surface'),
      primaryColor: color('--bg-surface-hover'),
      primaryTextColor: color('--text-primary'),
      primaryBorderColor: color('--accent-primary'),
      secondaryColor: color('--bg-surface'),
      tertiaryColor: color('--bg-canvas'),
      lineColor: color('--text-secondary'),
      textColor: color('--text-primary')
    }
  });
  return (await mermaid.render(`md-diagram-${nextId++}`, source)).svg;
}
