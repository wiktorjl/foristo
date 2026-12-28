/* global process, console, Buffer */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

// Usage: node tomasz.mjs <output-folder>
// Writes the one photo Tomasz has on his phone, taken of his anatomy textbook:
//   foto-serce-z-podrecznika.jpg   1800x1350 JPEG, a slightly tilted photo of a printed heart diagram

const out = process.argv[2];
if (!out) {
  console.error('Usage: node tomasz.mjs <output-folder>');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const W = 1800;
const H = 1350;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <filter id="paper" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="3" seed="7" result="noise"/>
      <feColorMatrix in="noise" type="saturate" values="0"/>
      <feComponentTransfer>
        <feFuncA type="linear" slope="0.09"/>
      </feComponentTransfer>
    </filter>
    <filter id="soft" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur stdDeviation="0.35"/>
    </filter>
    <linearGradient id="pageLight" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fffdf5" stop-opacity="0.55"/>
      <stop offset="0.55" stop-color="#f6ecd6" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#b59a73" stop-opacity="0.28"/>
    </linearGradient>
    <linearGradient id="gutter" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#4a3a27" stop-opacity="0.38"/>
      <stop offset="0.035" stop-color="#6d583f" stop-opacity="0.16"/>
      <stop offset="0.10" stop-color="#f6ecd6" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="vignette" cx="50%" cy="46%" r="75%">
      <stop offset="0.55" stop-color="#2a2118" stop-opacity="0"/>
      <stop offset="1" stop-color="#2a2118" stop-opacity="0.17"/>
    </radialGradient>
    <linearGradient id="leftChamber" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#b9d7ee"/>
      <stop offset="1" stop-color="#93b8d8"/>
    </linearGradient>
    <linearGradient id="rightChamber" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#eec0bd"/>
      <stop offset="1" stop-color="#df9290"/>
    </linearGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="#f4ead4"/>
  <rect width="${W}" height="${H}" fill="url(#pageLight)"/>

  <g transform="rotate(-1.15 900 675)" filter="url(#soft)">
    <text x="900" y="132" text-anchor="middle" font-family="DejaVu Serif" font-size="42" font-weight="bold" fill="#3b3028">Ryc. 4.2. Serce — schemat (widok z przodu)</text>
    <line x1="470" y1="158" x2="1330" y2="158" stroke="#9b7f66" stroke-width="2"/>

    <!-- vena cava superior / inferior -->
    <path d="M690 330 C690 270 720 235 762 235 L808 235 L808 318 L752 318 C740 318 734 332 734 360 Z" fill="#b7cfe4" stroke="#6d4a48" stroke-width="4"/>
    <path d="M690 980 C690 1040 720 1075 762 1075 L808 1075 L808 990 L752 990 C740 990 734 976 734 950 Z" fill="#b7cfe4" stroke="#6d4a48" stroke-width="4"/>

    <!-- aorta and pulmonary trunk -->
    <path d="M930 520 C930 340 995 235 1100 235 C1190 235 1245 305 1265 400 L1200 425 C1182 350 1148 310 1098 310 C1035 310 1000 382 1000 520 Z" fill="#e8b3ad" stroke="#6d4a48" stroke-width="4"/>
    <path d="M1010 495 C1000 365 960 290 892 285 L886 358 C930 365 948 420 952 500 Z" fill="#c8dbea" stroke="#6d4a48" stroke-width="4"/>
    <text x="1228" y="286" font-family="DejaVu Sans" font-size="27" fill="#3b3028">aorta</text>
    <line x1="1218" y1="292" x2="1150" y2="330" stroke="#3b3028" stroke-width="2"/>
    <text x="760" y="258" text-anchor="end" font-family="DejaVu Sans" font-size="25" fill="#3b3028">pień płucny</text>
    <line x1="770" y1="264" x2="892" y2="300" stroke="#3b3028" stroke-width="2"/>

    <!-- heart body: right side (viewer's left) blue, left side (viewer's right) red -->
    <path d="M900 385 C790 350 620 385 585 520 C540 690 590 930 760 1065 C820 1110 880 1090 900 1030 Z" fill="url(#leftChamber)" stroke="#6d4a48" stroke-width="6"/>
    <path d="M900 385 C1010 350 1180 385 1215 520 C1260 690 1210 930 1040 1065 C980 1110 920 1090 900 1030 Z" fill="url(#rightChamber)" stroke="#6d4a48" stroke-width="6"/>

    <!-- thick left ventricular wall -->
    <path d="M900 385 C1010 350 1180 385 1215 520 C1245 645 1232 815 1165 945" fill="none" stroke="#c96f6b" stroke-width="26" stroke-linecap="round" opacity="0.55"/>
    <path d="M900 385 C1010 350 1180 385 1215 520 C1260 690 1210 930 1040 1065" fill="none" stroke="#6d4a48" stroke-width="6"/>

    <!-- atria / ventricles dividing lines and septum -->
    <path d="M900 390 L900 1025" stroke="#6d4a48" stroke-width="7"/>
    <path d="M620 610 C700 575 810 575 900 610 C990 575 1100 575 1180 610" fill="none" stroke="#6d4a48" stroke-width="5"/>
    <path d="M880 620 L880 1000 L920 1000 L920 620 Z" fill="#8f5a57" opacity="0.45"/>

    <!-- valves -->
    <g stroke="#6f3f62" stroke-width="5" fill="#f7efe0">
      <path d="M775 640 L805 688 L835 640 Z"/>
      <path d="M1005 640 L1035 688 L1065 640 Z" fill="#f0c2bf"/>
    </g>
    <g stroke="#8a6a4d" stroke-width="4" fill="none">
      <path d="M748 520 C780 548 820 548 850 520"/>
      <path d="M980 520 C1012 548 1052 548 1084 520"/>
    </g>

    <!-- labels -->
    <g font-family="DejaVu Serif" font-size="29" fill="#3b3028">
      <text x="360" y="500" text-anchor="middle">prawy przedsionek</text>
      <text x="360" y="534" text-anchor="middle" font-style="italic" font-size="23" fill="#6a5648">(atrium dextrum)</text>
      <line x1="500" y1="508" x2="640" y2="510" stroke="#3b3028" stroke-width="2"/>

      <text x="350" y="860" text-anchor="middle">prawa komora</text>
      <text x="350" y="894" text-anchor="middle" font-style="italic" font-size="23" fill="#6a5648">(ventriculus dexter)</text>
      <line x1="490" y1="860" x2="670" y2="840" stroke="#3b3028" stroke-width="2"/>

      <text x="1450" y="500" text-anchor="middle">lewy przedsionek</text>
      <text x="1450" y="534" text-anchor="middle" font-style="italic" font-size="23" fill="#6a5648">(atrium sinistrum)</text>
      <line x1="1310" y1="508" x2="1150" y2="510" stroke="#3b3028" stroke-width="2"/>

      <text x="1460" y="860" text-anchor="middle">lewa komora</text>
      <text x="1460" y="894" text-anchor="middle" font-style="italic" font-size="23" fill="#6a5648">(ventriculus sinister)</text>
      <line x1="1320" y1="860" x2="1140" y2="840" stroke="#3b3028" stroke-width="2"/>

      <text x="1450" y="690" text-anchor="middle" font-size="25">zastawka mitralna</text>
      <line x1="1320" y1="690" x2="1070" y2="668" stroke="#3b3028" stroke-width="2"/>

      <text x="340" y="690" text-anchor="middle" font-size="25">zastawka trójdzielna</text>
      <line x1="490" y1="690" x2="770" y2="668" stroke="#3b3028" stroke-width="2"/>

      <text x="900" y="1190" text-anchor="middle" font-size="22" fill="#6a5648">przegroda międzykomorowa · mięsień sercowy · wsierdzie</text>
    </g>

    <!-- blue pen underline under the mitral valve label -->
    <path d="M1332 706 C1385 700 1475 704 1552 699" fill="none" stroke="#3157a6" stroke-width="4" stroke-linecap="round" opacity="0.75"/>
    <path d="M1338 714 C1395 708 1482 711 1548 707" fill="none" stroke="#3157a6" stroke-width="2" stroke-linecap="round" opacity="0.45"/>

    <text x="900" y="1260" text-anchor="middle" font-family="DejaVu Sans" font-size="19" fill="#7a6658">Podręcznik anatomii dla pielęgniarek, wyd. 3 · rozdział 4: Układ krążenia</text>
  </g>

  <!-- photographed page: grain, gutter shadow, vignette -->
  <rect width="${W}" height="${H}" filter="url(#paper)" opacity="0.55"/>
  <rect width="${W}" height="${H}" fill="url(#gutter)"/>
  <rect width="${W}" height="${H}" fill="url(#vignette)"/>
</svg>`;

const target = path.join(out, 'foto-serce-z-podrecznika.jpg');
const info = await sharp(Buffer.from(svg))
  .jpeg({ quality: 82, mozjpeg: true })
  .toFile(target);
const meta = await sharp(target).metadata();
console.log(`${target}: ${meta.width}x${meta.height} ${meta.format}, ${info.size} bytes`);
