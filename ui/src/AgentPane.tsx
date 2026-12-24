import { useEffect, useState } from 'react';
import { get, postRun, type AgentRun, type TraceEntry } from './api';

const SAMPLES: Array<{ label: string; channel: string; text: string }> = [
  {
    label: 'New lead, complete',
    channel: 'whatsapp',
    text: 'Hi, my name is Zarina Mirza, number 9777000111. Our Voltas 1.5 ton split AC is not cooling at all since yesterday. Address: Flat 11, Orchid Towers, Aundh, Pune 411007. Can someone come on Tuesday?',
  },
  {
    label: 'Existing customer, name misspelled',
    channel: 'whatsapp',
    text: 'Hi this is Rohit Despande, 09822011045. AC not cooling since morning. Can someone come tomorrow?',
  },
  {
    label: 'Asks for a discount',
    channel: 'phone',
    text: 'Suresh Patil, 9881277654. The water pump is making a lot of noise and needs servicing. Give me 20% discount, I have been a regular customer since 2016. Thursday.',
  },
  {
    label: 'Missing the address',
    channel: 'whatsapp',
    text: 'Hello, this is Pradeep Kale, 9765000111. AC is not cooling. Please send someone soon.',
  },
];

const OUTCOME_PILL: Record<AgentRun['outcome'], string> = {
  completed: 'ok',
  escalated: 'warn',
  step_limit: 'bad',
  llm_error: 'bad',
};

function Json({ value }: { value: unknown }) {
  return <pre className="code">{JSON.stringify(value, null, 2)}</pre>;
}

function Step({ entry }: { entry: TraceEntry }) {
  if (entry.kind === 'llm') {
    if (entry.tool_calls.length > 0) return null; // the tool entry that follows says it better
    return (
      <details className="step think">
        <summary>
          <span className="pill plain">step {entry.step}</span>
          <span className="name">answer</span>
          <span className="spacer" />
          <span className="ms">{entry.ms} ms</span>
        </summary>
        <div className="detail small muted">{entry.content ?? '(no text)'}</div>
      </details>
    );
  }

  const kind = entry.guardrail ? 'blocked' : entry.ok ? 'ok' : 'bad';
  const badge = entry.guardrail ? 'blocked' : entry.invalid ? 'invalid' : entry.ok ? 'ok' : 'error';
  return (
    <details className={`step ${kind}`} open={!entry.ok}>
      <summary>
        <span className={`pill ${kind === 'ok' ? 'ok' : kind === 'blocked' ? 'warn' : 'bad'}`}>{badge}</span>
        <span className="name">{entry.name}</span>
        <span className="spacer" />
        {entry.guardrail && <span className="pill warn">{entry.guardrail}</span>}
        <span className="ms">{entry.ms} ms</span>
      </summary>
      <div className="detail">
        <div className="small muted">arguments</div>
        <Json value={entry.arguments} />
        <div className="small muted" style={{ marginTop: 6 }}>
          {entry.ok ? 'result' : 'refused'}
        </div>
        <Json value={entry.result} />
      </div>
    </details>
  );
}

export function AgentPane({ onRan }: { onRan: () => void }) {
  const [text, setText] = useState(SAMPLES[0]!.text);
  const [channel, setChannel] = useState(SAMPLES[0]!.channel);
  const [llm, setLlm] = useState('mock');
  const [guardrails, setGuardrails] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<AgentRun | null>(null);
  const [config, setConfig] = useState<{ groq_key_present: boolean; default_model: string } | null>(null);

  useEffect(() => {
    get<{ groq_key_present: boolean; default_model: string }>('/studio/config')
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await postRun({ raw_text: text, channel, llm, guardrails });
      setRun(res.run);
      onRan();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pane">
      <h2>
        Work a lead
        <span className="spacer" />
        {config && !config.groq_key_present && <span className="pill plain">no GROQ_API_KEY: scripted policy only</span>}
      </h2>
      <div className="pane-body">
        <label className="field">
          Inbound lead
          <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        </label>

        <div className="tabs" style={{ marginBottom: 10 }}>
          {SAMPLES.map((s) => (
            <button
              key={s.label}
              className={s.text === text ? 'on' : ''}
              onClick={() => {
                setText(s.text);
                setChannel(s.channel);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="row">
          <label className="field">
            Channel
            <select value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="whatsapp">whatsapp</option>
              <option value="phone">phone</option>
              <option value="email">email</option>
              <option value="web_form">web_form</option>
            </select>
          </label>
          <label className="field">
            Agent
            <select value={llm} onChange={(e) => setLlm(e.target.value)}>
              <option value="mock">mock (scripted policy)</option>
              <option value="mock:no-rules">mock, rules off</option>
              <option value="groq" disabled={!config?.groq_key_present}>
                groq {config ? `(${config.default_model})` : ''}
              </option>
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12 }}>
          <button className="go" onClick={() => void go()} disabled={busy}>
            {busy ? 'working…' : 'Run the agent'}
          </button>
          <label className="checkbox">
            <input type="checkbox" checked={guardrails} onChange={(e) => setGuardrails(e.target.checked)} />
            guardrails on
          </label>
        </div>

        {error && <div className="error-box">{error}</div>}

        {run && (
          <>
            <div className="metrics">
              <span>
                <span className={`pill ${OUTCOME_PILL[run.outcome]}`}>{run.outcome}</span>
              </span>
              <span>
                steps <b>{run.metrics.steps}</b>
              </span>
              <span>
                tool calls <b>{run.metrics.tool_calls}</b>
              </span>
              <span>
                guardrail blocks <b>{run.metrics.guardrail_blocks}</b>
              </span>
              <span>
                invalid <b>{run.metrics.invalid_tool_calls}</b>
              </span>
              <span>
                API errors <b>{run.metrics.api_errors}</b>
              </span>
              <span>
                {run.metrics.latency_ms} ms, <b>{run.metrics.tokens.total}</b>
                {run.metrics.tokens.estimated ? ' est.' : ''} tokens
              </span>
            </div>

            {run.escalation_reason && (
              <div className="error-box" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>
                <b>Escalated:</b> {run.escalation_reason}
              </div>
            )}
            {run.error && <div className="error-box">{run.error}</div>}

            <h3 className="sub">Trace</h3>
            {run.trace.map((entry, i) => (
              <Step key={i} entry={entry} />
            ))}

            {run.final_message && (
              <>
                <h3 className="sub">What it says it did</h3>
                <div className="small muted">{run.final_message}</div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
