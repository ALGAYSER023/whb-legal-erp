const base = '/api';

export type Json = Record<string, any>;

async function request(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(base + path, {
    credentials: 'same-origin',
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) throw new Error(data?.error || `خطأ ${res.status}`);
  return data;
}

export const api = {
  get: (path: string) => request(path),
  post: (path: string, body?: unknown) => request(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  patch: (path: string, body: unknown) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: (path: string, body: unknown) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
  del: (path: string) => request(path, { method: 'DELETE' }),
  upload: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(base + '/files', { method: 'POST', body: form, credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'فشل رفع الملف');
    return data as { key: string; size: number; mime: string };
  },
};

export const fileUrl = (key: string) => `${base}/files/${key.split('/').map(encodeURIComponent).join('/')}`;

export const fmtMoney = (n: number | string | null | undefined) =>
  new Intl.NumberFormat('ar-LY', { maximumFractionDigits: 2 }).format(Number(n || 0));

export const fmtDate = (v: string | null | undefined) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return new Intl.DateTimeFormat('ar-LY', { dateStyle: 'medium' }).format(d);
};
