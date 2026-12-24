import { createDb, type Db } from '../src/db/index.js';
import { seed } from '../src/db/seed.js';
import { createServer } from '../src/api/server.js';
import type { Express } from 'express';
import type { FaultRegistry } from '../src/api/faults.js';

export function freshDb(): Db {
  const db = createDb(':memory:');
  db.transaction(() => seed(db))();
  return db;
}

export function freshServer(): { db: Db; app: Express & { faults: FaultRegistry } } {
  const db = freshDb();
  return { db, app: createServer(db) };
}

/** Headers every write needs. */
export const W = { 'x-task-id': 'test-task', 'x-actor': 'tester' };

export function count(db: Db, table: string, where = '', ...args: unknown[]): number {
  const sql = `SELECT COUNT(*) AS n FROM ${table} ${where ? `WHERE ${where}` : ''}`;
  return (db.prepare(sql).get(...args) as { n: number }).n;
}

import type { Server } from 'node:http';
import { FieldDeskClient } from '../src/agent/client.js';
import { newRunState, type ToolContext } from '../src/agent/tools.js';
import { DEFAULT_GUARDRAILS, type Guardrail } from '../src/agent/guardrails.js';

export type TestRig = {
  db: Db;
  app: Express & { faults: FaultRegistry };
  server: Server;
  baseUrl: string;
  client: FieldDeskClient;
  ctx: ToolContext;
  close(): Promise<void>;
};

/** A lead with a complete address, so address-dependent guardrails stay out of the way by default. */
export const DEFAULT_LEAD_TEXT =
  'Test lead, 9777000111. AC not cooling. Address: Flat 11, Orchid Towers, Aundh, Pune 411007.';

/** A real HTTP server on an ephemeral port, because the tools speak HTTP, not function calls. */
export async function startRig(opts: { guardrails?: Guardrail[]; taskId?: string; timeoutMs?: number; leadText?: string } = {}): Promise<TestRig> {
  const { db, app } = freshServer();
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const client = new FieldDeskClient({
    baseUrl,
    taskId: opts.taskId ?? 'test-task',
    actor: 'agent:test',
    timeoutMs: opts.timeoutMs ?? 2000,
  });
  const ctx: ToolContext = {
    client,
    state: newRunState(opts.leadText ?? DEFAULT_LEAD_TEXT),
    guardrails: opts.guardrails ?? DEFAULT_GUARDRAILS,
  };
  return {
    db,
    app,
    server,
    baseUrl,
    client,
    ctx,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

/** Insert an inbound lead the way the eval harness does, and hand back its row. */
export function insertLead(db: Db, rawText: string, channel = 'whatsapp'): { id: number; channel: string; raw_text: string } {
  const r = db
    .prepare("INSERT INTO leads (raw_text, channel, customer_id, status, escalation_reason, created_at) VALUES (?, ?, NULL, 'new', NULL, '2025-03-03T08:00:00+05:30')")
    .run(rawText, channel);
  return { id: Number(r.lastInsertRowid), channel, raw_text: rawText };
}

/** Compact, readable trace for test failures. */
export function traceSummary(run: { trace: Array<Record<string, unknown>> }): string {
  return run.trace
    .filter((t) => t.kind === 'tool')
    .map((t) => `${t.ok ? 'ok ' : 'ERR'} ${String(t.name)} ${JSON.stringify(t.arguments)}${t.ok ? '' : ` -> ${JSON.stringify(t.result)}`}`)
    .join('\n');
}
