/* global process, console, Buffer */
// Builds last year's conference map for Renée, the planner:
//   node docs/persona-testing/fixtures/renee.mjs <output folder>
// Writes harborline-summit-2026.mmap: a MindManager archive with 60 topics,
// notes, task information, one image and one attachment.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { zipFile } from '../../../tests/helpers/zipFile.mjs';

const outDir = process.argv[2];
if (!outDir) {
  console.error('usage: node renee.mjs <output folder>');
  process.exit(2);
}

const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = (lines) => lines.map((line) => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));

let serial = 0;
const topics = [];
function T(title, options = {}, children = []) {
  serial += 1;
  const node = { id: `t${serial}==`, title, ...options, children };
  topics.push(node);
  return node;
}

// options: notes (markdown lines), task { percent, due, people, priority, start?, hours? }, image, attachment, link, style
const task = ({ percent, due, people, priority = 2, start, hours }) => ({
  percent, due, people, priority, start, hours
});

const cateringNote = [
  'Caterer: **Maison Bontemps**.',
  'Contract signed 20 February 2026. 420 covers, 2 lunches, 4 coffee breaks.',
  'Menu tasting 12 March 2026. Deposit €9,400 paid.'
];

const venue = T('Venue', { style: { fill: 'ffd5e8ff', line: 'ff336699' }, bold: true }, [
  T('Hall contract & deposit', { notes: [
    'Option held until 15 January 2026; contract signed 3 February 2026.',
    'Hall hire total €52,000 + VAT, deposit €18,000 (30%). Contact: Hélène Marchal, venue sales.'
  ] }, [
    T('Confirm venue holding dates', { task: task({ percent: 100, due: '2026-01-16', people: ['Nadia Haddad'], priority: 1 }) }),
    T('Signed contract scan', {
      task: task({ percent: 100, due: '2026-02-03', people: ['Nadia Haddad'], priority: 2 }),
      notes: ['Signed copy kept in the shared drive; original sent to Atelier Fournier by courier.']
    })
  ]),
  T('Main hall AV setup', {
    image: 'mmarch://bin/floorplan.bin',
    link: { url: 'https://palais-lumiere.example/floorplan', title: 'Venue floor plan' },
    notes: [
      'AV contractor: Rhône Scène. Screen 9m × 4m, stage 12m × 5m, 4 lapel mics + 2 handheld.',
      'Load-in Monday 11 May 2026 from 14:00. Rigging plan attached to the floor plan.'
    ]
  }, [
    T('Request AV quote', { task: task({ percent: 50, due: '2026-02-10', people: ['Nadia Haddad'], priority: 2, hours: 3 }) }),
    T('Screen & staging spec', { task: task({ percent: 50, due: '2026-02-27', people: ['Marc Delacroix'], priority: 2 }) }),
    T('Microphone inventory', { notes: ['4 lapel, 2 handheld, 2 spares. Radio frequencies registered with the venue.'] })
  ]),
  T('Breakout rooms', {}, [
    T('Room A — workshops', { notes: ['Cabaret layout for 60. Flipchart, projector and 2 handheld mics.'] }),
    T('Room B — panels', { notes: ['Theatre layout for 90. Panel table for 4, 2 lapel mics.'] })
  ]),
  T('Accessibility & signage', {
    task: task({ percent: 0, due: '2026-04-24', people: ['Nadia Haddad'], priority: 2 }),
    notes: ['Step-free access from Quai Perrache. Hearing loop in the main hall. 6 roll-up signs at registration.']
  }),
  T('WiFi & power', { notes: ['Venue WiFi: 2 VLANs, 500 devices. Dedicated 16A line for the registration desk.'] }),
  T('Insurance certificate', { notes: ['Public liability certificate received 8 April 2026; valid to 31 December 2026.'] })
]);

