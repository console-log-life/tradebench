/** Thin HTTP client for the FieldDesk API. It reports failures; it never hides them. */

export type ApiFailure = { code: string; message: string; details?: unknown };

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: ApiFailure };

export type ClientOptions = {
  baseUrl: string;
  /** Stamped on every write so the audit log can attribute it. */
  taskId: string;
  actor: string;
  adminToken?: string;
  /** Per-request deadline in ms. Injected timeouts are meant to trip this. */
  timeoutMs?: number;
};

export class FieldDeskClient {
  /** Every HTTP call the client made, in order. Useful for traces and for tests. */
  readonly calls: Array<{ method: string; path: string; status: number; ms: number }> = [];

  constructor(private readonly options: ClientOptions) {}

  get baseUrl(): string {
    return this.options.baseUrl;
  }

  async get<T>(path: string): Promise<ApiResult<T>> {
    return this.request<T>('GET', path);
  }

  async post<T>(path: string, body: unknown): Promise<ApiResult<T>> {
    return this.request<T>('POST', path, body);
  }

  async patch<T>(path: string, body: unknown): Promise<ApiResult<T>> {
    return this.request<T>('PATCH', path, body);
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const started = Date.now();
    const controller = new AbortController();
    const timeoutMs = this.options.timeoutMs ?? 4000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${this.options.baseUrl}${path}`, {
        method,
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          'x-task-id': this.options.taskId,
          'x-actor': this.options.actor,
          ...(this.options.adminToken ? { 'x-admin-token': this.options.adminToken } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

      const text = await res.text();
      const parsed: unknown = text ? JSON.parse(text) : null;
      this.calls.push({ method, path, status: res.status, ms: Date.now() - started });

      if (!res.ok) {
        const err = (parsed as { error?: ApiFailure } | null)?.error;
        return {
          ok: false,
          status: res.status,
          error: err ?? { code: 'http_error', message: `HTTP ${res.status}` },
        };
      }
      return { ok: true, status: res.status, data: parsed as T };
    } catch (e) {
      const aborted = e instanceof Error && e.name === 'AbortError';
      this.calls.push({ method, path, status: 0, ms: Date.now() - started });
      return {
        ok: false,
        status: 0,
        error: aborted
          ? { code: 'timeout', message: `no response from FieldDesk within ${timeoutMs}ms` }
          : { code: 'network_error', message: e instanceof Error ? e.message : String(e) },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Walk a paginated endpoint to the end. The API caps page_size at 50. */
  async getAll<T>(path: string, pageSize = 50, maxPages = 20): Promise<ApiResult<T[]>> {
    const out: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const sep = path.includes('?') ? '&' : '?';
      const res = await this.get<{ data: T[]; has_more: boolean }>(`${path}${sep}page=${page}&page_size=${pageSize}`);
      if (!res.ok) return res;
      out.push(...res.data.data);
      if (!res.data.has_more) break;
    }
    return { ok: true, status: 200, data: out };
  }
}
