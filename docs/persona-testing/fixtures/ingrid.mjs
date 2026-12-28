#!/usr/bin/env node
/* global process, console, Buffer */
// Builds Ingrid's Freeplane archive and the manifest she keeps beside it.
// Usage: node ingrid.mjs <output-folder>
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2];
if (!outDir) {
  console.error('Usage: node ingrid.mjs <output-folder>');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261125);

const firstNames = [
  'Astrid', 'Bjørn', 'Camilla', 'Dag', 'Eirik', 'Freya', 'Gunnar', 'Hanne', 'Ingrid', 'Jonas',
  'Kari', 'Lars', 'Maja', 'Nils', 'Oda', 'Pål', 'Rune', 'Sigrid', 'Tore', 'Ulrik',
  'Vera', 'Yngve', 'Åse', 'Øyvind', 'Alistair', 'Bridget', 'Callum', 'Doreen', 'Ewan', 'Fiona',
  'Graeme', 'Hazel', 'Iain', 'Jean', 'Kenneth', 'Lorna', 'Malcolm', 'Niamh', 'Owen', 'Priya',
  'Quentin', 'Rhona', 'Stuart', 'Tamsin', 'Una', 'Victor', 'Wendy', 'Yusuf', 'Zara', 'Sindre',
  'Marte', 'Henrik'
];
const surnames = [
  'Aas', 'Bakke', 'Berg', 'Dahl', 'Eide', 'Fjeld', 'Gundersen', 'Haugen', 'Iversen', 'Johansen',
  'Karlsen', 'Larsen', 'Moen', 'Nilsen', 'Olsen', 'Pedersen', 'Rasmussen', 'Solberg', 'Strand', 'Tangen',
  'Vold', 'Waaler', 'Ødegård', 'Åsen', 'Abbott', 'Blair', 'Cameron', 'Douglas', 'Elliot', 'Fraser',
  'Grant', 'Hughes', 'Irvine', 'Jardine', 'Kerr', 'Lamont', 'MacLeod', 'Murray', 'Napier', 'Ogilvie',
  'Paterson', 'Quinn', 'Ritchie', 'Stewart', 'Thomson', 'Urquhart', 'Wallace', 'Young', 'Aune', 'Berge',
  'Christensen', 'Dale', 'Engen', 'Foss', 'Grieg', 'Holm', 'Isaksen', 'Jensen', 'Kvam', 'Lie',
  'Myhre', 'Nordby', 'Opdal', 'Paulsen', 'Rød', 'Sandvik', 'Tveit', 'Ueland', 'Vik', 'Wold',
  'Øyen', 'Aardal', 'Bø', 'Eik', 'Førde', 'Gjerd', 'Hovland', 'Jørgensen', 'Kleppe', 'Lund'
];
const companyPrefixes = [
  'North', 'Sea', 'Fjord', 'Kestrel', 'Harbour', 'Tide', 'Storm', 'Bergen', 'Aberdeen', 'Caledonia',
  'Nordic', 'Atlantic', 'Coastal', 'Highland', 'Salt', 'Iron', 'Oak', 'Crown', 'Meridian', 'Vanguard',
  'Silver', 'Granite', 'Boreal', 'Polar', 'Anchor', 'Beacon', 'Cedar', 'Dune', 'Firth', 'Gale'
];
const companySectors = [
  'Shipping', 'Marine', 'Logistics', 'Cold Storage', 'Seafood', 'Energy', 'Offshore', 'Property',
  'Holdings', 'Capital', 'Trading', 'Fisheries', 'Towage', 'Terminals', 'Insurance', 'Media',
  'Press', 'Publishing', 'Consulting', 'Engineering', 'Freight', 'Ports', 'Estates', 'Ventures'
];
const companySuffixes = ['Ltd', 'AS', 'ASA', 'LLP', 'Group', 'Partners', 'Holdings'];

const sourceTypes = [
  'Email', 'Letter', 'Memo', 'Note', 'Call record', 'Invoice', 'Receipt', 'Report', 'Minutes',
  'Draft', 'Statement', 'Order', 'Transcript', 'Photograph', 'Map', 'Filing', 'Press clipping', 'Registry extract'
];
const sourceSubjects = [
  'Harbourline', 'Kestrel', 'Tidewater', 'Northsea', 'board minutes', 'cold-storage sale', 'vessel sale',
  'share transfer', 'court order', 'regulatory review', 'insurance claim', 'counsel correspondence',
  'whistleblower letter', 'company search', 'port records', 'filing fee', 'hearing bundle', 'witness statement'
];
const filingTypes = [
  'Companies House filing', 'Court filing', 'Regulatory decision', 'Registry extract',
  'Charge filing', 'Insolvency notice', 'Licence application', 'Planning application'
];
const timelineEvents = [
  'board meeting', 'filing lodged', 'court hearing', 'letter posted', 'call with source',
  'asset transfer approved', 'regulatory decision', 'company incorporated', 'charge registered',
  'witness statement filed', 'hearing listed', 'settlement talks', 'document received',
  'search completed', 'draft minutes circulated', 'courier delivery', 'source interview', 'claim issued',
  'order served', 'archive checked'
];
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const formatDate = (date) => `${date.getUTCDate()} ${monthNames[date.getUTCMonth()]} ${date.getUTCFullYear()}`;

const usedLabels = new Set();
const nodes = [];
const byLabel = new Map();

