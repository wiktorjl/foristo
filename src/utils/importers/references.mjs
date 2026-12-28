import { formatAssetLink } from '../../../shared/assetLinks.mjs';
import { embeddedImage } from './topics.mjs';
import { markdownImage, markdownLink } from './richText.mjs';

// What links, images and attachments of other apps point at: a file inside the
// document, a web page, another topic, or something only the original computer has.

const baseName = (path) => path.split('/').at(-1) || path;

/**
 * locate(address) returns { key, name, size, read } for an address inside the
 * document and null for others; topicId(address) the topic a link leads to.
 */
export function createReferences({ files, report, locate = () => null, topicId = () => null }) {
  const embed = (address, name) => {
    const file = locate(address);
    return file && files.add(file.key, { ...file, name: name || file.name });
  };
  return {
    /** Markdown for an image inside notes. */
    noteImage: (idea) => (src, alt) => {
      const address = String(src || '').trim();
      const inside = embed(address);
      if (inside) return markdownImage(formatAssetLink(inside), alt);
      const written = embeddedImage(files, address, alt || 'image');
      if (written) return markdownImage(written, alt);
      if (/^https?:/i.test(address)) {
        report.add('picture-link', idea);
        return markdownImage(address.replace(/[\s()]/g, (char) => encodeURIComponent(char).replace('(', '%28').replace(')', '%29')), alt);
      }
      report.add('file-missing', idea, alt || baseName(address).slice(0, 200));
      return `*(${alt || baseName(address).slice(0, 200) || 'image'}: not imported)*`;
    },
    /** Shows a file of the document as the topic's image. */
    addImage(topic, address, alt = '') {
      const id = embed(address);
      if (id) { topic.files.push({ id, alt: alt || topic.title, image: true }); return; }
      const written = embeddedImage(files, address, topic.title || 'image');
      if (written) topic.files.push({ id: written.slice('turbo-asset://'.length), alt: alt || topic.title, image: true });
      else if (/^https?:/i.test(address)) { report.add('picture-link', topic.title); topic.notes.push(markdownImage(address, alt)); }
      else { report.add('file-missing', topic.title, baseName(address).slice(0, 200)); topic.details.push(['Image', address.slice(0, 2000)]); }
    },
    /** A link on the topic: becomes an attachment, a connection, or a link in its notes. */
    addLink(topic, address, text = '') {
      const href = String(address || '').trim();
      if (!href) return;
      const id = embed(href, /\.\w{1,8}$/.test(text || topic.title) ? text || topic.title : '');
      if (id) { topic.files.push({ id, name: text }); return; }
      const target = topicId(href);
      if (target) { topic.links.push({ target, label: '' }); return; }
      const link = /^(?:https?|mailto):/i.test(href) && markdownLink(href, text);
      if (link) { topic.notes.push(link); return; }
      report.add('file-link', topic.title);
      topic.details.push(['Link', text && text !== href ? `${text} (${href})` : href]);
    }
  };
}