const speakers = T('Speakers', { style: { fill: 'ffede4ff', line: 'ff7c3aed' }, bold: true }, [
  T('Keynote — Dr. Amara Osei', {
    notes: [
      "Keynote: 'Grid Storage at Scale', Tuesday 12 May 2026, 10:00–10:45.",
      'Fee €9,500 + travel. Confirmed 20 March 2026.'
    ]
  }, [
    T('Confirm keynote fee', { task: task({ percent: 50, due: '2026-03-20', people: ['Sophie Marchand'], priority: 1, hours: 2 }) })
  ]),
  T('Opening panel', {}, [
    T('Moderator — Jonas Lindqvist', { task: task({ percent: 100, due: '2026-03-13', people: ['Sophie Marchand'], priority: 2 }) }),
    T('Panelist shortlist', { notes: ['1. Claire Vasseur (Tidewater Energy)\n2. Idris Bell (Solstice Batteries)\n3. Mina Sato (Nordic Grid Lab)'] })
  ]),
  T('Workshop leaders', {}, [
    T('Priya Raman', { task: task({ percent: 100, due: '2026-03-27', people: ['Sophie Marchand'], priority: 2 }), notes: ['Workshop: Storage procurement, Wednesday 13 May 2026, 11:15.'] }),
    T('Tomás Ferreira', { notes: ['Workshop: Grid connection queues, Wednesday 13 May 2026, 14:00.'] })
  ]),
  T('Speaker dinner', {
    task: task({ percent: 0, due: '2026-05-05', people: ['Aïcha Benali'], priority: 2 }),
    notes: ['Restaurant Le Cercle, 14 covers, Tuesday 12 May 2026, 19:30.']
  }),
  T('Call for papers', { notes: ['Opened 12 January 2026, closed 27 February 2026. 68 proposals received.'] }),
  T('Draft speaker invitation', { task: task({ percent: 0, due: '2026-01-30', people: ['Sophie Marchand'], priority: 2, hours: 4 }) })
]);

const catering = T('Catering', { style: { fill: 'ffddf5e6', line: 'ff2f9e6e' }, bold: true }, [
  T('Sign caterer contract', {
    task: task({ percent: 100, due: '2026-02-20', people: ['Aïcha Benali'], priority: 1 }),
    attachment: 'mmarch://bin/caterer-contract-2026.bin',
    notes: cateringNote
  }, [
    T('Caterer shortlist notes', { notes: ['Maison Bontemps (chosen), Lumen Traiteur, Comptoir des Halles. Scores out of 5: 4.6, 4.1, 3.7.'] })
  ]),
  T('Day 1 lunch', { notes: ['Buffet in the foyer, 12:30–13:45. 420 covers, incl. 38 vegetarian, 12 vegan.'] }, [
    T('Vegetarian count', { task: task({ percent: 0, due: '2026-04-28', people: ['Aïcha Benali'], priority: 2 }) })
  ]),
  T('Day 2 lunch', {}, [
    T('Allergen list', { notes: ['14 nut allergies, 6 gluten-free, 4 dairy-free. Labels printed per dish.'] })
  ]),
  T('Send catering brief', { task: task({ percent: 100, due: '2026-03-06', people: ['Aïcha Benali'], priority: 2, hours: 3 }) }),
  T('Coffee breaks', { notes: ['Four breaks over two days, 10:45 and 15:30. Two bars in the foyer.'] }),
  T('Evening reception', {
    task: task({ percent: 50, due: '2026-04-30', people: ['Aïcha Benali'], priority: 2 }),
    notes: ['Rooftop terrace, 18:30–21:00. Bar + canapés, 350 guests. Wet-weather plan: Salon Bleu.']
  }, [
    T('Bar & canapés menu', { notes: ['6 canapés per guest, 2 signature drinks, 1 alcohol-free option.'] })
  ]),
  T('Dietary labels', { notes: ['Colour-coded cards: green vegetarian, yellow gluten-free, red allergens.'] })
]);

const travel = T('Travel', { style: { fill: 'fffef3c7', line: 'ffb7791f' }, bold: true }, [
  T('Keynote flights', {
    task: task({ percent: 100, due: '2026-04-02', people: ['Marc Delacroix'], priority: 2 }),
    notes: ['Dr. Osei arrives Lyon-Saint Exupéry Sunday 10 May 2026, 16:25 (AF 7642). Return Thursday 14 May, 19:10.']
  }),
  T('Hotel block', { notes: ['Hôtel des Quais, 80 rooms, rate €145/night. Block code HBR26.'] }, [
    T('Collect rooming list', {
      task: task({ percent: 50, due: '2026-04-10', people: ['Marc Delacroix'], priority: 2 }),
      notes: ['Rooming list due to the hotel 10 April 2026. 62 names collected so far.']
    })
  ]),
  T('Airport transfers', {}, [
    T('Book airport shuttle', { task: task({ percent: 100, due: '2026-04-17', people: ['Marc Delacroix'], priority: 3 }) }),
    T('Shuttle schedule', { notes: ['Two coaches from Lyon-Saint Exupéry: Sunday 17:00 and Monday 08:00.'] })
  ]),
  T('Rail tickets — team', { notes: ['Team travels from Part-Dieu on Monday 11 May 2026, 08:12 TGV.'] })
]);

