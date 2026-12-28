const { brand } = require('../shared/branding.mjs');

// Says what a file that is not OPML appears to be, from its first bytes, so a
// refused import can tell the person what they chose. null when it could be OPML.
const ZIP_ENTRIES = [
  [/^(?:content\.(?:json|xml)|metadata\.json|manifest\.json|META-INF\/manifest\.xml|Thumbnails\/|Revisions\/|resources\/)/, 'an Xmind file'],
  [/^(?:\[Content_Types\]\.xml|_rels\/|docProps\/|word\/|xl\/|ppt\/)/, 'an Office document']
];

function describeFile(bytes) {
  if (bytes.subarray(0, 4).toString('latin1') === 'PK\x03\x04') {
    // A zip entry's name follows its 30-byte header.
    const name = bytes.subarray(30, 30 + bytes.readUInt16LE(26)).toString('utf8');
    return ZIP_ENTRIES.find(([pattern]) => pattern.test(name))?.[1] ?? 'a zip archive';
  }
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'a PDF';
  if (/^\x89PNG|^\xff\xd8\xff|^GIF8|^RIFF/.test(bytes.subarray(0, 4).toString('latin1'))) return 'an image';
  if (/^(?:\xff\xfe|\xfe\xff)/.test(bytes.subarray(0, 2).toString('latin1'))) return `text in UTF-16 encoding. ${brand.name} needs UTF-8`;
  if (bytes.subarray(0, 512).includes(0)) return 'not a text file';
  const start = bytes.subarray(0, 4096).toString('utf8').replace(/^\ufeff/, '').trimStart();
  if (!start) return 'empty';
  if (start.startsWith('<')) return null;
  return /^(?:\{\s*["}]|\[\s*[{"\]])/.test(start) ? 'a JSON file' : 'plain text or Markdown';
}

// The same for an XML document, from its first element.
const ROOT_ELEMENTS = { map: 'a FreeMind or Freeplane map', html: 'a web page', svg: 'an SVG image', rss: 'an RSS feed', feed: 'an Atom feed' };
const describeRoot = (name) => Object.hasOwn(ROOT_ELEMENTS, name.toLowerCase()) ? ROOT_ELEMENTS[name.toLowerCase()] : `an XML file of another kind (<${name.slice(0, 40)}>)`;

module.exports = { describeFile, describeRoot };
