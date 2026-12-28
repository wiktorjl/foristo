'use strict';
// The desktop app's main process. It runs the app's own server
// (server.cjs) in an Electron utility process on a free loopback port and
// shows it in a window: the app is the web app, with its data in this
// computer's per-user application data folder instead of a container volume.
//
// The window loads turbo://app/, never http://127.0.0.1:<port>/. The sign-in
// token and the unsaved-edit journal live in the page's storage, which belongs
// to its origin, so the origin must stay the same while the port changes every
// launch. Each turbo://app request is forwarded to the server with a key made
// for this launch, and the server refuses requests without it, so other
// programs and web pages that find the loopback port cannot use it.
const { app, BrowserWindow, Menu, clipboard, dialog, protocol, screen, session, shell, utilityProcess } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Readable, pipeline } = require('node:stream');

const SCHEME = 'turbo';
const HOST = 'app';
const ACCESS_KEY_HEADER = 'x-turbo-access-key';
const LOG_ROTATE_BYTES = 5 * 1024 * 1024;
// The app's version: the packaged app's manifest, or the checkout's root one.
const { version } = require('../package.json');
const brand = require('../branding/brand.json');

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  // standard and secure give the page an origin with storage, fetch() and
  // the microphone (voice notes need a secure context).
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true }
}]);

app.setName(brand.name);
// Projects live here. The folder keeps its first name under any branding: Electron
// would otherwise derive it from the product name, and a renamed app would start
// empty beside its users' data. A checkout keeps its data apart from an installed
// app's; tests choose a folder.
const DATA_FOLDER = 'Turbo';
if (process.env.TURBO_DESKTOP_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.TURBO_DESKTOP_USER_DATA));
  app.setAppLogsPath(path.join(app.getPath('userData'), 'logs'));
} else if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), `${DATA_FOLDER} Development`));
  // macOS keeps logs in ~/Library/Logs/<name>, which the installed app uses.
  app.setAppLogsPath(path.join(app.getPath('userData'), 'logs'));
} else {
  app.setPath('userData', path.join(app.getPath('appData'), DATA_FOLDER));
}

// The same folder layout as the container's /data volume, so a backup of one
// restores into the other.
const dataDirectory = () => path.join(app.getPath('userData'), 'data');
const logFile = () => path.join(app.getPath('logs'), 'server.log');

const accessKey = crypto.randomBytes(32).toString('base64url');
let server = null; // { child, port } while the server is listening
let mainWindow = null;
let log = null;

function openLog() {
  if (log) return log;
  const file = logFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    if (fs.statSync(file).size > LOG_ROTATE_BYTES) fs.renameSync(file, `${file}.1`);
  } catch {}
  log = fs.createWriteStream(file, { flags: 'a' });
  return log;
}

function serverEnvironment() {
  const directory = dataDirectory();
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    TURBO_DB_PATH: path.join(directory, 'turbo.db'),
    TURBO_ASSET_DIR: path.join(directory, 'uploads'),
    TURBO_BACKUP_DIR: path.join(directory, 'backups'),
    TURBO_BASE_PATH: '/',
    TURBO_TRUST_PROXY: '0',
    TURBO_SEED_DEMO: '0'
  };
  for (const name of ['PORT', 'VITE_DEV', 'ELECTRON_RUN_AS_NODE']) delete env[name];
  return env;
}

