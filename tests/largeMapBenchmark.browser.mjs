import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserName } from './helpers/browser.mjs';

// The benchmark drives the app by its accessible names, so a renamed control
// stops it. It runs too rarely to notice; this small run does.
test('the large-map benchmark still runs to the end, and enforcing needs the 1,000-idea profile',
  { timeout: 150_000, skip: browserName !== 'chromium' && 'the benchmark uses Chromium only' }, () => {
    const temp = mkdtempSync(join(tmpdir(), 'turbo-benchmark-test-'));
    try {
      const output = join(temp, 'report.json');
      const run = spawnSync(process.execPath, ['scripts/benchmark-large-map.mjs', '--sizes=100', '--profile=desktop', '--enforce', `--output=${output}`],
        { encoding: 'utf8', timeout: 140_000 });
      const [result] = JSON.parse(readFileSync(output, 'utf8')).results;
      assert.ok(result, run.stderr);
      assert.ok(result.searchToRevealMs.samples === 3 && result.layouts.every((layout) => layout.ms > 0 && layout.longestFrameMs > 0));
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /requires the 1,000-node desktop profile/);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
