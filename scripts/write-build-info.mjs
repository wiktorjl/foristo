import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function writeBuildInfo({ directory = process.cwd(), env = process.env, now = new Date() } = {}) {
  const commitSha = env.TURBO_COMMIT_SHA || null;
  if (commitSha && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commitSha)) {
    throw new Error('TURBO_COMMIT_SHA must be a full Git commit SHA.');
  }
  if (env.TURBO_BUILD_DATE && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(env.TURBO_BUILD_DATE)) {
    throw new Error('TURBO_BUILD_DATE must be an ISO 8601 UTC timestamp.');
  }
  const builtAt = new Date(env.TURBO_BUILD_DATE || now);
  if (Number.isNaN(builtAt.getTime())) throw new Error('TURBO_BUILD_DATE must be an ISO 8601 timestamp.');
  const { version } = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'));
  const info = { buildId: randomUUID(), version, commitSha, imageBuiltAt: builtAt.toISOString() };
  writeFileSync(resolve(directory, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
  return info;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeBuildInfo();