function launchServer() {
  fs.mkdirSync(dataDirectory(), { recursive: true, mode: 0o700 });
  const output = openLog();
  output.write(`\n--- ${brand.name} ${version} starting at ${new Date().toISOString()} ---\n`);
  const child = utilityProcess.fork(path.join(__dirname, 'server.cjs'), [], {
    serviceName: `${brand.name} server`, env: serverEnvironment(), stdio: 'pipe'
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream?.pipe(output, { end: false });
    if (!app.isPackaged) stream?.pipe(stream === child.stdout ? process.stdout : process.stderr, { end: false });
  }
  return new Promise((resolve, reject) => {
    child.once('spawn', () => child.postMessage({ type: 'start', accessKey }));
    child.on('message', (message) => {
      if (message?.type === 'listening') resolve({ child, port: message.port });
      else if (message?.type === 'failed') reject(new Error(message.message));
    });
    child.once('exit', (code) => {
      reject(new Error(`The server stopped while starting (exit code ${code}).`));
      if (server?.child === child) {
        server = null;
        serverStoppedUnexpectedly(code);
      }
    });
  });
}

async function serverStoppedUnexpectedly(code) {
  const options = {
    type: 'error', buttons: [`Restart ${brand.name}`, 'Quit'], defaultId: 0, cancelId: 1,
    message: `${brand.name}’s server stopped unexpectedly.`,
    detail: `Exit code ${code}. Details are in ${logFile()}.`
  };
  const { response } = await (mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options));
  if (response !== 0) return app.quit();
  try {
    server = await launchServer();
    if (mainWindow) mainWindow.reload();
    else createWindow();
  } catch (error) {
    failToStart(error);
  }
}

// A crashed page leaves its window blank until it reloads. Typed text is safe:
// the page's journal keeps unsaved edits and restores them on load.
async function pageCrashed(window, reason) {
  if (reason === 'clean-exit' || window.isDestroyed()) return;
  openLog().write(`The window's page stopped: ${reason}\n`);
  const { response } = await dialog.showMessageBox(window, {
    type: 'error', buttons: ['Reload', 'Quit'], defaultId: 0, cancelId: 0,
    message: `${brand.name}’s window stopped working.`,
    detail: `Reload to continue. ${brand.name} restores edits it had not finished saving.`
  });
  if (response !== 0) app.quit();
  else if (!window.isDestroyed()) window.reload();
}

// Asks the server process to do something with its database.
let questions = 0;
function askServer(question) {
  if (!server) return Promise.reject(new Error(`${brand.name} is restarting. Try again in a moment.`));
  const { child } = server;
  const id = ++questions;
  return new Promise((resolve, reject) => {
    const finish = (settle, value) => {
      child.off('message', onMessage);
      child.off('exit', onExit);
      settle(value);
    };
    const onMessage = (message) => {
      if (message?.id !== id) return;
      if (message.error) finish(reject, new Error(message.error));
      else finish(resolve, message.result);
    };
    const onExit = () => finish(reject, new Error(`${brand.name}’s server stopped.`));
    child.on('message', onMessage);
    child.once('exit', onExit);
    child.postMessage({ ...question, id });
  });
}

const showMessage = (options) => (mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options));

// Someone who can use this computer account can already open the data folder, so
// a forgotten password can be replaced here without knowing the old one.
const ACCOUNTS_PER_PAGE = 6;
async function chooseAccount(accounts) {
  if (accounts.length === 1) return accounts[0].username;
  for (let start = 0; ; start = start + ACCOUNTS_PER_PAGE < accounts.length ? start + ACCOUNTS_PER_PAGE : 0) {
    const names = accounts.slice(start, start + ACCOUNTS_PER_PAGE).map(({ username }) => username);
    const buttons = [...names, ...(accounts.length > ACCOUNTS_PER_PAGE ? ['More accounts…'] : []), 'Cancel'];
    const { response } = await showMessage({ type: 'question', buttons, defaultId: buttons.length - 1, cancelId: buttons.length - 1,
      message: 'Which account’s password do you want to reset?' });
    if (response < names.length) return names[response];
    if (response === buttons.length - 1) return null;
  }
}

