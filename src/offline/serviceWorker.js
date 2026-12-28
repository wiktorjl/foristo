// Lets the app itself open while the server cannot be reached. It keeps the
// page and the files of one build, and nothing else: what the account holds is
// kept by offlineCopy.mjs, and /api is never answered from here.
// scripts/vite-offline.mjs fills in FILES, ENTRY and VERSION. The address names
// the image build, because the page has it too (see registerServiceWorker).
/* global __FILES__, __ENTRY__, __VERSION__ */
const FILES = new Set(__FILES__);
const ROOT = self.registration.scope;
const PREFIX = `turbo-shell:${ROOT}:`;
const SHELL = `${PREFIX}${__VERSION__}${new URL(self.location.href).search}`;
// How long a server may take before the kept page is shown instead.
const PATIENCE_MS = 4000;
const PARALLEL = 4;

// Everything or nothing: a page is only kept together with the files it needs.
async function install() {
  const cache = await caches.open(SHELL);
  const page = await fetch(ROOT, { cache: 'no-cache' });
  if (!page.ok || page.redirected || !(await page.clone().text()).includes(__ENTRY__)) throw new Error('The server has another build.');
  const waiting = [...FILES];
  const download = async () => {
    for (let file = waiting.pop(); file; file = waiting.pop()) {
      const address = new URL(file, ROOT).href;
      if (await cache.match(address)) continue;
      // Hashed files never change, so an earlier build's copy will do.
      const kept = file.startsWith('assets/') && await caches.match(address);
      const reply = kept || await fetch(address);
      if (!reply.ok || reply.redirected) throw new Error(`Could not keep ${file}.`);
      await cache.put(address, reply);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, download));
  await cache.put(ROOT, page);
  await self.skipWaiting();
}

async function activate() {
  // Another installation may share this origin under another path.
  for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== SHELL) await caches.delete(name);
  await self.clients.claim();
}

const keptFile = async (address) => (await caches.open(SHELL)).match(address);

// The server's page when it answers in time, so a new build shows at once.
async function openPage(request) {
  const network = fetch(request);
  const reply = await Promise.race([network.catch(() => null), new Promise((resolve) => setTimeout(resolve, PATIENCE_MS))]);
  if (reply && reply.status < 500) return reply;
  return (await keptFile(ROOT)) || reply || network;
}

async function openFile(request, file) {
  const kept = () => keptFile(new URL(file, ROOT).href);
  if (file.startsWith('assets/')) return (await kept()) || fetch(request);
  try { return await fetch(request); } catch (error) {
    const reply = await kept();
    if (reply) return reply;
    throw error;
  }
}

self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(activate()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const address = request.url.split(/[?#]/)[0];
  if (request.method !== 'GET' || !address.startsWith(ROOT)) return;
  const file = address.slice(ROOT.length);
  if (FILES.has(file)) event.respondWith(openFile(request, file));
  else if (request.mode === 'navigate' && !/^(?:api|healthz)(?:\/|$)/.test(file)) event.respondWith(openPage(request));
});
