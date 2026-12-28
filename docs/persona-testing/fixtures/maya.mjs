/* global process, console */
import fs from 'node:fs';
import path from 'node:path';

// Usage: node maya.mjs <output-folder>
// Writes the files Maya has at hand on the day:
//   halden-brief.txt        the client brief she is working from
//   priya-email.txt         the colleague's email with 15 bulleted thoughts
//   client-review-slide.html  a 16:9 slide shell where she places the exported map picture

const out = process.argv[2];
if (!out) {
  console.error('Usage: node maya.mjs <output-folder>');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const brief = `From: Ellen Marsh <ellen@haldencoffee.co.uk>
To: Maya Okafor <maya@juniperrow.co.uk>
Subject: Halden Coffee — younger drinkers
Date: Mon, 12 Jan 2027 16:42

Hi Maya,

Ahead of tomorrow's kickoff, here is the brief in one place.

Halden Coffee Roasters started in 2012 in Bristol. Two cafés (Stokes Croft and
Gloucester Road), a small roastery, and bags of beans in about thirty
independent shops. Our customers are loyal and lovely, and almost all of them
are 35 to 60. We want to bring in 18 to 26 year olds — students, first-jobbers,
people who drink coffee because their friends are there, not because they know
their Bourbon from their Typica.

What we sell now: espresso drinks, filter, bags of beans, a few pastries. Our
cafés close at 6pm. We have no social media beyond a quiet Instagram account.
We do not want to look childish or cheap; we do want to feel like somewhere
they would choose to meet.

Budget for the first phase is modest. The team wants options, not a finished
campaign.

Ellen
Marketing Lead, Halden Coffee Roasters
`;

const email = `From: Priya Nair <priya@juniperrow.co.uk>
To: Maya Okafor <maya@juniperrow.co.uk>
Subject: Halden kickoff — a few extra thoughts
Date: Tue, 13 Jan 2027 11:48

Maya,

Here are the extras I scribbled down during the kickoff. Nothing sorted — throw
them in with the rest.

- bottled cold brew six-pack
- board game shelf
- roastery ASMR clips
- mini iced latte
- revision sessions with tutors
- QR code to playlist
- sponsor a golf day
- summer spritz espresso
- dog-friendly benches
- refer a friend, both get a can
- coffee-flavoured chewing gum
- refill station for own cups
- student art on the walls
- local food blogger tasting
- billboard on the ring road

Priya
`;

const slide = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Halden Coffee Roasters — younger drinkers</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 16px;
    background: #d9d6cf;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    color: #1f2a24;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 14px;
  }
  .controls input[type="file"] {
    font: inherit;
    max-width: 420px;
    background: #fff;
    padding: 6px 8px;
    border: 1px solid #b8b3a8;
    border-radius: 6px;
  }
  #file-name { color: #4b564f; }
  .stage {
    width: 1280px;
    height: 720px;
    max-width: 100%;
    aspect-ratio: 16 / 9;
    background: #f7f3ea;
    border: 1px solid #c9c2b4;
    box-shadow: 0 8px 30px rgba(0, 0, 0, .12);
    padding: 40px 56px 32px;
    display: grid;
    grid-template-rows: auto 1fr auto;
    gap: 14px;
    overflow: hidden;
  }
  h1 {
    margin: 0;
    font-family: Georgia, "Times New Roman", serif;
    font-weight: 600;
    font-size: 40px;
    line-height: 1.1;
    letter-spacing: -0.01em;
  }
  .subtitle {
    margin-top: 6px;
    font-size: 16px;
    color: #566258;
    letter-spacing: .02em;
  }
  .picture-slot {
    min-height: 0;
    border: 2px dashed #bdb6a8;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8px;
    background: #fffdf8;
  }
  .picture-slot.has-image {
    border-style: solid;
    border-color: #d8d2c6;
    background: #fff;
  }
  .placeholder {
    color: #7b817b;
    font-size: 18px;
  }
  #map-picture {
    display: none;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .picture-slot.has-image #map-picture { display: block; }
  .picture-slot.has-image .placeholder { display: none; }
  .footer {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: #6b736c;
    letter-spacing: .06em;
    text-transform: uppercase;
  }
</style>
</head>
<body>
  <div class="controls">
    <label for="picture-input">Slide picture:</label>
    <input id="picture-input" type="file" accept="image/png,image/svg+xml,image/jpeg">
    <span id="file-name">no picture chosen yet</span>
  </div>

  <section class="stage" id="slide" aria-label="Slide 1 of 1">
    <header>
      <h1>Halden Coffee Roasters — younger drinkers</h1>
      <div class="subtitle">Brand strategy · Juniper Row · 13 January 2027</div>
    </header>
    <div class="picture-slot" id="picture-slot">
      <span class="placeholder">Map picture goes here</span>
      <img id="map-picture" alt="Halden Coffee younger drinkers mind map">
    </div>
    <footer class="footer">
      <span>Internal review draft</span>
      <span>1 / 1</span>
    </footer>
  </section>

<script>
  const input = document.getElementById('picture-input');
  const img = document.getElementById('map-picture');
  const slot = document.getElementById('picture-slot');
  const name = document.getElementById('file-name');
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (!file) {
      img.removeAttribute('src');
      slot.classList.remove('has-image');
      name.textContent = 'no picture chosen yet';
      return;
    }
    img.src = URL.createObjectURL(file);
    slot.classList.add('has-image');
    name.textContent = file.name;
  });
</script>
</body>
</html>
`;

fs.writeFileSync(path.join(out, 'halden-brief.txt'), brief);
fs.writeFileSync(path.join(out, 'priya-email.txt'), email);
fs.writeFileSync(path.join(out, 'client-review-slide.html'), slide);
console.log(`Wrote halden-brief.txt, priya-email.txt and client-review-slide.html to ${out}`);
