import express, { type Express } from 'express';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import type { Db } from '../db/index.js';
import { FieldDeskClient } from '../agent/client.js';
import { runAgent } from '../agent/loop.js';
import { createLlm, hasGroqKey, DEFAULT_MODEL } from '../agent/llm/index.js';
import { DEFAULT_GUARDRAILS } from '../agent/guardrails.js';
import { toolDefinitionsForLlm } from '../agent/tools.js';
import { loadTasks } from '../eval/task.js';

/**
 * Routes the studio UI needs on top of the FieldDesk API: run the agent on a
 * pasted lead, and read the eval reports off disk.
 */

const REPORTS_DIR = resolve(process.cwd(), 'reports');

export function mountStudio(app: Express, db: Db, getPort: () => number): void {
  app.get('/studio/config', (_req, res) => {
    res.json({
      groq_key_present: hasGroqKey(),
      default_model: process.env.TRADEBENCH_MODEL || DEFAULT_MODEL,
      tools: toolDefinitionsForLlm().map((t) => t.function.name),
      guardrails: DEFAULT_GUARDRAILS.map((g) => ({ name: g.name, applies_to: g.appliesTo })),
      task_count: loadTasks().length,
    });
  });

  app.post('/studio/run', async (req, res) => {
    const body = (req.body ?? {}) as { raw_text?: string; channel?: string; llm?: string; guardrails?: boolean };
    const rawText = (body.raw_text ?? '').trim();
    if (rawText.length < 10) {
      res.status(422).json({ error: { code: 'bad_lead', message: 'Paste a lead of at least 10 characters.' } });
      return;
    }
    const channel = ['phone', 'whatsapp', 'email', 'web_form'].includes(body.channel ?? '') ? body.channel! : 'whatsapp';
    const llmSpec = body.llm ?? 'mock';
    if (llmSpec.startsWith('groq') && !hasGroqKey()) {
      res.status(422).json({ error: { code: 'no_key', message: 'GROQ_API_KEY is not set, so only the scripted policy is available.' } });
      return;
    }

    const taskId = `studio-${Date.now()}`;
    const inserted = db
      .prepare(
        "INSERT INTO leads (raw_text, channel, customer_id, status, escalation_reason, created_at) VALUES (?, ?, NULL, 'new', NULL, datetime('now'))",
      )
      .run(rawText, channel);
    const lead = { id: Number(inserted.lastInsertRowid), channel, raw_text: rawText };

    try {
      const run = await runAgent({
        client: new FieldDeskClient({
          baseUrl: `http://127.0.0.1:${getPort()}`,
          taskId,
          actor: 'agent:studio',
          timeoutMs: 15_000,
        }),
        llm: createLlm(llmSpec),
        taskId,
        lead,
        guardrails: body.guardrails === false ? [] : DEFAULT_GUARDRAILS,
      });
      const writes = db
        .prepare(
          'SELECT table_name, action, COUNT(*) AS n FROM audit_log WHERE task_id = ? GROUP BY table_name, action ORDER BY table_name',
        )
        .all(taskId);
      res.json({ lead, run, writes });
    } catch (e) {
      res.status(500).json({ error: { code: 'run_failed', message: e instanceof Error ? e.message : String(e) } });
    }
  });

  app.get('/studio/reports', (_req, res) => {
    if (!existsSync(REPORTS_DIR)) {
      res.json({ data: [] });
      return;
    }
    const files = readdirSync(REPORTS_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse();
    const data = files.map((file) => {
      try {
        const parsed = JSON.parse(readFileSync(resolve(REPORTS_DIR, file), 'utf8')) as {
          generated_at?: string;
          k?: number;
          task_count?: number;
          config_summaries?: Array<{ config: string; tasks_pass_k: number; tasks: number }>;
        };
        return {
          file,
          generated_at: parsed.generated_at ?? '',
          k: parsed.k ?? 0,
          task_count: parsed.task_count ?? 0,
          configs: (parsed.config_summaries ?? []).map((c) => ({
            config: c.config,
            passed: c.tasks_pass_k,
            tasks: c.tasks,
          })),
        };
      } catch {
        return { file, generated_at: '', k: 0, task_count: 0, configs: [], unreadable: true };
      }
    });
    res.json({ data });
  });

  app.get('/studio/reports/:file', (req, res) => {
    const file = basename(req.params.file);
    const path = resolve(REPORTS_DIR, file);
    if (!file.endsWith('.json') || !existsSync(path)) {
      res.status(404).json({ error: { code: 'report_not_found', message: `no report ${file}` } });
      return;
    }
    res.type('application/json').send(readFileSync(path, 'utf8'));
  });

  app.get('/studio/tasks', (_req, res) => {
    res.json({
      data: loadTasks().map((t) => ({
        id: t.id,
        category: t.category,
        description: t.description,
        snapshot: t.snapshot,
        lead: t.lead,
        assertion_count: t.assertions.length,
      })),
    });
  });

  // Serve the built UI if it is there, so one command gives you the whole thing.
  const uiDist = resolve(process.cwd(), 'ui', 'dist');
  if (existsSync(uiDist)) {
    app.use(express.static(uiDist));
  }
}
