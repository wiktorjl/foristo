/* global process, console, Buffer */
// Builds the files Lucia brings from Apple Notes and her phone camera.
// Usage: node docs/persona-testing/fixtures/lucia.mjs <output-folder>
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const out = process.argv[2];
if (!out) {
  console.error('Usage: node docs/persona-testing/fixtures/lucia.mjs <output-folder>');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

// 30 one-line notes, the last 30 entries of Lucia's Apple Notes pile.
// Several mention a gate or a code so search has to be read, not just trusted.
const notes = [
  'Bianchi apartment block gate 0930',
  'Conti side gate code 8820',
  'Ferretti garage gate remote in van',
  'old garage gate code 5510',
  'Via Verdi gate sticks, lift handle',
  'Neri gate bell not working',
  'Villa Neri alarm code 3302',
  'ABB S201-B16 breaker x4',
  'Schneider A9F54116 16A',
  'Legrand DX3 32A main',
  'Galli Elettrica opens 7:30',
  'Sara Bianchi 349 555 0142',
  'Marta Rossi kitchen sockets',
  'Neri bathroom fan timer',
  'Conti boiler isolator 20A',
  'Ferretti shop sign fuse 6A',
  'ladder strap in van',
  'torque screwdriver in top box',
  'red cable ties x200',
  'heat shrink 4mm',
  'RCD test button faulty Villa Neri',
  'Bianchi intercom wire blue',
  'meter cupboard key under flowerpot Conti',
  'parking permit van expires March',
  'Galli invoice 1042 paid',
  'ABB contactor 24V coil',
  'earth rod clamp 16mm',
  'Bianchi kitchen sockets RCD trip',
  'Ferretti three-phase meter',
  'Wago connectors 5-way x50'
];

fs.writeFileSync(path.join(out, 'apple-notes-export.txt'), `${notes.join('\n')}\n`, 'utf8');

// A phone photo of an open consumer unit in a basement: a main switch and a
// row of eight breakers, numbered 1 to 8, with the third one scorched.
const breakers = [];
const firstX = 320;
const startY = 520;
for (let i = 0; i < 8; i += 1) {
  const x = firstX + i * 118;
  const scorched = i === 2;
  const body = scorched ? '#cfc9bd' : '#e7e8e4';
  const shade = scorched ? '#8d8377' : '#b9bcb6';
  const toggleY = scorched ? startY + 170 : startY + 90;
  breakers.push(`
    <g>
      <rect x="${x}" y="${startY}" width="104" height="330" rx="6" fill="${body}" stroke="#7c7f7a" stroke-width="3"/>
      <rect x="${x + 8}" y="${startY + 14}" width="88" height="46" rx="3" fill="#f4f4ef"/>
      <text x="${x + 52}" y="${startY + 46}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" fill="#3d403e">${i + 1}</text>
      <rect x="${x + 18}" y="${startY + 74}" width="68" height="24" rx="3" fill="${shade}"/>
      <rect x="${x + 26}" y="${toggleY}" width="52" height="72" rx="8" fill="#222526"/>
      <rect x="${x + 34}" y="${toggleY + 8}" width="36" height="18" rx="4" fill="#55595a"/>
      <text x="${x + 52}" y="${startY + 292}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#4e5250">B16</text>
      <circle cx="${x + 80}" cy="${startY + 314}" r="5" fill="${scorched ? '#7d2a1d' : '#9aa19c'}"/>
      ${scorched ? `<path d="M${x + 12} ${startY + 60} Q${x + 46} ${startY + 54} ${x + 88} ${startY + 68} Q${x + 72} ${startY + 108} ${x + 92} ${startY + 160} Q${x + 48} ${startY + 132} ${x + 16} ${startY + 176} Q${x + 28} ${startY + 112} ${x + 12} ${startY + 60} Z" fill="#3a2117" opacity="0.78"/>
        <path d="M${x + 26} ${startY + 78} Q${x + 52} ${startY + 66} ${x + 74} ${startY + 86} Q${x + 58} ${startY + 114} ${x + 66} ${startY + 142} Q${x + 38} ${startY + 116} ${x + 28} ${startY + 130} Q${x + 34} ${startY + 96} ${x + 26} ${startY + 78} Z" fill="#1b1410" opacity="0.55"/>` : ''}
    </g>`);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" viewBox="0 0 1600 1200">
  <defs>
    <linearGradient id="wall" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8b8f8d"/>
      <stop offset="0.55" stop-color="#6f7473"/>
      <stop offset="1" stop-color="#555a59"/>
    </linearGradient>
    <linearGradient id="metal" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#eceee8"/>
      <stop offset="1" stop-color="#c8ccc5"/>
    </linearGradient>
    <radialGradient id="light" cx="0.35" cy="0.2" r="0.9">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#000000" stop-opacity="0.18"/>
    </radialGradient>
  </defs>
  <rect width="1600" height="1200" fill="url(#wall)"/>
  <g opacity="0.28" fill="#4e5352">
    <circle cx="180" cy="230" r="90"/>
    <circle cx="1450" cy="940" r="130"/>
    <circle cx="1260" cy="180" r="55"/>
    <path d="M0 1040 Q260 990 520 1060 T1040 1050 T1600 1010 L1600 1200 L0 1200 Z"/>
  </g>
  <rect x="210" y="170" width="1180" height="860" rx="22" fill="#3c4040" opacity="0.45"/>
  <rect x="180" y="130" width="1180" height="860" rx="20" fill="url(#metal)" stroke="#8d928c" stroke-width="10"/>
  <rect x="222" y="190" width="1096" height="742" rx="10" fill="#414648"/>
  <rect x="222" y="190" width="1096" height="742" rx="10" fill="url(#light)"/>
  <rect x="250" y="216" width="1040" height="110" rx="8" fill="#2c3032" stroke="#1d2021" stroke-width="4"/>
  <rect x="290" y="238" width="180" height="66" rx="6" fill="#e9eae6" stroke="#8b8f8a" stroke-width="3"/>
  <text x="380" y="279" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="25" font-weight="700" fill="#333735">MAIN 63A</text>
  <rect x="520" y="246" width="86" height="50" rx="6" fill="#1f2223"/>
  <rect x="532" y="256" width="62" height="16" rx="4" fill="#5a5f60"/>
  <g stroke-width="10" stroke-linecap="round" fill="none" opacity="0.9">
    <path d="M320 470 C300 420 360 380 420 390" stroke="#b53a2f"/>
    <path d="M460 470 C460 410 520 380 560 400" stroke="#3e5f9a"/>
    <path d="M600 470 C620 410 680 390 720 410" stroke="#b53a2f"/>
    <path d="M740 470 C760 415 820 380 880 400" stroke="#3e5f9a"/>
    <path d="M880 470 C900 405 960 390 1000 410" stroke="#b53a2f"/>
    <path d="M1020 470 C1040 410 1100 385 1140 405" stroke="#3e5f9a"/>
    <path d="M1160 470 C1180 415 1230 395 1260 415" stroke="#b53a2f"/>
  </g>
  ${breakers.join('\n')}
  <rect x="300" y="880" width="900" height="22" rx="6" fill="#2b2f30"/>
  <path d="M180 130 L120 90 L120 1080 L180 990 Z" fill="#b9bdb6" stroke="#8d928c" stroke-width="8"/>
</svg>`;

await sharp(Buffer.from(svg)).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(out, 'fuse-box.jpg'));

console.log(`Wrote ${notes.length} notes to ${path.join(out, 'apple-notes-export.txt')}`);
console.log(`Wrote 1600x1200 fuse box photo to ${path.join(out, 'fuse-box.jpg')}`);