function addNode(label, parent, opts = {}) {
  if (usedLabels.has(label) && !opts.allowDuplicate) throw new Error(`Duplicate label: ${label}`);
  usedLabels.add(label);
  const node = {
    id: `ID_${nodes.length + 1}`,
    label,
    parent,
    children: [],
    folded: opts.folded ?? false,
    note: null,
    details: null,
    attrs: [],
    link: null,
    icon: null,
    bookmark: false,
    styleRef: null,
    arrowLinks: []
  };
  if (parent) parent.children.push(node);
  nodes.push(node);
  if (!byLabel.has(label)) byLabel.set(label, node);
  return node;
}

function mustGet(label) {
  const node = byLabel.get(label);
  if (!node) throw new Error(`Missing node: ${label}`);
  return node;
}

let personCounter = 0;
function nextPerson() {
  while (true) {
    const i = personCounter++;
    const first = firstNames[i % firstNames.length];
    const last = surnames[Math.floor(i / firstNames.length) % surnames.length];
    const label = `${first} ${last}`;
    if (!usedLabels.has(label)) return label;
  }
}

let companyCounter = 0;
function nextCompany() {
  while (true) {
    const i = companyCounter++;
    const prefix = companyPrefixes[i % companyPrefixes.length];
    const sector = companySectors[Math.floor(i / companyPrefixes.length) % companySectors.length];
    const suffix = companySuffixes[Math.floor(i / (companyPrefixes.length * companySectors.length)) % companySuffixes.length];
    const label = `${prefix} ${sector} ${suffix}`;
    if (!usedLabels.has(label)) return label;
  }
}

let caseCounter = 0;
function nextCase() {
  while (true) {
    const i = caseCounter++;
    const plaintiff = surnames[i % surnames.length];
    const prefix = companyPrefixes[Math.floor(i / surnames.length) % companyPrefixes.length];
    const sector = companySectors[Math.floor(i / (surnames.length * companyPrefixes.length)) % companySectors.length];
    const label = `${plaintiff} v. ${prefix} ${sector}`;
    if (!usedLabels.has(label)) return label;
  }
}

function makeSourceGen(years) {
  let k = 0;
  return () => {
    while (true) {
      const i = k++;
      const year = years[i % years.length];
      const dayIndex = Math.floor(i / years.length) % 365;
      const date = new Date(Date.UTC(year, 0, 1 + dayIndex));
      const type = sourceTypes[i % sourceTypes.length];
      const subject = sourceSubjects[Math.floor(i / sourceTypes.length) % sourceSubjects.length];
      const label = `${type} — ${subject}, ${formatDate(date)}`;
      if (!usedLabels.has(label)) return label;
    }
  };
}

function makeFilingGen(years) {
  let k = 0;
  return () => {
    while (true) {
      const i = k++;
      const year = years[i % years.length];
      const dayIndex = Math.floor(i / years.length) % 365;
      const date = new Date(Date.UTC(year, 0, 1 + dayIndex));
      const type = filingTypes[i % filingTypes.length];
      const prefix = companyPrefixes[Math.floor(i / filingTypes.length) % companyPrefixes.length];
      const sector = companySectors[Math.floor(i / (filingTypes.length * companyPrefixes.length)) % companySectors.length];
      const label = `${type}: ${prefix} ${sector}, ${formatDate(date)}`;
      if (!usedLabels.has(label)) return label;
    }
  };
}

function makeTimelineGen(years) {
  let k = 0;
  return () => {
    while (true) {
      const i = k++;
      const year = years[i % years.length];
      const dayIndex = Math.floor(i / years.length) % 365;
      const date = new Date(Date.UTC(year, 0, 1 + dayIndex));
      const event = timelineEvents[Math.floor(i / years.length) % timelineEvents.length];
      const label = `${formatDate(date)} — ${event}`;
      if (!usedLabels.has(label)) return label;
    }
  };
}

function addGroupWithLeaves(label, parent, leafCount, gen, specific = []) {
  const group = addNode(label, parent, { folded: true, allowDuplicate: true });
  for (const item of specific) addNode(item, group);
  for (let i = specific.length; i < leafCount; i++) {
    if (!gen) throw new Error(`No generator for ${label}`);
    addNode(gen(), group);
  }
  return group;
}

// --- The archive's shape ---------------------------------------------------

const root = addNode('Solheim Archive — North Sea Investigations', null, { folded: false });

const people = addNode('People', root, { folded: true });
const shippingExec = addNode('Shipping executives', people, { folded: true });
addGroupWithLeaves('Bergen', shippingExec, 109, nextPerson, ['Marit Vold']);
addGroupWithLeaves('Oslo', shippingExec, 89, nextPerson);
addGroupWithLeaves('London', shippingExec, 59, nextPerson);
addGroupWithLeaves('Aberdeen', shippingExec, 38, nextPerson);
addGroupWithLeaves('Politicians & regulators', people, 219, nextPerson);
addGroupWithLeaves('Lawyers & judges', people, 199, nextPerson);
addGroupWithLeaves('Whistleblowers', people, 119, nextPerson);
addGroupWithLeaves('Journalists & editors', people, 159, nextPerson);
addGroupWithLeaves('Witnesses', people, 259, nextPerson);
addGroupWithLeaves('Consultants', people, 179, nextPerson);
addGroupWithLeaves('Other contacts', people, 158, nextPerson);

