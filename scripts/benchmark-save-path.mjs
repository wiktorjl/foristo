import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, cpus, totalmem, platform, release, arch } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { largeMapFixture, seedLargeMap } from "../tests/fixtures/largeMap.mjs";

const require = createRequire(import.meta.url);
const arg = (name, fallback) =>
  process.argv
    .find((value) => value.startsWith(`--${name}=`))
    ?.slice(name.length + 3) || fallback;
const counts = arg("sizes", "100,1000,5000,10000").split(",").map(Number);
assert.ok(
  counts.every(
    (count) => Number.isInteger(count) && count >= 20 && count <= 10000,
  ),
  "Sizes must be 20–10,000",
);
const samples = Number(arg("samples", "15"));
assert.ok(
  Number.isInteger(samples) && samples >= 3,
  "Use at least three samples",
);
const percentile = (values, fraction) =>
  [...values].sort((a, b) => a - b)[
    Math.max(0, Math.ceil(values.length * fraction) - 1)
  ];
const summary = (values) =>
  values.length
    ? {
        samples: values.length,
        median: percentile(values, 0.5),
        p95: percentile(values, 0.95),
        max: Math.max(...values),
      }
    : null;
const temporary = mkdtempSync(join(tmpdir(), "turbo-save-benchmark-"));
const databasePath = join(temporary, "turbo.db");
Object.assign(process.env, {
  TURBO_DB_PATH: databasePath,
  TURBO_ASSET_DIR: join(temporary, "uploads"),
  TURBO_SEED_DEMO: "0",
  VITE_DEV: "false",
});
const report = {
  recordedAt: new Date().toISOString(),
  label: arg("label", "local"),
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  dirty: Boolean(
    execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim(),
  ),
  environment: {
    cpu: cpus()[0].model,
    logicalCpus: cpus().length,
    memoryGB: totalmem() / 1024 ** 3,
    platform: platform(),
    release: release(),
    arch: arch(),
    node: process.version,
    network: "localhost, no throttling",
    server: "separate process; production frontend",
    headless: true,
  },
  budgets: {
    typing1000P95Ms: 50,
    smallSaveRequests: 1,
    smallSaveDecodedBytes: 5120,
    label10000MedianMs: 20,
    delete5000Ms: 1000,
  },
  results: [],
};
let server;
let browser;
let readDb;
let serverOutput = "";
const token = `benchmark-${randomUUID()}`;
const otherToken = `benchmark-${randomUUID()}`;
const fixtures = counts.map((count) => largeMapFixture(count, `save-${count}`));
let origin;

