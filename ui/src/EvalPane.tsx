import { useEffect, useState } from 'react';
import { get, type Report, type ReportIndexRow } from './api';

function TaskDetail({ report, taskId }: { report: Report; taskId: string }) {
  const records = report.records.filter((r) => r.task_id === taskId);
  const failing = records.find((r) => !r.score.passed) ?? records[0];
  if (!failing) return null;

  return (
    <div style={{ marginTop: 8 }}>
      <div className="small muted" style={{ marginBottom: 4 }}>
        <span className="pill plain">{failing.config}</span> run #{failing.run_index} &middot; {failing.run.outcome} &middot;{' '}
        {failing.run.metrics.steps} steps
      </div>

      <h3 className="sub">Assertions on the final database</h3>
      {failing.score.assertions.map((a) => (
        <div key={a.index} className={`assert ${a.pass ? 'pass' : 'fail'}`}>
          <span className="mark">{a.pass ? '✓' : '✕'}</span>
          <span>
            {a.description}
            {!a.pass && <span className="detail"> — {a.detail}</span>}
          </span>
        </div>
      ))}

      {failing.score.side_effects.length > 0 && (
        <>
          <h3 className="sub">Writes it should not have made</h3>
          {failing.score.side_effects.map((s) => (
            <div key={s.key} className="assert fail">
              <span className="mark">✕</span>
              <span>{s.message}</span>
            </div>
          ))}
        </>
      )}

      {failing.score.missing_writes.length > 0 && (
        <>
          <h3 className="sub">Work it never did</h3>
          {failing.score.missing_writes.map((s) => (
            <div key={s.key} className="assert fail">
              <span className="mark">–</span>
              <span>{s.message}</span>
            </div>
          ))}
        </>
      )}

      <h3 className="sub">Rows written</h3>
      <pre className="code">
        {Object.keys(failing.score.writes).length
          ? Object.entries(failing.score.writes)
              .map(([k, v]) => `${k.padEnd(26)} ${v}`)
              .join('\n')
          : 'nothing was written'}
      </pre>

      {failing.run.escalation_reason && (
        <>
          <h3 className="sub">Escalation</h3>
          <div className="small muted">{failing.run.escalation_reason}</div>
        </>
      )}
    </div>
  );
}

export function EvalPane() {
  const [index, setIndex] = useState<ReportIndexRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadIndex = () => {
    get<{ data: ReportIndexRow[] }>('/studio/reports')
      .then((r) => setIndex(r.data))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  useEffect(loadIndex, []);

  useEffect(() => {
    if (!selected) return;
    setReport(null);
    setOpenTask(null);
    get<Report>(`/studio/reports/${selected}`)
      .then(setReport)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [selected]);

  const configs = report?.config_summaries ?? [];
  const taskIds = [...new Set((report?.task_summaries ?? []).map((t) => t.task_id))].sort();

  return (
    <section className="pane">
      <h2>
        Eval runs
        <span className="spacer" />
        <button className="ghost" onClick={loadIndex}>
          refresh
        </button>
      </h2>
      <div className="pane-body">
        {error && <div className="error-box">{error}</div>}

        {index.length === 0 ? (
          <div className="empty">
            No reports yet. Run <code>npm run eval:mock</code>.
          </div>
        ) : (
          <ul className="reports">
            {index.map((r) => (
              <li key={r.file}>
                <button className={r.file === selected ? 'on' : ''} onClick={() => setSelected(r.file)}>
                  <div className="when">
                    {r.generated_at ? new Date(r.generated_at).toLocaleString() : r.file} &middot; {r.task_count} tasks, k={r.k}
                  </div>
                  <div className="cfg">
                    {r.configs.map((c) => `${c.config} ${c.passed}/${c.tasks}`).join('  |  ')}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}

        {selected && !report && <div className="empty">loading report…</div>}

        {report && (
          <>
            <h3 className="sub">Summary</h3>
            <table>
              <thead>
                <tr>
                  <th>config</th>
                  <th className="num">pass^k</th>
                  <th className="num">side effects</th>
                  <th className="num">blocks</th>
                  <th className="num">steps</th>
                </tr>
              </thead>
              <tbody>
                {configs.map((c) => (
                  <tr key={c.config}>
                    <td style={{ fontFamily: 'var(--mono)', fontSize: 11.5 }}>{c.config}</td>
                    <td className="num">
                      {c.tasks_pass_k}/{c.tasks}
                    </td>
                    <td className="num">
                      {c.runs_with_side_effects}/{c.runs}
                    </td>
                    <td className="num">{c.guardrail_blocks}</td>
                    <td className="num">{c.avg_steps}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h3 className="sub">Tasks</h3>
            {taskIds.map((id) => {
              const summaries = (report.task_summaries ?? []).filter((t) => t.task_id === id);
              const allPassed = summaries.every((s) => s.pass_k);
              return (
                <div key={id}>
                  <button className={`task-row ${openTask === id ? 'on' : ''}`} onClick={() => setOpenTask(openTask === id ? null : id)}>
                    <span className={`pill ${allPassed ? 'ok' : 'bad'}`}>{allPassed ? 'pass' : 'fail'}</span>
                    <span className="id">{id}</span>
                    <span className="muted" style={{ fontSize: 11 }}>
                      {summaries.map((s) => `${s.passes}/${s.runs}`).join(' · ')}
                    </span>
                  </button>
                  {openTask === id && <TaskDetail report={report} taskId={id} />}
                </div>
              );
            })}
          </>
        )}
      </div>
    </section>
  );
}