const companies = addNode('Companies', root, { folded: true });
const shippingFreight = addNode('Shipping & freight', companies, { folded: true });
addGroupWithLeaves('Coastal shipping', shippingFreight, 119, nextCompany, ['Harbourline Logistics Ltd']);
addGroupWithLeaves('Tankers & bulk', shippingFreight, 99, nextCompany);
addGroupWithLeaves('Ports & agents', shippingFreight, 98, nextCompany);
const propertyCold = addNode('Property & cold storage', companies, { folded: true });
addGroupWithLeaves('Cold storage', propertyCold, 99, nextCompany, ['Tidewater Cold Storage AS']);
addGroupWithLeaves('Commercial property', propertyCold, 89, nextCompany);
addGroupWithLeaves('Fish processing', propertyCold, 68, nextCompany);
addGroupWithLeaves('Energy & offshore', companies, 239, nextCompany);
addGroupWithLeaves('Finance & holding', companies, 199, nextCompany, ['Kestrel Marine Holdings']);
addGroupWithLeaves('Media & publishing', companies, 178, nextCompany);

const cases = addNode('Court cases', root, { folded: true });
addGroupWithLeaves('2024', cases, 219, nextCase, ['Northsea Trawlers v. Kestrel Marine']);
addGroupWithLeaves('2023', cases, 179, nextCase);
addGroupWithLeaves('2022', cases, 159, nextCase);
addGroupWithLeaves('2021', cases, 129, nextCase);
addGroupWithLeaves('2020 and earlier', cases, 108, nextCase);

const sources = addNode('Sources', root, { folded: true });
const sources2024 = addNode('2024', sources, { folded: true, allowDuplicate: true });
addGroupWithLeaves('Whistleblower correspondence', sources2024, 8, null, [
  'Letter from A. Lindqvist, 12 Mar 2024',
  'Letter from A. Lindqvist, 2 Apr 2024',
  'Memo on Harbourline board meeting, 14 Mar 2024',
  'Envelope scan note, 12 Mar 2024',
  'Phone note, 19 Mar 2024',
  'Follow-up note, 28 Mar 2024',
  'Courier receipt, 4 Apr 2024',
  'Handwritten annotation, 9 Apr 2024'
]);
addGroupWithLeaves('Harbourline correspondence', sources2024, 5, null, [
  'Email from Harbourline counsel, 3 May 2024',
  'Letter from Harbourline company secretary, 17 Jun 2024',
  'Email from Harbourline counsel, 21 Aug 2024',
  'Note of call with Harbourline counsel, 4 Sep 2024',
  'Letter from Harbourline insurers, 12 Oct 2024'
]);
const sourceGen2024 = makeSourceGen([2024]);
const sourceGen2023 = makeSourceGen([2023]);
const sourceGen2022 = makeSourceGen([2022]);
const sourceGen2021 = makeSourceGen([2021]);
const sourceGenOlder = makeSourceGen([2015, 2016, 2017, 2018, 2019, 2020]);
addGroupWithLeaves('Court filings & orders', sources2024, 69, sourceGen2024);
addGroupWithLeaves('Company records', sources2024, 59, sourceGen2024);
addGroupWithLeaves('Interviews & calls', sources2024, 54, sourceGen2024);
addGroupWithLeaves('Press & public records', sources2024, 58, sourceGen2024);
addGroupWithLeaves('2023', sources, 219, sourceGen2023);
addGroupWithLeaves('2022', sources, 179, sourceGen2022);
addGroupWithLeaves('2021', sources, 159, sourceGen2021);
addGroupWithLeaves('2020 and earlier', sources, 178, sourceGenOlder);

const filings = addNode('Filings', root, { folded: true });
const filingGen2024 = makeFilingGen([2024]);
addGroupWithLeaves('Court filings', filings, 299, filingGen2024, ['Court order: Northsea Trawlers v. Kestrel Marine, 2 May 2024']);
addGroupWithLeaves('Company registry', filings, 259, filingGen2024, ['Companies House filing: Harbourline Logistics Ltd, 14 Mar 2024']);
addGroupWithLeaves('Regulatory decisions', filings, 238, filingGen2024);

const timeline = addNode('Timeline', root, { folded: true });
const timelineGen2024 = makeTimelineGen([2024]);
const timelineGen2023 = makeTimelineGen([2023]);
const timelineGen2022 = makeTimelineGen([2022]);
const timelineGen2021 = makeTimelineGen([2021]);
const timelineGenOlder = makeTimelineGen([2015, 2016, 2017, 2018, 2019, 2020]);
addGroupWithLeaves('2024', timeline, 179, timelineGen2024, ['14 Mar 2024 — Harbourline board approves cold-storage sale']);
addGroupWithLeaves('2023', timeline, 139, timelineGen2023);
addGroupWithLeaves('2022', timeline, 119, timelineGen2022);
addGroupWithLeaves('2021', timeline, 89, timelineGen2021);
addGroupWithLeaves('2020 and earlier', timeline, 67, timelineGenOlder);

// --- Notes, details, attributes, links, marks ------------------------------

const subtreeNodes = (node) => {
  const list = [];
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    list.push(current);
    stack.push(...current.children);
  }
  return list;
};
const whistleblowerSubtree = new Set(subtreeNodes(mustGet('Whistleblower correspondence')));