async function request(
  path,
  json,
  accountToken = token,
  method = json ? "PUT" : "GET",
) {
  const started = performance.now();
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accountToken}`,
      ...(json ? { "Content-Type": "application/json" } : {}),
    },
    ...(json ? { body: JSON.stringify(json) } : {}),
    signal: AbortSignal.timeout(120000),
  });
  const body = await response.text();
  assert.ok(
    response.ok,
    `${method} ${path}: ${response.status} ${body.slice(0, 500)}`,
  );
  return {
    ms: performance.now() - started,
    decodedBytes: Buffer.byteLength(body),
    data: body ? JSON.parse(body) : null,
  };
}

function historySize(mapId) {
  return readDb
    .prepare(
      `SELECT (SELECT count(*) FROM map_versions WHERE map_id = ?) AS versions,
    coalesce(sum(coalesce(length(CAST(before_data AS BLOB)), 0) + coalesce(length(CAST(after_data AS BLOB)), 0)), 0) AS deltaBytes
    FROM version_changes WHERE map_id = ?`,
    )
    .get(mapId, mapId);
}

async function measureBrowser(fixture) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  await context.addInitScript(
    (value) => localStorage.setItem("turbo_auth_token", value),
    token,
  );
  // The most recently edited map is the default project on a fresh load.
  await request(`/api/maps/${fixture.id}`, {
    title: `Large map ${fixture.nodes.length}`,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const card = page.locator(`[data-node-id="${fixture.rootId}"]`);
  await card.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole("button", { name: "Center root", exact: true }).click();
  await card
    .getByRole("button", { name: "Open node detail view", exact: true })
    .click();
  await page.getByTestId("view-mode-raw").click();
  const notes = page.getByTestId("detail-raw-textarea");
  await notes.waitFor();
  // Complete the view preference write before counting edit traffic.
  await page.waitForTimeout(1200);
  const measurements = [];
  let capture = null;
  const pendingResponses = new Set();
  page.on("request", (request) => {
    if (!capture || !new URL(request.url()).pathname.startsWith("/api/"))
      return;
    capture.requests.push({
      method: request.method(),
      path: new URL(request.url()).pathname,
      uploadedBytes: request.postDataBuffer()?.length || 0,
    });
  });
  page.on("response", (response) => {
    if (!capture || !new URL(response.url()).pathname.startsWith("/api/"))
      return;
    const current = capture;
    const read = response.body().then((body) => {
      current.downloadedBytes += body.length;
    });
    pendingResponses.add(read);
    read.then(
      () => pendingResponses.delete(read),
      () => pendingResponses.delete(read),
    );
  });
  await notes.evaluate((element) => {
    window.turboTypingSamples = [];
    element.addEventListener("input", () => {
      const start = performance.now();
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          window.turboTypingSamples.push(performance.now() - start),
        ),
      );
    });
  });
  for (const intervalMs of [100, 250]) {
    const before = historySize(fixture.id);
    await notes.focus();
    await notes.press("End");
    await page.evaluate(() => {
      window.turboTypingSamples = [];
    });
    capture = { requests: [], downloadedBytes: 0 };
    await notes.pressSequentially(" A repeatable note captures forty ideas. ", {
      delay: intervalMs,
    });
    const expected = await notes.inputValue();
    await notes.blur();
    // Observe durable content, rather than guessing the queue's debounce duration.
    for (let attempt = 0; ; attempt++) {
      if (
        readDb
          .prepare("SELECT description FROM nodes WHERE id = ?")
          .get(fixture.rootId).description === expected
      )
        break;
      assert.ok(attempt < 240, "Note did not save within 60 seconds");
      await delay(250);
    }
    await Promise.all([...pendingResponses]);
    const traffic = capture;
    capture = null;
    const raw = await page.evaluate(() => window.turboTypingSamples);
    const after = historySize(fixture.id);
    measurements.push({
      intervalMs,
      inputToPaintMs: summary(raw),
      traffic,
      history: {
        versionsAdded: after.versions - before.versions,
        deltaBytesAdded: after.deltaBytes - before.deltaBytes,
      },
      raw,
    });
  }
  capture = { requests: [], downloadedBytes: 0 };
  await notes.pressSequentially("!");
  const smallExpected = await notes.inputValue();
  await notes.blur();
  for (let attempt = 0; ; attempt++) {
    if (
      readDb
        .prepare("SELECT description FROM nodes WHERE id = ?")
        .get(fixture.rootId).description === smallExpected
    )
      break;
    assert.ok(attempt < 240, "Small edit did not save");
    await delay(250);
  }
  await Promise.all([...pendingResponses]);
  const smallSave = capture;
  capture = null;
  await page
    .getByRole("button", { name: "Close detail view", exact: true })
    .click();
  const drags = [];
  for (const single of [true, false]) {
    await page
      .getByRole("button", { name: "Center root", exact: true })
      .click();
    const label = card.locator(".node-label-text");
    const bounds = await label.boundingBox();
    assert.ok(bounds);
    await page.evaluate(() => {
      window.turboDragSamples = [];
      window.turboMeasureDrag = () => {
        const started = performance.now();
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            window.turboDragSamples.push(performance.now() - started),
          ),
        );
      };
      window.addEventListener("mousemove", window.turboMeasureDrag, true);
    });
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    await page.mouse.move(x, y);
    if (single) await page.keyboard.down("Shift");
    await page.mouse.down();
    for (let step = 1; step <= 20; step++)
      await page.mouse.move(x + step * 3, y + Math.sin(step / 4) * 15);
    await page.mouse.up();
    if (single) await page.keyboard.up("Shift");
    const raw = await page.evaluate(async () => {
      window.removeEventListener("mousemove", window.turboMeasureDrag, true);
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return window.turboDragSamples.slice(1);
    });
    drags.push({
      kind: single ? "single-node" : "branch",
      inputToPaintMs: summary(raw),
      raw,
    });
  }
  assert.deepEqual(errors, [], "Browser errors during measurement");
  await context.close();
  return {
    viewport: { width: 1440, height: 1000 },
    measurements,
    smallSave,
    drags,
  };
}

try {
  const { createDatabase } = require("../server/db.js");
  const db = createDatabase(databasePath);
  const now = new Date().toISOString();
  for (const [id, credential] of [
    ["benchmark", token],
    ["competitor", otherToken],
  ]) {
    db.prepare(
      "INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)",
    ).run(id, id, "benchmark-only", now);
    db.prepare(
      "INSERT INTO sessions (token, user_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)",
    ).run(createHash("sha256").update(credential).digest("hex"), id, now, now);
  }
  for (const fixture of fixtures) {
    fixture.nodes[0].description = "";
    seedLargeMap(db, "benchmark", fixture);
    seedLargeMap(
      db,
      "benchmark",
      largeMapFixture(fixture.nodes.length, `delete-${fixture.nodes.length}`),
    );
  }
  seedLargeMap(db, "competitor", largeMapFixture(100, "competitor-map"));
  db.close();
  // A child server is essential: measuring in the caller's process hides stalls
  // by stopping the measurement clock's polling work along with the request.
  server = spawn(
    process.execPath,
    [
      "-e",
      "require('./server/index.js').startServer().then(server => console.log('BENCHMARK_PORT=' + server.address().port))",
    ],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: {
        ...process.env,
        PORT: "0",
        NODE_ENV: "production",
        TURBO_REQUESTS_PER_MINUTE: "100000",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout.on("data", (chunk) => {
    serverOutput += chunk;
  });
  server.stderr.on("data", (chunk) => {
    serverOutput += chunk;
  });
  for (let attempt = 0; ; attempt++) {
    const port = serverOutput.match(/BENCHMARK_PORT=(\d+)/)?.[1];
    if (port) {
      origin = `http://127.0.0.1:${port}`;
      break;
    }
    assert.ok(
      server.exitCode === null && attempt < 240,
      `Server did not start: ${serverOutput.slice(-3000)}`,
    );
    await delay(250);
  }
  readDb = new DatabaseSync(databasePath, { readOnly: true });
  if (!process.argv.includes("--server-only")) {
    browser = await chromium.launch(
      process.env.TURBO_BROWSER_EXECUTABLE
        ? {
            executablePath: process.env.TURBO_BROWSER_EXECUTABLE,
            headless: true,
          }
        : { channel: "chrome", headless: true },
    );
    report.environment.browser = browser.version();
  }
  for (const fixture of fixtures) {
    console.log(`Measuring save path: ${fixture.nodes.length} ideas`);
    const path = `/api/maps/${fixture.id}/nodes/${fixture.rootId}`;
    let node = (await request(`/api/maps/${fixture.id}`)).data.nodes.find(
      (entry) => entry.id === fixture.rootId,
    );
    const labelEdits = [];
    for (let index = 0; index < samples; index++) {
      const result = await request(path, {
        label: `Large map root ${index}`,
        expectedRevision: node.content_revision,
        operationId: randomUUID(),
      });
      node = result.data.node;
      labelEdits.push(result.ms);
    }
    const before = historySize(fixture.id);
    const editingGroup = randomUUID();
    for (let index = 1; index <= 60; index++) {
      const result = await request(path, {
        description: "a".repeat(index),
        expectedRevision: node.content_revision,
        operationId: randomUUID(),
        editingGroup,
      });
      node = result.data.node;
    }
    const after = historySize(fixture.id);
    const workspace = await request("/api/maps?view=metadata");
    const browserResult =
      browser && fixture.nodes.length <= 5000
        ? await measureBrowser(fixture)
        : null;
    let polling = true;
    const waits = [];
    const poll = (async () => {
      while (polling) {
        waits.push(
          (await request("/api/maps?view=metadata", null, otherToken)).ms,
        );
        await delay(20);
      }
    })();
    await delay(40);
    let deleted;
    try {
      deleted = await request(
        `/api/maps/delete-${fixture.nodes.length}`,
        null,
        token,
        "DELETE",
      );
    } finally {
      polling = false;
      await poll;
    }
    report.results.push({
      count: fixture.nodes.length,
      labelEditMs: summary(labelEdits),
      rawLabelEditMs: labelEdits,
      groupedHistory: {
        writes: 60,
        versionsAdded: after.versions - before.versions,
        deltaBytesAdded: after.deltaBytes - before.deltaBytes,
      },
      workspace: { ms: workspace.ms, decodedBytes: workspace.decodedBytes },
      deleteMs: deleted.ms,
      competingRequestMs: summary(waits),
      rawCompetingRequestMs: waits,
      browser: browserResult,
    });
    console.log(
      JSON.stringify({
        count: fixture.nodes.length,
        labelEditMs: summary(labelEdits),
        deleteMs: deleted.ms,
        competingRequestMs: summary(waits),
        groupedVersions: after.versions - before.versions,
      }),
    );
  }
} finally {
  await browser?.close();
  readDb?.close();
  if (server?.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill("SIGTERM");
    await Promise.race([stopped, delay(5000, null, { ref: false })]);
    if (server.exitCode === null && server.signalCode === null) {
      server.kill("SIGKILL");
      await stopped;
    }
  }
  rmSync(temporary, { recursive: true, force: true });
  const output = resolve(arg("output", "benchmarks/save-path-local.json"));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Results: ${output}`);
}

if (process.argv.includes("--enforce")) {
  const typing = report.results.find((entry) => entry.count === 1000)?.browser;
  assert.ok(typing, "Budget enforcement needs the 1,000-node browser run");
  assert.ok(
    typing.measurements.every(
      (run) => run.inputToPaintMs.p95 <= report.budgets.typing1000P95Ms,
    ),
    "Typing p95 exceeded 50 ms",
  );
  assert.ok(
    typing.smallSave.requests.length <= report.budgets.smallSaveRequests,
    "Small edit made more than one request",
  );
  assert.ok(
    typing.smallSave.downloadedBytes +
      typing.smallSave.requests.reduce(
        (sum, item) => sum + item.uploadedBytes,
        0,
      ) <
      report.budgets.smallSaveDecodedBytes,
    "Small edit transferred more than 5 KiB of JSON",
  );
  assert.ok(
    report.results.find((entry) => entry.count === 10000)?.labelEditMs.median <=
      report.budgets.label10000MedianMs,
    "10,000-node label edit exceeded 20 ms",
  );
  assert.ok(
    report.results.find((entry) => entry.count === 5000)?.deleteMs <=
      report.budgets.delete5000Ms,
    "5,000-node deletion exceeded one second",
  );
}
