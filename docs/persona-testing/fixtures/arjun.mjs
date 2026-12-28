#!/usr/bin/env node
/* global process, console */
// Generates Arjun's Obsidian vault subset: 20 interlinked Markdown notes and a
// manifest of every [[wikilink]] in them. Usage: node arjun.mjs <output-folder>

import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('Usage: node docs/persona-testing/fixtures/arjun.mjs <output-folder>');
  process.exit(1);
}

const notes = {
  'Database locks': `---
title: Database locks
aliases: [DB locks, lock notes]
tags: [databases, postgres, evergreen]
created: 2026-09-12
status: evergreen
---

Database locks coordinate concurrent writers. In Halcyon Ledger we mostly meet them through Postgres row locks and advisory locks.

> [!warning] Lock ordering
> Two transactions that take the same locks in opposite order will deadlock. See [[Deadlocks#Detection]].

## Lock modes

| Mode | Blocks | Typical statement |
| --- | --- | --- |
| FOR UPDATE | other row locks | \`SELECT ... FOR UPDATE\` |
| FOR SHARE | FOR UPDATE | FK checks |
| ACCESS EXCLUSIVE | everything | \`ALTER TABLE\` |

\`\`\`sql
SELECT id, balance
FROM accounts
WHERE id = 42
FOR UPDATE;
\`\`\`

Row locks are held until commit. Longer transactions hold them longer; see [[Transaction isolation levels]] and [[Row-level locks]].

## Advisory locks

Session-level locks survive commit and are handy for cron jobs. Notes: [[Advisory locks]].

## Reading order

Start with [[MVCC|snapshot isolation]] for visibility, then [[Deadlocks]] for triage. #databases #postgres
`,

  'MVCC': `---
title: MVCC
aliases: [multiversion concurrency control]
tags: [databases, postgres]
created: 2026-09-14
status: evergreen
---

Postgres keeps old row versions so readers do not block writers. A transaction sees the snapshot taken when its statement (or transaction) started.

> [!info] Snapshot isolation
> Read committed takes a new snapshot per statement; repeatable read keeps one snapshot. See [[Transaction isolation levels#Read committed]].

## Visibility

Each tuple has \`xmin\` and \`xmax\`. A row version is visible when \`xmin\` committed before the snapshot and \`xmax\` has not committed (or is not set).

\`\`\`sql
SELECT xmin, xmax, balance
FROM accounts
WHERE id = 42;
\`\`\`

## Vacuum

Dead tuples accumulate until vacuum reclaims them. Long-lived transactions stop cleanup and can bloat tables; that is what burned us in [[Incident 2026-11-04 ledger lag]].

## Relations

- [[Database locks]] still apply when two transactions update the same row.
- Index-only scans depend on the visibility map; see [[Postgres extensions]] for the pageinspect helpers I use.
- Pooled connections can hold snapshots open: [[Connection pooling]].

#postgres #mvcc
`,

  'Row-level locks': `---
title: Row-level locks
aliases: []
tags: [databases, postgres, locks]
created: 2026-09-18
status: growing
---

A row lock is an attribute of the updated tuple, not a separate object. \`UPDATE\` and \`DELETE\` take a \`FOR NO KEY UPDATE\` or stronger lock automatically.

> [!note] Foreign keys
> Inserting a child row takes a \`FOR KEY SHARE\` lock on the parent. This is why a busy parent row can suddenly serialise unrelated inserts.

## Conflict table

| Held \\ Requested | FOR KEY SHARE | FOR SHARE | FOR NO KEY UPDATE | FOR UPDATE |
| --- | --- | --- | --- | --- |
| FOR KEY SHARE | ok | ok | ok | conflict |
| FOR SHARE | ok | ok | conflict | conflict |
| FOR UPDATE | conflict | conflict | conflict | conflict |

\`\`\`sql
BEGIN;
SELECT balance FROM accounts WHERE id = 42 FOR NO KEY UPDATE;
UPDATE accounts SET balance = balance - 100 WHERE id = 42;
COMMIT;
\`\`\`

Keep transactions short. See [[Database locks]] for modes and [[Deadlocks]] for what happens when two updates cross. In the ledger service we also avoid touching hot rows from a pooled connection held open between retries: [[Connection pooling]]. #postgres #locks
`,

  'Advisory locks': `---
title: Advisory locks
aliases: [pg_advisory_lock]
tags: [databases, postgres, operations]
created: 2026-09-20
status: growing
---

Advisory locks are integers that applications agree to respect. Postgres only tracks the number; it does not know what it protects.

> [!tip] Use a namespaced key
> Hash \`"job:ledger-replay"\` into two \`int4\` arguments instead of inventing ad-hoc numbers. Two unrelated features collided on key \`42\` in October.

## Session vs transaction

| Kind | Released by | Good for |
| --- | --- | --- |
| \`pg_advisory_lock\` | \`pg_advisory_unlock\` or disconnect | cron singletons |
| \`pg_advisory_xact_lock\` | commit / rollback | short critical sections |

\`\`\`sql
SELECT pg_try_advisory_lock(hashtext('job'), hashtext('nightly-reconcile'));
\`\`\`

If the lock is not granted, exit cleanly rather than queueing a second worker. The nightly reconcile procedure is listed in [[On-call runbook]]. For row locks proper see [[Row-level locks]] and [[Database locks]]. Tags: #postgres #operations
`,

  'Deadlocks': `---
title: Deadlocks
aliases: [deadlock triage]
tags: [databases, postgres, incident]
created: 2026-09-22
status: growing
---

Postgres detects a deadlock after \`deadlock_timeout\` (1s by default) and aborts one transaction with SQLSTATE \`40P01\`.

> [!warning] Retry the whole transaction
> A deadlock aborts the transaction, not just the statement. Retrying a single statement inside an aborted transaction only produces \`25P02\`.

## Detection

Look in the server log for \`deadlock detected\`; the detail names the two transactions and the lock each waits for. Postgres picks the cheaper transaction to abort, so retries must be idempotent: [[Idempotency keys]].

\`\`\`sql
-- Find statements that waited on a lock
SELECT pid, wait_event_type, wait_event, pg_blocking_pids(pid)
FROM pg_stat_activity
WHERE wait_event_type = 'Lock';
\`\`\`

## Prevention

1. Take locks in a fixed order. In Halcyon Ledger we always lock accounts before ledger entries; see [[Database locks#Lock modes]].
2. Keep transactions short and do not call remote services while holding locks.
3. Use the outbox instead: [[Outbox pattern]].

More in [[Incident 2026-11-04 ledger lag]]. #postgres #incident
`,

  'Transaction isolation levels': `---
title: Transaction isolation levels
aliases: [isolation levels]
tags: [databases, postgres, theory]
created: 2026-09-25
status: evergreen
---

SQL defines four isolation levels; Postgres implements three distinct behaviours because \`READ UNCOMMITTED\` behaves like \`READ COMMITTED\`.

## Read committed

Default. Each statement sees a snapshot taken at statement start. Two reads in one transaction can return different values.

\`\`\`sql
BEGIN ISOLATION LEVEL READ COMMITTED;
SELECT balance FROM accounts WHERE id = 42;
-- another transaction commits a transfer here
SELECT balance FROM accounts WHERE id = 42;
COMMIT;
\`\`\`

## Repeatable read

One snapshot for the whole transaction. Concurrent updates to a row you later write raise \`40001\` (serialization failure); retry the transaction. See [[MVCC]] for how snapshots are stored.

## Serializable

Adds predicate locks and \`SSI\`. It can abort transactions that never touched the same row if their reads and writes form a dangerous structure.

| Level | Snapshot | Write conflicts | Phantom reads |
| --- | --- | --- | --- |
| Read committed | per statement | waits | possible |
| Repeatable read | per transaction | error 40001 | prevented |
| Serializable | per transaction | error 40001 | prevented |

> [!note] Our default
> The ledger uses read committed. Writes that must be consistent use explicit [[Row-level locks]] or [[Advisory locks]] for one-off jobs. See [[Database locks]] for the lock modes. #postgres #theory
`,

  'Idempotency keys': `---
title: Idempotency keys
aliases: [idempotency]
tags: [payments, api, reliability]
created: 2026-10-01
status: evergreen
---

Every mutating request to the payments API carries an \`Idempotency-Key\` header. We store the request hash and the first response; retries with the same key and body get the stored response instead of a second charge.

> [!important] Same key, different body
> Return \`422\` and do not execute. We saw a client reuse a key after fixing a typo in the amount; treating that as a repeat would have hidden a real bug.

## Storage

\`\`\`sql
CREATE TABLE idempotency_keys (
  key text PRIMARY KEY,
  request_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
\`\`\`

Keys expire after 24 hours. Long-running retries rely on the same key, which is why [[Zero-downtime migrations]] must not rewrite the key column mid-flight.

## Delivery

Exactly-once is a combination of at-least-once delivery plus these keys: [[Exactly-once delivery]]. The outbox worker records the key in the same transaction as the business row: [[Outbox pattern]].

## Incidents

The duplicate refunds in [[Incident 2026-11-04 ledger lag]] happened because the retry job generated a fresh key each attempt. #payments #reliability
`,

  'Outbox pattern': `---
title: Outbox pattern
aliases: [transactional outbox]
tags: [architecture, reliability, postgres]
created: 2026-10-03
status: growing
---

Write the business change and an \`outbox\` row in one database transaction. A separate relay publishes unsent rows and marks them sent. This avoids dual writes to Postgres and the message broker.

> [!tip] Relay at least once
> The relay may publish a message and crash before marking the row sent. Consumers must therefore be idempotent: [[Idempotency keys]].

## Sketch

| Step | Transaction | Side effect |
| --- | --- | --- |
| API handler | insert payment + outbox row | commit |
| Relay | select unsent rows, publish | mark sent |
| Consumer | apply effect once | ack |

\`\`\`sql
SELECT id, topic, payload
FROM outbox
WHERE sent_at IS NULL
ORDER BY id
LIMIT 100
FOR UPDATE SKIP LOCKED;
\`\`\`

\`FOR UPDATE SKIP LOCKED\` lets two relay workers run without blocking each other; it is a use of [[Row-level locks]]. Keep the relay single-flight per topic when ordering matters by taking an [[Advisory locks]] key.

## Open questions

Does the outbox belong in [[Halcyon Ledger architecture]] or in each service? How does it interact with [[Event sourcing]]? See also [[Exactly-once delivery|at-least-once plus dedupe]]. #architecture #reliability
`,

  'Exactly-once delivery': `---
title: Exactly-once delivery
aliases: [exactly once]
tags: [messaging, reliability]
created: 2026-10-05
status: evergreen
---

Exactly-once delivery over an unreliable network is a myth. What we can build is at-least-once delivery with idempotent consumers, which behaves as exactly-once processing.

> [!warning] Duplicate side effects
> A consumer that sends an email or calls a bank API must deduplicate before the side effect, not after. Use [[Idempotency keys]] stored in the same transaction as the effect.

## Where duplicates come from

- Producer retries after a timeout
- Broker redelivery after an unacked message
- Outbox relay restarting before marking rows sent, see [[Outbox pattern]]

\`\`\`python
def handle(message, db):
    if db.seen(message.id):
        return
    with db.transaction():
        db.record(message.id)
        apply_effect(message)
\`\`\`

Compare with [[Saga pattern]] for multi-step workflows and [[Distributed transactions]] for why two-phase commit was rejected here. #messaging #reliability
`,

  'Distributed transactions': `---
title: Distributed transactions
aliases: [2PC]
tags: [architecture, databases, theory]
created: 2026-10-08
status: seedling
---

Two-phase commit coordinates several databases, but participants hold locks while waiting for the coordinator and the coordinator is a single point of failure.

> [!question] Do we need 2PC?
> In Halcyon Ledger, no. We keep one Postgres database as the source of truth and use [[Saga pattern]] for side effects in other services.

## Comparison

| Approach | Consistency | Availability | Operational cost |
| --- | --- | --- | --- |
| 2PC | strong | blocking | high |
| Saga | eventual | high | compensation logic |
| Outbox | eventual | high | relay lag |

\`\`\`text
prepare -> vote -> commit
if any vote no: abort all
if coordinator dies after some commits: participants wait
\`\`\`

For single-database atomicity we rely on normal transactions and [[Transaction isolation levels]]. Practical alternative for cross-service work: [[Outbox pattern]]. #architecture #theory
`,

  'Saga pattern': `---
title: Saga pattern
aliases: [sagas]
tags: [architecture, reliability]
created: 2026-10-10
status: growing
---

A saga splits a business transaction into local transactions, each with a compensating action. If step 4 fails, steps 3, 2 and 1 are compensated in reverse order.

> [!example] Refund flow
> Charge card -> reserve credit -> write ledger entry. If the ledger write fails, release the credit then refund the card. Each step needs an [[Idempotency keys]] check before it repeats.

## Choreography vs orchestration

| Style | Coordinator | Easy to observe |
| --- | --- | --- |
| Choreography | none; events drive steps | harder |
| Orchestration | explicit state machine | easier |

\`\`\`yaml
steps:
  - name: charge
    compensate: refund
  - name: reserve_credit
    compensate: release_credit
  - name: write_ledger
    compensate: reverse_entry
\`\`\`

Compensations are not rollbacks: the charge really happened and the refund appears on the customer's statement. That is why [[Exactly-once delivery]] still matters. See [[Halcyon Ledger architecture]] and [[Distributed transactions]]. #architecture #reliability
`,

  'Event sourcing': `---
title: Event sourcing
aliases: [event log]
tags: [architecture, theory]
created: 2026-10-12
status: seedling
---

Store every state change as an immutable event and build current state by replaying them. The ledger already does this in miniature with double-entry rows.

> [!info] Not everything needs it
> Event sourcing makes audits easy and schema evolution hard. Priya's rule: use it where the history itself is the product.

## Trade-offs

| Benefit | Cost |
| --- | --- |
| complete audit trail | event versioning |
| rebuild projections | eventual consistency |
| natural fit for replay | storage growth |

\`\`\`sql
INSERT INTO ledger_events (account_id, kind, amount, recorded_at)
VALUES (42, 'transfer_out', 100, now());
\`\`\`

Snapshots reduce replay time; snapshots are just caches. Compare with the transactional [[Outbox pattern]] which carries events but keeps current state authoritative. The human side of the architecture debate is in [[Priya Raman]]. #architecture #theory
`,

  'Postgres extensions': `---
title: Postgres extensions
aliases: [pg extensions]
tags: [postgres, tooling]
created: 2026-10-15
status: growing
---

Extensions used on the Halcyon Ledger cluster. Everything here is installed through the migration pipeline, not by hand.

> [!warning] Locking cost
> \`CREATE EXTENSION\` can take locks depending on the extension. Install in a maintenance window and check [[Zero-downtime migrations]].

## Installed

| Extension | Use |
| --- | --- |
| \`pg_stat_statements\` | slow query ranking |
| \`pgcrypto\` | UUID and digest helpers |
| \`pageinspect\` | looking at tuple headers from [[MVCC]] |

\`\`\`sql
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
SELECT query, total_exec_time
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 10;
\`\`\`

\`pgbadger\` reads the logs offline. For connection-level pooling we use PgBouncer, see [[Connection pooling]]. #postgres #tooling
`,

  'Connection pooling': `---
title: Connection pooling
aliases: [PgBouncer]
tags: [postgres, operations]
created: 2026-10-17
status: growing
---

Each Postgres connection is a process. PgBouncer multiplexes many client connections onto a smaller set of server connections.

> [!caution] Transaction pooling changes assumptions
> In transaction mode, session state does not survive between transactions. Session-level [[Advisory locks]] and \`SET LOCAL\` work; plain \`SET\` and \`PREPARE\` do not.

## Modes

| Mode | Server connection held for | Safe for |
| --- | --- | --- |
| Session | whole client session | everything |
| Transaction | one transaction | most apps |
| Statement | one statement | simple queries |

\`\`\`ini
[pgbouncer]
pool_mode = transaction
default_pool_size = 20
max_client_conn = 400
\`\`\`

The ledger app uses transaction mode. Do not hold a pooled client open while waiting for an HTTP call; that starves the pool and interacts badly with [[Row-level locks]]. Sizing notes live with [[On-call runbook]]. #postgres #operations
`,

  'Zero-downtime migrations': `---
title: Zero-downtime migrations
aliases: [online migrations]
tags: [postgres, operations, migrations]
created: 2026-10-20
status: growing
---

Expand, migrate, contract. Add the new column nullable, backfill in batches, switch reads and writes, then drop the old column in a later release.

> [!warning] Avoid long locks
> \`ALTER TABLE ... ADD COLUMN ... DEFAULT now()\` rewrites the table on older Postgres versions; \`ALTER TABLE ... SET NOT NULL\` scans the table under \`ACCESS EXCLUSIVE\`. See [[Database locks#Lock modes]].

## Checklist

1. Add column with no default, or a constant default.
2. Add a \`CHECK ... NOT VALID\` constraint, then \`VALIDATE CONSTRAINT\`.
3. Backfill in batches of 5,000 with a pause.
4. Create indexes \`CONCURRENTLY\`.
5. Remove old code and column.

\`\`\`sql
ALTER TABLE ledger_entries
  ADD COLUMN idempotency_key text;

CREATE INDEX CONCURRENTLY idx_ledger_entries_idem
  ON ledger_entries (idempotency_key);
\`\`\`

The backfill job reads [[Idempotency keys]] and must be safe to rerun after a failure. Run it with an [[Advisory locks]] key so two deploy jobs cannot overlap. Extended notes: [[Postgres extensions]]. #postgres #migrations
`,

  'Incident 2026-11-04 ledger lag': `---
title: Incident 2026-11-04 ledger lag
aliases: [Nov 4 incident]
tags: [incident, payments, postgres]
created: 2026-11-04
status: resolved
---

Ledger entries lagged 38 minutes behind payments. Two retry workers replayed the same batches without a shared [[Idempotency keys]] check, and a long transaction blocked vacuum.

> [!abstract] Summary
> 214 duplicate ledger rows between 09:12 and 09:50 UTC. No customer was double charged at the card network. Cleanup removed 214 rows by reconciliation script at 11:40 UTC.

## Timeline

| Time (UTC) | Event |
| --- | --- |
| 09:12 | Pager: ledger lag > 5 min |
| 09:19 | Arjun and Priya join; see [[On-call runbook]] |
| 09:33 | Second retry worker found running on the old pod |
| 09:50 | Old pod drained, lag recovers |
| 11:40 | Duplicate rows removed |

## Contributing factors

- Retry worker generated a new key per attempt instead of reusing the request key; documented in [[Exactly-once delivery]].
- Backfill transaction held a lock; the duplicate rows then hit [[Row-level locks]] and deadlocked readers in [[Deadlocks]].
- The outbox relay was healthy; see [[Outbox pattern]].
- Long snapshot delayed cleanup; see [[MVCC]].

\`\`\`sql
-- Reconciliation query used during the incident
SELECT idempotency_key, count(*)
FROM ledger_entries
WHERE created_at BETWEEN '2026-11-04 09:00+00' AND '2026-11-04 10:00+00'
GROUP BY idempotency_key
HAVING count(*) > 1;
\`\`\`

Follow-up owner: [[Priya Raman]]. #incident #payments
`,

  'Halcyon Ledger architecture': `---
title: Halcyon Ledger architecture
aliases: [ledger architecture]
tags: [architecture, halcyon, overview]
created: 2026-10-22
status: growing
---

Halcyon Ledger is the double-entry ledger behind our payments product. One Postgres database is the source of truth; everything else is a projection.

> [!info] System shape
> API gateway -> ledger service -> Postgres -> outbox relay -> Kafka -> projections. See [[Outbox pattern]].

## Components

| Component | Responsibility | Owner |
| --- | --- | --- |
| ledger-api | writes entries, enforces [[Idempotency keys]] | Priya Raman |
| outbox-relay | publishes committed changes | Devon Iyer |
| reconciliation | nightly comparison against card processor | Mei Chen |

\`\`\`text
payments-api --POST /transfers--> ledger-api
ledger-api --transaction--> postgres
postgres --outbox--> outbox-relay --> projections
\`\`\`

## Decisions

- Keep one database; rejected [[Distributed transactions]].
- Use [[Saga pattern]] only for card-network side effects.
- Ledger rows are append-only, close to [[Event sourcing]].
- Schema changes follow [[Zero-downtime migrations]].

Open questions are tracked with [[Priya Raman]] and in [[Reading list]]. #architecture #halcyon
`,

  'Priya Raman': `---
title: Priya Raman
aliases: [Priya]
tags: [people, team]
created: 2026-09-30
status: evergreen
---

Priya is staff engineer on Halcyon Ledger and my main design reviewer. She wrote the original idempotency layer.

> [!quote] Design review, 12 Oct
> "If the retry path is not the same code as the first attempt, you have two implementations and one of them is untested."

## Topics we own together

- [[Idempotency keys]] and replay safety
- [[Halcyon Ledger architecture]]
- Post-incident follow-ups from [[Incident 2026-11-04 ledger lag]]

\`\`\`yaml
1on1:
  cadence: weekly
  next: 2026-12-29
  topics: [replay drill, on-call handover]
\`\`\`

She prefers [[Event sourcing]] for audit tables but agrees the outbox is enough for now ([[Outbox pattern]]). #people
`,

  'On-call runbook': `---
title: On-call runbook
aliases: [runbook]
tags: [operations, on-call]
created: 2026-10-25
status: growing
---

First 15 minutes of a ledger page. Stay calm, acknowledge the page, then follow the order below.

> [!warning] Do not replay yet
> Never start a manual replay until the duplicate guard is confirmed. Reuse the request [[Idempotency keys]]; do not invent new ones.

## Triage

1. Check dashboard: ledger lag, error rate, replication.
2. Open Postgres and look for blocked queries; see [[Deadlocks]].
3. Check relay lag and unsent rows in [[Outbox pattern]].
4. Run the nightly reconcile check: \`pg_try_advisory_lock\` from [[Advisory locks]].

\`\`\`bash
# Read-only look at waiting queries
psql "$DATABASE_URL" -c "select pid, wait_event_type, pg_blocking_pids(pid) from pg_stat_activity where wait_event_type = 'Lock';"
\`\`\`

## Past incidents

[[Incident 2026-11-04 ledger lag]] is the reference case for duplicate replay. Connection pressure usually traces to [[Connection pooling]]. For server health checks see [[Postgres extensions]]. #operations #on-call
`,

  'Reading list': `---
title: Reading list
aliases: [queue]
tags: [reading, links]
created: 2026-11-10
status: growing
---

Things to read properly over the winter break. One line each so I remember why it is here.

| Item | Why | Link |
| --- | --- | --- |
| Jepsen Postgres analyses | isolation anomalies | [[Transaction isolation levels]] |
| Architecture of open-source OLTP systems | compare designs | [[Halcyon Ledger architecture]] |
| "Designing Data-Intensive Applications" ch. 7 | locks and lost updates | [[Database locks]] |
| Martin Kleppmann on exactly-once | consumer dedupe | [[Exactly-once delivery]] |
| PostgreSQL docs: explicit locking | reference | [[Row-level locks]] |

> [!todo] Before the break
> Summarise two items here and delete the row. Add takeaways to the relevant note, not in a separate reading log.

\`\`\`text
priority:
  1. DDIA chapter 7
  2. Jepsen analyses
  3. Kleppmann talk
\`\`\`

Related rabbit holes: [[MVCC]], [[Saga pattern]], [[Event sourcing]]. #reading
`
};