const specificNotes = {
  'Solheim Archive — North Sea Investigations':
    'Started in Freeplane, January 2017. One map for the North Sea investigations. Do not merge with the 2019–2021 working file.',
  'Marit Vold':
    'Born 1968, Bergen. CFO of Kestrel Marine Holdings 2015–2022; director of Harbourline Logistics Ltd from 2022. Resigned from Kestrel on 14 March 2024.',
  'Harbourline Logistics Ltd':
    'Registered in Aberdeen, company no. SC447192. Coastal shipping and cold storage. Board approved sale of cold-storage assets to Tidewater Cold Storage AS on 14 March 2024.',
  'Tidewater Cold Storage AS':
    'Registered in Bergen, org. no. 918 442 771. Cold storage terminals at Ålesund and Bergen. Bought Harbourline\'s cold-storage arm in 2024.',
  'Kestrel Marine Holdings':
    'Holding company for the Kestrel group. 34% shareholder in Harbourline Logistics Ltd. Marit Vold was a director until March 2024.',
  'Northsea Trawlers v. Kestrel Marine':
    'Case no. 24-0441. Northsea Trawlers alleges misrepresentation over the 2021 vessel sale. Hearing listed for 2 May 2024.',
  'Memo on Harbourline board meeting, 14 Mar 2024':
    'States that the cold-storage sale was approved before the board minutes were circulated. Contradicts the filed minutes.',
  'Letter from A. Lindqvist, 12 Mar 2024':
    'Posted from Bergen; envelope postmarked 11 March. Original held in safe.',
  'Letter from A. Lindqvist, 2 Apr 2024':
    'Second letter. Refers to the 14 March board meeting and to a courier receipt.',
  'Courier receipt, 4 Apr 2024':
    'Courier receipt no. 4471-B. Collected from Bergen, delivered to Aberdeen.',
  'Companies House filing: Harbourline Logistics Ltd, 14 Mar 2024':
    'Filing of charge over cold-storage assets. Signed by M. Vold for the company.',
  'Court order: Northsea Trawlers v. Kestrel Marine, 2 May 2024':
    'Freezing order over Kestrel Marine Holdings\' shares in Harbourline Logistics Ltd.',
  '14 Mar 2024 — Harbourline board approves cold-storage sale':
    'Board resolution 2024-03-14/4. Vold voted in favour.',
  'Whistleblower correspondence':
    'Letters and memos from A. Lindqvist, March–April 2024. Keep separate from Harbourline correspondence.',
  'Harbourline correspondence':
    'Old correspondence file. Superseded by the 2024 whistleblower letters.'
};
for (const [label, text] of Object.entries(specificNotes)) mustGet(label).note = text;

function pickEvenly(count, predicate) {
  const candidates = nodes.filter(predicate);
  if (candidates.length < count) throw new Error(`Only ${candidates.length} candidates for ${count} picks`);
  const picked = [];
  const chosen = new Set();
  const step = candidates.length / count;
  for (let i = 0; i < count; i++) {
    let index = Math.floor(i * step + step / 2) % candidates.length;
    while (chosen.has(index)) index = (index + 1) % candidates.length;
    chosen.add(index);
    picked.push(candidates[index]);
  }
  return picked;
}

const generatedNoteTexts = [
  'Checked against the 2024 register. No change.',
  'Source: interview notes, 14 May 2024. Corroborated by two documents.',
  'Cross-checked with the court file. Dates agree.',
  'Original held in the archive box; scan made 2 June 2024.',
  'Follow-up call scheduled for the week of 20 May 2024.',
  'Name appears in the 2023 annual report. Role to confirm.',
  'Copy received from the source; second copy requested.',
  'Cross-reference the timeline entry for 14 March 2024.',
  'No public record found; keep as unverified.',
  'Flagged for review before publication.',
  'Extract from the company search, downloaded 7 July 2024.',
  'Hearing date confirmed by the court clerk.',
  'Compare with the Harbourline correspondence file.',
  'Note the spelling variation in the 2021 filing.',
  'Do not publish until the second source confirms.'
];
const generatedNoteNodes = pickEvenly(465, (node) => !node.note && !whistleblowerSubtree.has(node));
generatedNoteNodes.forEach((node, index) => {
  node.note = generatedNoteTexts[index % generatedNoteTexts.length];
});

const detailTexts = [
  'Last checked: 25 Nov 2026',
  'Review status: open',
  'Archive box: B-14',
  'Scan quality: good',
  'Cross-check: pending',
  'Priority: check before publication',
  'Last checked: 18 Oct 2026',
  'Archive box: C-03'
];
const pickedDetailNodes = pickEvenly(60, (node) => !node.note && !whistleblowerSubtree.has(node));
pickedDetailNodes.forEach((node, index) => {
  node.details = detailTexts[index % detailTexts.length];
});

const specificFileLinks = {
  'Envelope scan note, 12 Mar 2024': 'file:/home/ingrid/archive/scans/lindqvist-envelope-2024-03-12.pdf',
  'Companies House filing: Harbourline Logistics Ltd, 14 Mar 2024': 'file:/home/ingrid/archive/filings/harbourline-charge-2024-03-14.pdf'
};
for (const [label, href] of Object.entries(specificFileLinks)) mustGet(label).link = href;
const generatedFileLinkNodes = pickEvenly(10, (node) => !node.link && !whistleblowerSubtree.has(node));
generatedFileLinkNodes.forEach((node, index) => {
  node.link = `file:/home/ingrid/archive/scans/scan-${String(index + 1).padStart(3, '0')}.pdf`;
});
const fileLinkNodes = new Set(nodes.filter((node) => node.link?.startsWith('file:')));

