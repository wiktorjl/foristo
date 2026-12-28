import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, GitCommit, Link2, Plus, Sparkles, Star } from 'lucide-react';
import { MAX_RELATIONSHIP_LABEL_LENGTH } from '../../shared/formatting.mjs';
import { isComposing } from '../utils/composition.mjs';

// The Links tab: add a child idea, and go to the ideas connected to this one
// (connections from nodeConnections.mjs) as well as Markdown [[links]] and backlinks.
export default function NodeConnectionsPanel({
  node,
  connections,
  outgoingWikiLinks = [],
  backlinks = [],
  onAddChildNode,
  onCreateLinkedIdea,
  onFocusNode,
  onUpdateEdge,
  hiddenLinkCount = 0,
  onDrawNoteLinks
}) {
  const [quickChildText, setQuickChildText] = useState('');
  const { parents, children, crossLinks, count } = connections;
  const markdownLinksCount = outgoingWikiLinks.length + backlinks.length;

  const handleQuickChildSubmit = (e) => {
    e.preventDefault();
    const text = quickChildText.trim();
    if (!text) return;
    onAddChildNode(node.id, text, false);
    setQuickChildText('');
  };

  return <>
    <div className="detail-field-group">
      <span className="detail-label">
        <Sparkles size={13} />
        <span>Add a child idea</span>
      </span>
      <form
        onSubmit={handleQuickChildSubmit}
        className="detail-quick-child-form"
      >
        <input
          type="text"
          placeholder="Write a new child idea…"
          aria-label={`New child idea for ${node.label}`}
          maxLength={512}
          value={quickChildText}
          onChange={(e) => setQuickChildText(e.target.value)}
        />
        <button
          type="submit"
          className="btn-primary-sm"
          title="Add child node"
        >
          <Plus size={14} />
          <span>Add</span>
        </button>
      </form>
    </div>
    <div className="detail-field-group">
      <span className="detail-label">
        <GitCommit size={13} />
        <span>
          Connected ideas ({count})
        </span>
      </span>

      <div className="connected-nodes-list">
        {parents.map((p) => (
          <button
            key={`p_${p.id}`}
            type="button"
            className="connected-node-chip parent"
            onClick={() => onFocusNode(p.id, true)}
          >
            <span className="rel-tag">PARENT</span>
            <span className="rel-label">{p.label}</span>
            <ArrowUpRight size={13} />
          </button>
        ))}

        {children.map((c) => (
          <button
            key={`c_${c.id}`}
            type="button"
            className="connected-node-chip child"
            onClick={() => onFocusNode(c.id, true)}
          >
            <span className="rel-tag">CHILD</span>
            <span className="rel-label">{c.label}</span>
            {c.is_starred ? (
              <Star size={12} className="star-gold" fill="currentColor" />
            ) : null}
            <ArrowUpRight size={13} />
          </button>
        ))}

        {crossLinks.map((link) => (
          <div key={link.edge.id} className="cross-link-details">
            <button type="button" className="connected-node-chip"
              onClick={() => onFocusNode(link.node.id, true)}>
              <span className="rel-tag">{link.outgoing ? 'CROSS-LINK TO' : 'CROSS-LINK FROM'}</span>
              <span className="rel-label">{link.node.label}</span>
              <ArrowUpRight size={13} />
            </button>
            <CrossLinkLabelEditor edge={link.edge} linkedNode={link.node} onUpdateEdge={onUpdateEdge} />
          </div>
        ))}

        {count === 0 && (
          <div className="empty-connections-note">
            No connected ideas yet. Use Quick Add above to create a branch.
          </div>
        )}
      </div>
    </div>

    {markdownLinksCount > 0 && (
      <div className="detail-field-group">
        <span className="detail-label">
          <Link2 size={13} />
          <span>Links in notes ({markdownLinksCount})</span>
        </span>
        <div className="connected-nodes-list">
          {outgoingWikiLinks.map(({ link, id, title, exists }) => (
            <button
              key={`wiki_out_${id || link.target}`}
              type="button"
              className="connected-node-chip"
              onClick={() => (exists ? onFocusNode(id, true) : onCreateLinkedIdea?.(link.target))}
            >
              <span className="rel-tag">{exists ? 'LINKS TO' : 'CREATE'}</span>
              <span className="rel-label">{title}</span>
              <ArrowUpRight size={13} />
            </button>
          ))}
          {backlinks.map((item) => (
            <button
              key={`wiki_in_${item.id}`}
              type="button"
              className="connected-node-chip"
              onClick={() => onFocusNode(item.id, true)}
            >
              <span className="rel-tag">LINKED FROM</span>
              <span className="rel-label">{item.title}{item.headings.length > 0 && <small> to {item.headings.join(', ')}</small>}</span>
              <ArrowUpRight size={13} />
            </button>
          ))}
        </div>
        {hiddenLinkCount > 0 && <button type="button" className="btn-secondary-sm draw-links" onClick={onDrawNoteLinks}>
          Draw {hiddenLinkCount === 1 ? 'the link' : `${hiddenLinkCount} links`} of this note on the map</button>}
      </div>
    )}
  </>;
}

function CrossLinkLabelEditor({ edge, linkedNode, onUpdateEdge }) {
  const [draft, setDraft] = useState(edge.label || '');
  const canceled = useRef(false);
  useEffect(() => setDraft(edge.label || ''), [edge.label]);
  return <div className="relationship-label-field" data-escape-scope>
    <label htmlFor={`cross-link-label-${edge.id}`}>Relationship with {linkedNode.label}</label>
    <input id={`cross-link-label-${edge.id}`} type="text" value={draft}
      maxLength={MAX_RELATIONSHIP_LABEL_LENGTH} placeholder="Add an optional label…"
      aria-describedby={`cross-link-help-${edge.id}`}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (!canceled.current && draft.trim() !== (edge.label || '')) onUpdateEdge(edge.id, draft.trim());
        canceled.current = false;
      }}
      onKeyDown={(event) => {
        if (isComposing(event)) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation();
          if (event.key === 'Escape') { canceled.current = true; setDraft(edge.label || ''); }
          event.currentTarget.blur();
        }
      }} />
    <span id={`cross-link-help-${edge.id}`} className="relationship-label-help">Enter or leave the field to save · Escape to cancel</span>
  </div>;
}