const budget = T('Budget', { style: { fill: 'ffffe4e6', line: 'ffe11d48' }, bold: true }, [
  T('Venue deposit', { task: task({ percent: 100, due: '2026-02-06', people: ['Théo Girard'], priority: 1 }), notes: ['€18,000 paid 6 February 2026 by bank transfer.'] }),
  T('AV costs', { notes: ['Quote €14,800 ex VAT, including rigging and 2 technicians.'] }),
  T('Catering estimate', { notes: ['€48 per delegate per day, incl. coffee breaks. Evening reception €11,500.'] }),
  T('Speaker fees', {}, [
    T('Dr. Osei fee', { notes: ['€9,500 keynote fee, invoiced after the event.'] }),
    T('Workshop fees', { notes: ['€1,200 per workshop leader, 4 leaders.'] })
  ]),
  T('Contingency', { notes: ['10% of budget held back: €18,000.'] }),
  T('Sponsorship income', {
    task: task({ percent: 100, due: '2026-03-31', people: ['Théo Girard'], priority: 2 }),
    notes: ['Two sponsors confirmed: Solstice Batteries (€15,000) and Verdan (€8,000). Invoices sent 31 March 2026.']
  })
]);

const programme = T('Programme', { style: { fill: 'ffe0f2fe', line: 'ff0284c7' }, bold: true }, [
  T('Day 1 schedule', {}, [
    T('Registration desk', {
      task: task({ percent: 0, due: '2026-05-08', people: ['Nadia Haddad'], priority: 2 }),
      notes: ['Opens 08:15 Tuesday 12 May 2026. 6 staff, 4 badge printers, 420 badges.']
    }),
    T('Opening & keynote', { notes: ['09:30 opening by Claire Vasseur; 10:00 keynote Dr. Amara Osei; 10:45 coffee break.'] })
  ])
]);

const root = T('Harborline Summit 2026', {
  notes: [
    'Harborline Summit 2026 — 12–14 May 2026, Palais Lumière, Lyon.',
    'Client: Tidewater Energy (Claire Vasseur, Head of Events). 420 delegates, 2 days, 1 evening reception.',
    'Produced by Atelier Fournier.'
  ]
}, [venue, speakers, catering, travel, budget, programme]);

// Reorder: T() pushes children before the parent, so build the XML from the tree itself.
const AP = 'xmlns:ap="http://schemas.mindjet.com/MindManager/Application/2003" xmlns:cor="http://schemas.mindjet.com/MindManager/Core/2003" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';

function notesXml(node) {
  if (!node.notes?.length) return '';
  const lines = md(node.notes);
  const paragraphs = lines.flatMap((line) => line.split('\n')).map((line) => `<p>${line}</p>`).join('');
  const preview = lines.join(' ').replace(/\n/g, ' ').slice(0, 180);
  return `<ap:NotesGroup><ap:NotesXhtmlData PreviewPlainText="${esc(preview)}"><html xmlns="http://www.w3.org/1999/xhtml">${paragraphs}</html></ap:NotesXhtmlData></ap:NotesGroup>`;
}

function taskXml(t) {
  if (!t) return '';
  const attrs = [
    `TaskPriority="urn:mindjet:Prio${t.priority ?? 2}"`,
    `TaskPercentage="${t.percent ?? 0}"`,
    `DeadlineDate="${t.due}T17:00:00"`,
    `Resources="${esc(t.people.join('; '))}"`
  ];
  if (t.start) attrs.push(`StartDate="${t.start}T08:00:00"`);
  if (t.hours) attrs.push(`DurationHours="${t.hours}"`);
  return `<ap:Task ${attrs.join(' ')}/>`;
}

function topicXml(node) {
  const style = [];
  if (node.style) style.push(`<ap:Color FillColor="${node.style.fill}" LineColor="${node.style.line}"/>`);
  if (node.style) style.push('<ap:SubTopicShape SubTopicShape="urn:mindjet:RoundedRectangle"/>');
  const textInner = node.bold ? '<ap:Font Bold="true"/>' : '';
  let inner = style.join('');
  inner += taskXml(node.task);
  inner += notesXml(node);
  if (node.link) inner += `<ap:Hyperlink Url="${esc(node.link.url)}" Title="${esc(node.link.title)}"/>`;
  if (node.image) inner += `<ap:OneImage><ap:Image><ap:ImageData ImageType="urn:mindjet:PngImage"><cor:Uri xsi:nil="false">${esc(node.image)}</cor:Uri></ap:ImageData></ap:Image></ap:OneImage>`;
  if (node.attachment) inner += `<ap:AttachmentGroup><ap:AttachmentData AttachmentId="1" FileName="caterer-contract-2026.pdf"><cor:Uri>${esc(node.attachment)}</cor:Uri></ap:AttachmentData></ap:AttachmentGroup>`;
  if (node.children.length) inner += `<ap:SubTopics>${node.children.map(topicXml).join('')}</ap:SubTopics>`;
  return `<ap:Topic OId="${node.id}">${inner}<ap:Text PlainText="${esc(node.title)}">${textInner}</ap:Text></ap:Topic>`;
}