const specificAttributes = {
  'Marit Vold': [['Role', 'Director'], ['Born', '1968'], ['Nationality', 'Norwegian']],
  'Harbourline Logistics Ltd': [['Company number', 'SC447192'], ['Jurisdiction', 'Scotland']],
  'Tidewater Cold Storage AS': [['Org number', '918 442 771'], ['Jurisdiction', 'Norway']],
  'Kestrel Marine Holdings': [['Company number', 'SC398811'], ['Jurisdiction', 'Scotland']],
  'Northsea Trawlers v. Kestrel Marine': [['Case number', '24-0441'], ['Court', 'Court of Session']]
};
const keyAttributeLabels = new Set(Object.keys(specificAttributes));
for (const [label, attrs] of Object.entries(specificAttributes)) mustGet(label).attrs = attrs;
const generatedAttributeNodes = pickEvenly(235, (node) => !keyAttributeLabels.has(node.label) && !fileLinkNodes.has(node) && !whistleblowerSubtree.has(node));
const attributeNames = ['Role', 'Born', 'Nationality', 'Jurisdiction', 'Status', 'Checked', 'Source type', 'Reference', 'Location', 'Date'];
const attributeValues = ['Director', '1968', 'Norwegian', 'Scotland', 'Open', '25 Nov 2026', 'Letter', 'REF-2024-014', 'Bergen', '14 Mar 2024', 'Partner', '1975', 'British', 'Norway', 'Closed', '12 Oct 2026', 'Memo', 'REF-2023-088', 'Aberdeen', '2 May 2024'];
generatedAttributeNodes.forEach((node, index) => {
  const first = index % attributeNames.length;
  const value = attributeValues[index % attributeValues.length];
  node.attrs.push([attributeNames[first], value]);
  if (index < 54) {
    const second = (index + 5) % attributeNames.length;
    node.attrs.push([attributeNames[second], attributeValues[(index + 7) % attributeValues.length]]);
  }
});

const specificWebLinks = {
  'Northsea Trawlers v. Kestrel Marine': 'https://www.scotcourts.gov.uk/case/24-0441',
  'Court order: Northsea Trawlers v. Kestrel Marine, 2 May 2024': 'https://www.scotcourts.gov.uk/orders/24-0441-0502',
  'Harbourline Logistics Ltd': 'https://find-and-update.company-information.service.gov.uk/company/SC447192',
  'Tidewater Cold Storage AS': 'https://brreg.no/en/entities/918442771',
  'Kestrel Marine Holdings': 'https://find-and-update.company-information.service.gov.uk/company/SC398811'
};
for (const [label, href] of Object.entries(specificWebLinks)) mustGet(label).link = href;
const generatedWebLinkNodes = pickEvenly(20, (node) => !node.link && !whistleblowerSubtree.has(node));
generatedWebLinkNodes.forEach((node, index) => {
  node.link = index % 2 === 0
    ? `https://www.scotcourts.gov.uk/search-judgments/ref-${String(index + 1).padStart(3, '0')}`
    : `https://www.regjeringen.no/en/dokumenter/ref-${String(index + 1).padStart(3, '0')}`;
});

const bookmarkLabels = [
  'Marit Vold',
  'Harbourline Logistics Ltd',
  'Tidewater Cold Storage AS',
  'Kestrel Marine Holdings',
  'Northsea Trawlers v. Kestrel Marine',
  'Memo on Harbourline board meeting, 14 Mar 2024',
  'Whistleblower correspondence',
  'Harbourline correspondence',
  'Companies House filing: Harbourline Logistics Ltd, 14 Mar 2024',
  'Court order: Northsea Trawlers v. Kestrel Marine, 2 May 2024',
  '14 Mar 2024 — Harbourline board approves cold-storage sale',
  'Letter from A. Lindqvist, 12 Mar 2024',
  'Letter from A. Lindqvist, 2 Apr 2024',
  'Courier receipt, 4 Apr 2024',
  'Envelope scan note, 12 Mar 2024'
];
for (const label of bookmarkLabels) mustGet(label).bookmark = true;
const bookmarkNodes = new Set(bookmarkLabels.map(mustGet));
const attachIconNodes = pickEvenly(10, (node) => !bookmarkNodes.has(node) && !whistleblowerSubtree.has(node));
for (const node of attachIconNodes) node.icon = 'attach';

for (const label of bookmarkLabels) mustGet(label).styleRef = 'Key';
const extraStyleNodes = pickEvenly(25, (node) => !node.styleRef && !whistleblowerSubtree.has(node));
for (const node of extraStyleNodes) node.styleRef = 'Key';

