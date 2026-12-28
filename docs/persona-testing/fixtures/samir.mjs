/* global process, console, Buffer */
// Generates the one file Samir brings on his phone: a photo of his father's
// medicine box from Cedar Road Pharmacy, taken on Wednesday afternoon.
// Usage: node docs/persona-testing/fixtures/samir.mjs <output-folder>
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const outDir = process.argv[2];
if (!outDir) {
  console.error('Usage: node samir.mjs <output-folder>');
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });

const label = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
  <rect width="1200" height="900" fill="#e9e2d5"/>
  <rect x="70" y="60" width="1060" height="780" rx="24" fill="#fbfaf6" stroke="#c9c0ad" stroke-width="6"/>
  <rect x="70" y="60" width="1060" height="150" rx="24" fill="#1f5f5b"/>
  <rect x="70" y="186" width="1060" height="24" fill="#1f5f5b"/>
  <text x="120" y="125" font-family="DejaVu Sans, Arial, sans-serif" font-size="46" font-weight="700" fill="#ffffff">CEDAR ROAD PHARMACY</text>
  <text x="120" y="176" font-family="DejaVu Sans, Arial, sans-serif" font-size="27" fill="#d8eeeb">12 Cedar Road  ·  Telephone 555-0142</text>
  <text x="120" y="290" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" fill="#555555">Rx 447190  ·  Wednesday 13 May 2026</text>
  <text x="120" y="370" font-family="DejaVu Sans, Arial, sans-serif" font-size="44" font-weight="700" fill="#222222">KAMAL HADDAD</text>
  <text x="120" y="465" font-family="DejaVu Sans, Arial, sans-serif" font-size="54" font-weight="700" fill="#162f2d">Diltiazem 120 mg tablets</text>
  <text x="120" y="545" font-family="DejaVu Sans, Arial, sans-serif" font-size="38" fill="#222222">Take ONE tablet in the MORNING</text>
  <text x="120" y="600" font-family="DejaVu Sans, Arial, sans-serif" font-size="38" fill="#222222">and ONE tablet at NIGHT</text>
  <text x="120" y="700" font-family="DejaVu Sans, Arial, sans-serif" font-size="38" font-weight="700" fill="#8a2b1f">Do not eat grapefruit</text>
  <text x="120" y="775" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" fill="#555555">Dr. A. Farouk · Cedar Road Clinic</text>
</svg>`;

const file = path.join(outDir, 'diltiazem-box.jpg');
await sharp(Buffer.from(label)).jpeg({ quality: 82 }).toFile(file);
console.log(`Wrote ${file} (1 file, 1200x900 JPEG)`);
