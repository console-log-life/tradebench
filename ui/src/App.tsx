import { useState } from 'react';
import { CrmPane } from './CrmPane';
import { AgentPane } from './AgentPane';
import { EvalPane } from './EvalPane';

export function App() {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <>
      <header className="top">
        <h1>TradeBench Studio</h1>
        <span className="sub">FieldDesk sandbox &middot; back-office agent &middot; eval harness</span>
        <span className="spacer" />
        <span className="sub">scored on the final state of the database</span>
      </header>
      <main className="grid">
        <CrmPane refreshKey={refreshKey} />
        <AgentPane onRan={() => setRefreshKey((k) => k + 1)} />
        <EvalPane />
      </main>
    </>
  );
}