const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="no"?><ap:Map ${AP} OId="map=="><ap:OneTopic>${topicXml(root)}</ap:OneTopic></ap:Map>`;

// A readable one-page PDF contract, so the attachment opens in any viewer.
function pdfContract() {
  const lines = [
    ['Harborline Summit 2026 — Catering Agreement', 16, 780],
    ['Maison Bontemps SARL · 18 Quai Saint-Antoine, Lyon', 10, 752],
    ['Client: Atelier Fournier, for Tidewater Energy', 11, 716],
    ['Venue: Palais Lumière, Lyon — 12 to 14 May 2026', 11, 698],
    ['Covers: 420 delegates, 2 lunches, 4 coffee breaks, 1 reception', 11, 680],
    ['Lunch rate: EUR 48 per delegate per day; reception: EUR 11,500', 11, 662],
    ['Deposit: EUR 9,400 paid 20 February 2026', 11, 644],
    ['Signed: A. Benali (Atelier Fournier) / M. Bontemps (Maison Bontemps)', 10, 608],
    ['20 February 2026', 10, 588]
  ];
  const content = lines.map(([text, size, y]) => `BT /F1 ${size} Tf 56 ${y} Td (${text.replace(/[\\()]/g, '\\$&')}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

const floorplanSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="560" viewBox="0 0 900 560">
  <rect width="900" height="560" fill="#f8fafc"/>
  <rect x="30" y="30" width="840" height="500" fill="#ffffff" stroke="#1e293b" stroke-width="4"/>
  <rect x="250" y="60" width="360" height="120" fill="#e0f2fe" stroke="#0369a1" stroke-width="3"/>
  <text x="430" y="125" font-family="Helvetica, Arial" font-size="26" text-anchor="middle" fill="#0c4a6e">STAGE 12m × 5m</text>
  <rect x="150" y="230" width="560" height="230" fill="#f1f5f9" stroke="#475569" stroke-width="2" stroke-dasharray="10 6"/>
  <text x="430" y="330" font-family="Helvetica, Arial" font-size="30" text-anchor="middle" fill="#334155">MAIN HALL</text>
  <text x="430" y="370" font-family="Helvetica, Arial" font-size="20" text-anchor="middle" fill="#64748b">420 theatre / screen 9m × 4m</text>
  <rect x="40" y="440" width="170" height="80" fill="#dcfce7" stroke="#15803d" stroke-width="2"/>
  <text x="125" y="486" font-family="Helvetica, Arial" font-size="20" text-anchor="middle" fill="#166534">ROOM A</text>
  <rect x="690" y="440" width="170" height="80" fill="#fef9c3" stroke="#a16207" stroke-width="2"/>
  <text x="775" y="486" font-family="Helvetica, Arial" font-size="20" text-anchor="middle" fill="#854d0e">ROOM B</text>
  <text x="70" y="95" font-family="Helvetica, Arial" font-size="20" fill="#334155">FOYER / CATERING</text>
  <text x="660" y="95" font-family="Helvetica, Arial" font-size="18" fill="#334155">REGISTRATION</text>
</svg>`;

const png = await sharp(Buffer.from(floorplanSvg)).png().toBuffer();
const pdf = pdfContract();
const archive = zipFile({
  'Document.xml': documentXml,
  'bin/floorplan.bin': png,
  'bin/caterer-contract-2026.bin': pdf
}, { name: 'harborline-summit-2026.mmap' });
const bytes = Buffer.from(await archive.arrayBuffer());
fs.mkdirSync(outDir, { recursive: true });
const target = path.join(outDir, 'harborline-summit-2026.mmap');
fs.writeFileSync(target, bytes);

const count = (node) => 1 + node.children.reduce((sum, child) => sum + count(child), 0);
const tasks = topics.filter((node) => node.task).length;
const notes = topics.filter((node) => node.notes?.length).length;
console.log(`Wrote ${target} (${bytes.length} bytes)`);
console.log(`Topics: ${count(root)} (root + 59 below)`);
console.log(`With notes: ${notes}; with task info: ${tasks}; images: 1; attachments: 1`);
