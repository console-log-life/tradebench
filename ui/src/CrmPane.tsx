import { useCallback, useEffect, useState } from 'react';
import { getList } from './api';

type Tab = 'customers' | 'jobs' | 'inventory' | 'purchase-orders' | 'estimates';

const TABS: Array<{ key: Tab; label: string; path: string }> = [
  { key: 'customers', label: 'Customers', path: '/api/customers?page_size=50' },
  { key: 'jobs', label: 'Jobs', path: '/api/jobs?page_size=50' },
  { key: 'estimates', label: 'Estimates', path: '/api/estimates?page_size=50' },
  { key: 'inventory', label: 'Inventory', path: '/api/inventory?below_reorder=1&page_size=50' },
  { key: 'purchase-orders', label: 'POs', path: '/api/purchase-orders?page_size=50' },
];

const money = (paise: unknown) =>
  typeof paise === 'number' ? `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '';

const COLUMNS: Record<Tab, Array<{ key: string; label: string; render?: (row: Row) => React.ReactNode; num?: boolean }>> = {
  customers: [
    { key: 'id', label: '#', num: true },
    { key: 'name', label: 'Name' },
    { key: 'phone', label: 'Phone' },
    { key: 'source', label: 'Source' },
  ],
  jobs: [
    { key: 'id', label: '#', num: true },
    { key: 'title', label: 'Job' },
    { key: 'trade', label: 'Trade' },
    { key: 'status', label: 'Status', render: (r) => <span className={`pill ${r.status === 'scheduled' ? 'ok' : 'plain'}`}>{String(r.status)}</span> },
  ],
  estimates: [
    { key: 'id', label: '#', num: true },
    { key: 'job_id', label: 'Job', num: true },
    { key: 'total_paise', label: 'Total', num: true, render: (r) => money(r.total_paise) },
    { key: 'status', label: 'Status' },
  ],
  inventory: [
    { key: 'sku', label: 'SKU' },
    { key: 'name', label: 'Part' },
    { key: 'on_hand', label: 'On hand', num: true },
    { key: 'reorder_point', label: 'Reorder at', num: true },
  ],
  'purchase-orders': [
    { key: 'id', label: '#', num: true },
    { key: 'sku', label: 'SKU' },
    { key: 'qty', label: 'Qty', num: true },
    { key: 'total_paise', label: 'Total', num: true, render: (r) => money(r.total_paise) },
  ],
};

type Row = Record<string, unknown>;

export function CrmPane({ refreshKey }: { refreshKey: number }) {
  const [tab, setTab] = useState<Tab>('customers');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const entry = TABS.find((t) => t.key === tab)!;
    setLoading(true);
    try {
      const res = await getList<Row>(entry.path);
      setRows(res.data);
      setTotal(res.total);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const columns = COLUMNS[tab];

  return (
    <section className="pane">
      <h2>
        FieldDesk
        <span className="spacer" />
        <button className="ghost" onClick={() => void load()} disabled={loading}>
          {loading ? 'loading…' : 'refresh'}
        </button>
      </h2>
      <div className="pane-body">
        <div className="tabs" style={{ marginBottom: 10 }}>
          {TABS.map((t) => (
            <button key={t.key} className={t.key === tab ? 'on' : ''} onClick={() => setTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>

        {error && <div className="error-box">{error}</div>}

        <div className="muted small" style={{ marginBottom: 6 }}>
          {tab === 'inventory' ? `${total} part(s) at or below the reorder point` : `${total} row(s)`}
          {rows.length < total ? `, showing the first ${rows.length}` : ''}
        </div>

        {rows.length === 0 && !error ? (
          <div className="empty">
            {tab === 'inventory' ? 'Everything is in stock.' : tab === 'purchase-orders' ? 'No purchase orders yet.' : 'Nothing here yet.'}
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={c.num ? 'num' : ''}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={String(row.id ?? row.sku ?? i)}>
                  {columns.map((c) => (
                    <td key={c.key} className={c.num ? 'num' : ''}>
                      {c.render ? c.render(row) : String(row[c.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