async function resetPassword() {
  try {
    const accounts = await askServer({ type: 'accounts' });
    if (!accounts.length) {
      await showMessage({ type: 'info', message: 'There are no accounts yet.', detail: `Choose Create Account in ${brand.name}’s window.` });
      return;
    }
    const username = await chooseAccount(accounts);
    if (!username) return;
    const { response } = await showMessage({ type: 'warning', buttons: ['Reset Password', 'Cancel'], defaultId: 1, cancelId: 1,
      message: `Reset the password of “${username}”?`,
      detail: `${brand.name} sets a new password and shows it to you. The account is signed out. Its projects and files stay as they are.` });
    if (response !== 0) return;
    const { password } = await askServer({ type: 'reset-password', username });
    const shown = await showMessage({ type: 'info', buttons: ['Copy Password', 'Close'], defaultId: 0, cancelId: 1,
      message: `The new password of “${username}” is ${password}`,
      detail: 'Sign in with it, then choose your own password in the account settings.' });
    if (shown.response === 0) clipboard.writeText(password);
  } catch (error) {
    await showMessage({ type: 'error', message: 'The password was not reset.', detail: error.message });
  }
}

function failToStart(error) {
  dialog.showErrorBox(`${brand.name} could not start`, `${error.message}\n\nDetails are in ${logFile()}.`);
  app.exit(1);
}

// Forwards a turbo://app request to the server, adding this launch's key.
async function forward(request) {
  const url = new URL(request.url);
  if (url.host !== HOST) return new Response('Not found.', { status: 404 });
  if (!server) return new Response(`${brand.name} is restarting. Try again in a moment.`, { status: 503 });
  const headers = new Headers(request.headers);
  for (const name of ['host', 'connection', 'keep-alive', 'transfer-encoding']) headers.delete(name);
  headers.set(ACCESS_KEY_HEADER, accessKey);
  // Compressing costs time between two local processes and saves nothing.
  headers.set('accept-encoding', 'identity');
  try {
    // Node fetch stops waiting for headers after five minutes. A large
    // import may still be making progress then. Let the server enforce its
    // upload and job deadlines and stream in both directions.
    const reply = await new Promise((resolve, reject) => {
      const upstream = http.request({
        host: '127.0.0.1', port: server.port, path: url.pathname + url.search,
        method: request.method, headers: Object.fromEntries(headers), signal: request.signal
      }, resolve);
      upstream.on('error', reject);
      if (request.body) {
        pipeline(Readable.fromWeb(request.body), upstream, (error) => {
          if (error) reject(error);
        });
      } else upstream.end();
    });
    const status = reply.statusCode;
    const empty = request.method === 'HEAD' || [204, 205, 304].includes(status);
    if (empty) reply.resume();
    return new Response(empty ? null : Readable.toWeb(reply), { status, headers: reply.headers });
  } catch {
    return new Response(`${brand.name}’s server is not responding.`, { status: 502 });
  }
}

const isAppUrl = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${SCHEME}:` && parsed.host === HOST;
  } catch {
    return false;
  }
};

// Links in notes open in the default browser; nothing else leaves the app.
function openExternally(url) {
  try {
    if (['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)) shell.openExternal(url).catch(() => {});
  } catch {}
}

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

function configureSession(target) {
  target.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!isAppUrl(details.requestingUrl)) return callback(false);
    // Voice notes record audio; nothing needs the camera.
    if (permission === 'media') return callback((details.mediaTypes ?? []).every((type) => type === 'audio'));
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  target.setPermissionCheckHandler((contents, permission, requestingOrigin) => (
    requestingOrigin === `${SCHEME}://${HOST}` && (permission === 'media' || ALLOWED_PERMISSIONS.has(permission))
  ));
}

app.on('web-contents-created', (event, contents) => {
  contents.on('will-attach-webview', (attach) => attach.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (navigation, url) => {
    if (isAppUrl(url)) return;
    navigation.preventDefault();
    openExternally(url);
  });
  // The page asks to stay open while saves or uploads are unfinished. Electron
  // would cancel closing silently, so ask the person instead.
  contents.on('will-prevent-unload', (unload) => {
    const window = BrowserWindow.fromWebContents(contents);
    const options = {
      type: 'warning', buttons: ['Stay', 'Leave anyway'], defaultId: 0, cancelId: 0,
      message: `${brand.name} is still saving your changes.`,
      detail: 'Changes or uploads that have not finished may be lost if you leave now.'
    };
    const choice = window ? dialog.showMessageBoxSync(window, options) : dialog.showMessageBoxSync(options);
    if (choice === 1) unload.preventDefault();
  });
});

const windowStateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function restoredWindowState() {
  const area = screen.getPrimaryDisplay().workArea;
  const fallback = { bounds: { width: Math.min(1440, area.width), height: Math.min(900, area.height) }, maximized: false };
  try {
    const saved = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    const bounds = { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
    if (!Object.values(bounds).every(Number.isInteger)) return fallback;
    // Reopen where it was only while that place is still on a screen.
    const visible = screen.getAllDisplays().some(({ workArea }) => bounds.x < workArea.x + workArea.width - 64
      && bounds.x + bounds.width > workArea.x + 64 && bounds.y >= workArea.y - 16 && bounds.y < workArea.y + workArea.height - 64);
    return { bounds: visible ? bounds : fallback.bounds, maximized: saved.maximized === true };
  } catch {
    return fallback;
  }
}

function saveWindowState(window) {
  try {
    const { x, y, width, height } = window.getNormalBounds();
    fs.writeFileSync(windowStateFile(), JSON.stringify({ x, y, width, height, maximized: window.isMaximized() }));
  } catch {}
}

function createWindow() {
  const state = restoredWindowState();
  const window = new BrowserWindow({
    ...state.bounds,
    minWidth: 420,
    minHeight: 360,
    show: false,
    title: brand.name,
    backgroundColor: brand.backgroundColor,
    // macOS and Windows take the icon from the app bundle and executable.
    ...(process.platform === 'linux' ? { icon: path.join(__dirname, 'icons', 'png', '512x512.png') } : {}),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true }
  });
  if (state.maximized) window.maximize();
  window.once('ready-to-show', () => window.show());
  window.on('close', () => saveWindowState(window));
  window.webContents.on('render-process-gone', (event, { reason }) => pageCrashed(window, reason));
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  window.loadURL(`${SCHEME}://${HOST}/`);
  mainWindow = window;
  return window;
}

function showWindow() {
  if (!mainWindow) {
    if (server) createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

// Electron's default menu binds Ctrl/Cmd+M to Minimize, which the app uses to
// maximize the detail panel, so Minimize here has no shortcut.
function buildMenu() {
  const mac = process.platform === 'darwin';
  const folders = [
    { label: 'Show Data Folder', click: () => shell.openPath(dataDirectory()) },
    { label: 'Show Logs', click: () => shell.openPath(path.dirname(logFile())) }
  ];
  return Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [...folders, { type: 'separator' }, { label: 'Reset Password…', click: resetPassword }, { type: 'separator' }, mac ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { label: 'Minimize', click: (item, window) => window?.minimize() },
        ...(mac ? [{ role: 'zoom' }, { type: 'separator' }, { role: 'front' }] : [{ role: 'close' }])
      ]
    }
  ]);
}

async function start() {
  Menu.setApplicationMenu(buildMenu());
  configureSession(session.defaultSession);
  protocol.handle(SCHEME, forward);
  try {
    server = await launchServer();
  } catch (error) {
    failToStart(error);
    return;
  }
  createWindow();
}

if (!app.requestSingleInstanceLock()) {
  // Only one server may use the data folder: hand over to the running app.
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  // Close the server, and with it the database, before the app exits.
  app.on('will-quit', (event) => {
    if (!server) return;
    event.preventDefault();
    const { child } = server;
    server = null;
    const kill = setTimeout(() => child.kill(), 15_000);
    child.once('exit', () => {
      clearTimeout(kill);
      app.quit();
    });
    child.postMessage({ type: 'stop' });
  });
  app.whenReady().then(start);
}