const specificLinks = [
  ['Marit Vold', 'Harbourline Logistics Ltd', 'director of'],
  ['Marit Vold', 'Kestrel Marine Holdings', 'former director of'],
  ['Marit Vold', 'Northsea Trawlers v. Kestrel Marine', 'named in'],
  ['Marit Vold', 'Companies House filing: Harbourline Logistics Ltd, 14 Mar 2024', 'signed'],
  ['Marit Vold', 'Tidewater Cold Storage AS', 'consultant to'],
  ['Kestrel Marine Holdings', 'Marit Vold', 'appointed'],
  ['14 Mar 2024 — Harbourline board approves cold-storage sale', 'Marit Vold', 'records vote of'],
  ['Memo on Harbourline board meeting, 14 Mar 2024', 'Harbourline Logistics Ltd', 'contradicts'],
  ['Court order: Northsea Trawlers v. Kestrel Marine, 2 May 2024', 'Kestrel Marine Holdings', 'freezes assets of'],
  ['Companies House filing: Harbourline Logistics Ltd, 14 Mar 2024', 'Harbourline Logistics Ltd', 'registers charge over'],
  ['Kestrel Marine Holdings', 'Harbourline Logistics Ltd', 'owns 34% of'],
  ['Harbourline Logistics Ltd', 'Northsea Trawlers v. Kestrel Marine', 'third party in'],
  ['Letter from A. Lindqvist, 12 Mar 2024', 'Marit Vold', 'names'],
  ['Harbourline correspondence', 'Harbourline Logistics Ltd', 'concerns'],
  ['Tidewater Cold Storage AS', 'Kestrel Marine Holdings', 'shares a director with']
];
const specificLinkNodes = new Set();
const usedPairs = new Set();
const pairKey = (a, b) => `${a.id}->${b.id}`;
for (const [sourceLabel, targetLabel, label] of specificLinks) {
  const source = mustGet(sourceLabel);
  const target = mustGet(targetLabel);
  if (source === target) throw new Error(`Self link: ${sourceLabel}`);
  source.arrowLinks.push({ target, label, color: '#000000' });
  specificLinkNodes.add(source);
  specificLinkNodes.add(target);
  usedPairs.add(pairKey(source, target));
  usedPairs.add(pairKey(target, source));
}

const linkLabels = [
  'director of', 'sold to', 'contradicts', 'funded', 'advised', 'represented', 'witness in',
  'documents', 'regulator of', 'shareholder in', 'supplier to', 'lender to', 'source for',
  'reported on', 'named in', 'signed', 'filed', 'paid', 'appointed', 'resigned from',
  'owns', 'subsidiary of', 'board member of', 'corresponded with', 'contradicts'
];
const eligibleForLinks = nodes.filter((node) => node !== root && !specificLinkNodes.has(node));
const generatedLinks = [];
let attempts = 0;
while (generatedLinks.length < 165) {
  if (++attempts > 100000) throw new Error('Could not generate enough links');
  const source = eligibleForLinks[Math.floor(rand() * eligibleForLinks.length)];
  const target = eligibleForLinks[Math.floor(rand() * eligibleForLinks.length)];
  if (source === target) continue;
  if (usedPairs.has(pairKey(source, target)) || usedPairs.has(pairKey(target, source))) continue;
  const label = linkLabels[Math.floor(rand() * linkLabels.length)];
  const color = generatedLinks.length < 6 ? '#336699' : '#000000';
  source.arrowLinks.push({ target, label, color });
  usedPairs.add(pairKey(source, target));
  usedPairs.add(pairKey(target, source));
  generatedLinks.push({ source, target, label, color });
}

// --- Checks against the manifest -------------------------------------------

const countSubtree = (node) => 1 + node.children.reduce((sum, child) => sum + countSubtree(child), 0);
const branchCounts = {
  People: countSubtree(people),
  Companies: countSubtree(companies),
  'Court cases': countSubtree(cases),
  Sources: countSubtree(sources),
  Filings: countSubtree(filings),
  Timeline: countSubtree(timeline)
};
const noteNodes = nodes.filter((node) => node.note);
const detailNodes = nodes.filter((node) => node.details);
const noteOrDetailNodes = nodes.filter((node) => node.note || node.details);
const attributeNodes = nodes.filter((node) => node.attrs.length);
const attributeTotal = nodes.reduce((sum, node) => sum + node.attrs.length, 0);
const localFileLinks = nodes.filter((node) => node.link?.startsWith('file:'));
const webLinks = nodes.filter((node) => node.link?.startsWith('http'));
const starredNodes = nodes.filter((node) => node.bookmark);
const styleKeyNodes = nodes.filter((node) => node.styleRef === 'Key');
const attachNodes = nodes.filter((node) => node.icon === 'attach');
const allArrowLinks = nodes.flatMap((node) => node.arrowLinks.map((arrow) => ({ source: node, ...arrow })));
const blueLinks = allArrowLinks.filter((arrow) => arrow.color !== '#000000');
const foldedBranches = nodes.filter((node) => node.folded && node.children.length > 0);
const detailsNoticeIdeas = new Set([...attributeNodes, ...localFileLinks]);

