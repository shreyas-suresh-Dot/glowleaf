// Minimal Supabase REST client (server only, service-role key).
const url = () => process.env.SUPABASE_URL || '';
const key = () => process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export function dbConfigured(): boolean { return !!(url() && key()); }

async function call(path: string, init: RequestInit & { prefer?: string } = {}) {
  const { prefer, ...rest } = init;
  const res = await fetch(`${url()}/rest/v1/${path}`, {
    ...rest,
    headers: {
      apikey: key(), Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json',
      Prefer: prefer || 'return=representation',
    },
    cache: 'no-store',
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Database error ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

export const dbSelect = (table: string, query: string) => call(`${table}?${query}`);
export const dbInsert = (table: string, row: any) => call(table, { method: 'POST', body: JSON.stringify(row) });
export const dbUpsert = (table: string, row: any) => call(table, { method: 'POST', body: JSON.stringify(row), prefer: 'resolution=merge-duplicates,return=representation' });
export const dbUpdate = (table: string, query: string, patch: any) => call(`${table}?${query}`, { method: 'PATCH', body: JSON.stringify(patch) });