const folder = path.join(out, 'notes');
fs.mkdirSync(folder, { recursive: true });

const titles = Object.keys(notes);
const escapeCsv = (value) => /[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value);
const rows = [['source', 'target', 'heading', 'alias', 'line', 'context'].join(',')];
const incoming = Object.fromEntries(titles.map((title) => [title, {}]));
let occurrences = 0;
const pairs = new Set();
let callouts = 0;
let tables = 0;
let codeBlocks = 0;
let inlineTags = 0;
let frontMatter = 0;

for (const [title, text] of Object.entries(notes)) {
  const file = path.join(folder, `${title}.md`);
  fs.writeFileSync(file, text, 'utf8');
  if (text.startsWith('---\n')) frontMatter++;
  callouts += (text.match(/^> \[![A-Za-z]+\]/gm) ?? []).length;
  tables += (text.match(/^\| ---/gm) ?? []).length;
  codeBlocks += Math.floor((text.match(/^```/gm) ?? []).length / 2);
  const withoutFrontMatter = text.replace(/^---\n[\s\S]*?\n---\n/, '');
  inlineTags += (withoutFrontMatter.match(/(^|\s)#[A-Za-z][\w/-]*/g) ?? []).length;

  const lines = text.split('\n');
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/\[\[([^\]]+)\]\]/g)) {
      const inner = match[1];
      const [targetPart, alias = ''] = inner.split('|');
      const [target, heading = ''] = targetPart.split('#');
      occurrences++;
      pairs.add(`${title} -> ${target}${heading ? `#${heading}` : ''}${alias ? `|${alias}` : ''}`);
      if (incoming[target]) {
        const key = `${title}${heading ? `#${heading}` : ''}${alias ? `|${alias}` : ''}`;
        incoming[target][key] = (incoming[target][key] ?? 0) + 1;
      }
      rows.push([title, target, heading, alias, index + 1, line.trim()].map(escapeCsv).join(','));
    }
  });
}

fs.writeFileSync(path.join(out, 'links-manifest.csv'), rows.join('\n') + '\n', 'utf8');

const summary = {
  notes: titles.length,
  files: `${folder}/<note title>.md`,
  frontMatterNotes: frontMatter,
  linkOccurrences: occurrences,
  uniqueLinkForms: pairs.size,
  callouts,
  tables,
  codeBlocks,
  footnoteSections: 0,
  inlineTags,
  manifestRows: rows.length - 1,
  incoming: Object.fromEntries(titles.map((title) => [title, incoming[title]]))
};
console.log(JSON.stringify(summary, null, 2));