const assert = (condition, message) => { if (!condition) throw new Error(message); };
assert(nodes.length === 6000, `Expected 6000 nodes, got ${nodes.length}`);
assert(branchCounts.People === 1600, `People: ${branchCounts.People}`);
assert(branchCounts.Companies === 1200, `Companies: ${branchCounts.Companies}`);
assert(branchCounts['Court cases'] === 800, `Court cases: ${branchCounts['Court cases']}`);
assert(branchCounts.Sources === 1000, `Sources: ${branchCounts.Sources}`);
assert(branchCounts.Filings === 800, `Filings: ${branchCounts.Filings}`);
assert(branchCounts.Timeline === 599, `Timeline: ${branchCounts.Timeline}`);
assert(noteNodes.length === 480, `Notes: ${noteNodes.length}`);
assert(detailNodes.length === 60, `Details: ${detailNodes.length}`);
assert(noteOrDetailNodes.length === 540, `Note or details: ${noteOrDetailNodes.length}`);
assert(attributeNodes.length === 240, `Attribute nodes: ${attributeNodes.length}`);
assert(attributeTotal === 300, `Attributes: ${attributeTotal}`);
assert(localFileLinks.length === 12, `Local file links: ${localFileLinks.length}`);
assert(webLinks.length === 25, `Web links: ${webLinks.length}`);
assert(starredNodes.length === 15, `Starred: ${starredNodes.length}`);
assert(styleKeyNodes.length === 40, `Style Key: ${styleKeyNodes.length}`);
assert(attachNodes.length === 10, `Attach icons: ${attachNodes.length}`);
assert(allArrowLinks.length === 180, `Arrow links: ${allArrowLinks.length}`);
assert(blueLinks.length === 6, `Blue links: ${blueLinks.length}`);
assert(allArrowLinks.every((arrow) => arrow.label && arrow.target), 'Unlabeled or missing link');
assert(allArrowLinks.every((arrow) => arrow.source !== arrow.target), 'Self link');
assert(foldedBranches.length === 53, `Folded: ${foldedBranches.length}`);
assert(detailsNoticeIdeas.size === 252, `Details notice ideas: ${detailsNoticeIdeas.size}`);
assert(!nodes.some((node) => node.attrs.length && node.link?.startsWith('file:')), 'Attribute and file link overlap');
assert(countSubtree(mustGet('Whistleblower correspondence')) === 9, 'Whistleblower branch size');
assert(countSubtree(mustGet('Harbourline correspondence')) === 6, 'Harbourline branch size');
const whistleblowerNodes = [];
(function collect(node) { whistleblowerNodes.push(node); node.children.forEach(collect); })(mustGet('Whistleblower correspondence'));
assert(whistleblowerNodes.filter((node) => node.note).length === 5, 'Whistleblower notes');
assert(whistleblowerNodes.reduce((sum, node) => sum + node.arrowLinks.length, 0) === 2, 'Whistleblower links');
const marit = mustGet('Marit Vold');
const maritConnections = allArrowLinks.filter((arrow) => arrow.source === marit || arrow.target === marit);
assert(maritConnections.length === 8, `Marit connections: ${maritConnections.length}`);
const harbourline = mustGet('Harbourline Logistics Ltd');
const tidewater = mustGet('Tidewater Cold Storage AS');
assert(!allArrowLinks.some((arrow) => (arrow.source === harbourline && arrow.target === tidewater) || (arrow.source === tidewater && arrow.target === harbourline)), 'Harbourline-Tidewater link already exists');

// --- Write the Freeplane file ----------------------------------------------

const esc = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

let arrowId = 0;
function nodeXml(node, depth) {
  const pad = '  '.repeat(depth);
  const attrs = [`TEXT="${esc(node.label)}"`, `ID="${node.id}"`];
  if (node === root) attrs.push('FOLDED="false"');
  else if (node.folded) attrs.push('FOLDED="true"');
  if (node.link) attrs.push(`LINK="${esc(node.link)}"`);
  if (node.styleRef) attrs.push(`STYLE_REF="${esc(node.styleRef)}"`);
  let xml = `${pad}<node ${attrs.join(' ')}>\n`;
  if (node === root) {
    xml += `${pad}  <hook NAME="MapStyle">\n`;
    xml += `${pad}    <properties fit_to_viewport="false"/>\n`;
    xml += `${pad}    <map_styles>\n`;
    xml += `${pad}      <stylenode LOCALIZED_TEXT="styles.root_node">\n`;
    xml += `${pad}        <stylenode LOCALIZED_TEXT="styles.user-defined">\n`;
    xml += `${pad}          <stylenode TEXT="Key" BACKGROUND_COLOR="#003366" COLOR="#ffffff" STYLE="oval">\n`;
    xml += `${pad}            <edge COLOR="#ff8800" DASH="CLOSE_DOTS"/>\n`;
    xml += `${pad}          </stylenode>\n`;
    xml += `${pad}        </stylenode>\n`;
    xml += `${pad}      </stylenode>\n`;
    xml += `${pad}    </map_styles>\n`;
    xml += `${pad}  </hook>\n`;
  }
  if (node.bookmark) xml += `${pad}  <icon BUILTIN="bookmark"/>\n`;
  if (node.icon) xml += `${pad}  <icon BUILTIN="${esc(node.icon)}"/>\n`;
  for (const [name, value] of node.attrs) xml += `${pad}  <attribute NAME="${esc(name)}" VALUE="${esc(value)}"/>\n`;
  if (node.note) xml += `${pad}  <richcontent TYPE="NOTE"><html><head/><body><p>${esc(node.note)}</p></body></html></richcontent>\n`;
  if (node.details) xml += `${pad}  <richcontent TYPE="DETAILS"><html><head/><body><p>${esc(node.details)}</p></body></html></richcontent>\n`;
  for (const arrow of node.arrowLinks) {
    arrowId += 1;
    xml += `${pad}  <arrowlink SHAPE="CUBIC_CURVE" COLOR="${arrow.color}" WIDTH="2" DESTINATION="${arrow.target.id}" MIDDLE_LABEL="${esc(arrow.label)}" STARTARROW="NONE" ENDARROW="DEFAULT" ID="Arrow_${arrowId}"/>\n`;
  }
  for (const child of node.children) xml += nodeXml(child, depth + 1);
  xml += `${pad}</node>\n`;
  return xml;
}

const mapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<map version="freeplane 1.11.5">\n<!--To view this file, download free mind mapping software Freeplane from https://www.freeplane.org -->\n<bookmarks/>\n${nodeXml(root, 0)}</map>\n`;
const mapPath = path.join(outDir, 'Solheim_Archive_2026.mm');
fs.writeFileSync(mapPath, mapXml, 'utf8');

const manifest = `Solheim Archive — North Sea Investigations
Freeplane source file: Solheim_Archive_2026.mm
Recorded 25 November 2026, before import.

WHAT IS IN THE FILE
Ideas (nodes), including the central idea: ${nodes.length.toLocaleString('en-US')}
Central idea: 1
Main branches: 6
  People: ${branchCounts.People.toLocaleString('en-US')}
  Companies: ${branchCounts.Companies.toLocaleString('en-US')}
  Court cases: ${branchCounts['Court cases'].toLocaleString('en-US')}
  Sources: ${branchCounts.Sources.toLocaleString('en-US')}
  Filings: ${branchCounts.Filings.toLocaleString('en-US')}
  Timeline: ${branchCounts.Timeline.toLocaleString('en-US')}

NOTES AND DETAILS
Note blocks (Freeplane NOTE): ${noteNodes.length}
Details blocks (Freeplane DETAILS): ${detailNodes.length}
Ideas with a note or details block: ${noteOrDetailNodes.length}
Attributes: ${attributeTotal} on ${attributeNodes.length} ideas
  Marit Vold: Role=Director, Born=1968, Nationality=Norwegian
  Harbourline Logistics Ltd: Company number=SC447192, Jurisdiction=Scotland
  Tidewater Cold Storage AS: Org number=918 442 771, Jurisdiction=Norway
  Kestrel Marine Holdings: Company number=SC398811, Jurisdiction=Scotland
  Northsea Trawlers v. Kestrel Marine: Case number=24-0441, Court=Court of Session
Local file links (file:/...): ${localFileLinks.length}
Web links (https://...): ${webLinks.length}
Starred ideas (bookmark icon): ${starredNodes.length}
Ideas using the named style "Key": ${styleKeyNodes.length}
Attach icons: ${attachNodes.length}

CONNECTIONS
Labeled arrow links: ${allArrowLinks.length}
  Default black: ${allArrowLinks.length - blueLinks.length}
  Blue (#336699): ${blueLinks.length}
  Unlabeled: 0
  Links to missing ideas: 0
  Self links: 0
Marit Vold has ${maritConnections.length} connections:
  Marit Vold -> Harbourline Logistics Ltd: "director of"
  Marit Vold -> Kestrel Marine Holdings: "former director of"
  Marit Vold -> Northsea Trawlers v. Kestrel Marine: "named in"
  Marit Vold -> Companies House filing: Harbourline Logistics Ltd, 14 Mar 2024: "signed"
  Marit Vold -> Tidewater Cold Storage AS: "consultant to"
  Kestrel Marine Holdings -> Marit Vold: "appointed"
  14 Mar 2024 — Harbourline board approves cold-storage sale -> Marit Vold: "records vote of"
  Letter from A. Lindqvist, 12 Mar 2024 -> Marit Vold: "names"

BRANCHES THAT START FOLDED
Folded branches (ideas with children, not counting the central idea): ${foldedBranches.length}

SPOT CHECKS
- Marit Vold is under People > Shipping executives > Bergen.
- Harbourline Logistics Ltd is under Companies > Shipping & freight > Coastal shipping.
- Tidewater Cold Storage AS is under Companies > Property & cold storage > Cold storage.
- Kestrel Marine Holdings is under Companies > Finance & holding.
- Northsea Trawlers v. Kestrel Marine is under Court cases > 2024.
- Whistleblower correspondence is under Sources > 2024 and holds 9 ideas (the branch and 8 letters/notes). It has 5 notes (the branch's own note plus 4 on its letters) and 2 arrow links: Memo on Harbourline board meeting, 14 Mar 2024 -> Harbourline Logistics Ltd ("contradicts"), and Letter from A. Lindqvist, 12 Mar 2024 -> Marit Vold ("names").
- Harbourline correspondence is under Sources > 2024 and holds 6 ideas (the branch and 5 letters/emails).
- The file has 6,000 ideas in total. If the import preview says 6,000 ideas, the count matches.
`;
const manifestPath = path.join(outDir, 'Solheim_Archive_manifest.txt');
fs.writeFileSync(manifestPath, manifest, 'utf8');

console.log(JSON.stringify({
  map: mapPath,
  manifest: manifestPath,
  bytes: Buffer.byteLength(mapXml),
  nodes: nodes.length,
  branches: branchCounts,
  notes: noteNodes.length,
  details: detailNodes.length,
  attributes: attributeTotal,
  attributeNodes: attributeNodes.length,
  localFileLinks: localFileLinks.length,
  webLinks: webLinks.length,
  starred: starredNodes.length,
  styleKey: styleKeyNodes.length,
  attachIcons: attachNodes.length,
  arrowLinks: allArrowLinks.length,
  blueLinks: blueLinks.length,
  folded: foldedBranches.length,
  detailsNoticeIdeas: detailsNoticeIdeas.size
}, null, 2));
