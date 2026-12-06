import { keyOf, type Data, type Kind, type Remote, type Rows } from '../src/shared/cloud/sync';

/** The account, in memory: server clock stamps every write. */
export class FakeRemote implements Remote {
  rows = new Map<string, Rows[Kind]>(); private t = Date.parse('2026-12-06T00:00:00Z');
  private stamp() { this.t += 1000; return new Date(this.t).toISOString(); }
  async pull<K extends Kind>(kind: K, since: string | null) {
    return [...this.rows.entries()].filter(([k, r]) => k.startsWith(`${kind}/`) && (!since || r.updated_at > since)).map(([, r]) => structuredClone(r) as Rows[K]);
  }
  async insert<K extends Kind>(kind: K, data: Data<K>) {
    const k = `${kind}/${keyOf(kind, data)}`; if (this.rows.has(k)) return null;
    const r = { ...structuredClone(data), updated_at: this.stamp() } as unknown as Rows[K]; this.rows.set(k, r); return structuredClone(r);
  }
  async update<K extends Kind>(kind: K, key: string, base: string, data: Data<K>) {
    const k = `${kind}/${key}`; const cur = this.rows.get(k); if (!cur || cur.updated_at !== base) return null;
    const r = { ...structuredClone(data), updated_at: this.stamp() } as unknown as Rows[K]; this.rows.set(k, r); return structuredClone(r);
  }
  async get<K extends Kind>(kind: K, key: string) { const r = this.rows.get(`${kind}/${key}`); return r ? (structuredClone(r) as Rows[K]) : null; }
}

