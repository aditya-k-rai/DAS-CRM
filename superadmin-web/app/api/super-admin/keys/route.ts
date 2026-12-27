import { NextResponse } from 'next/server';
import { formatBackendFetchError, getCandidateBackendUrls } from '@/lib/backendUrl';

export async function GET(req: Request) {
  const candidates = getCandidateBackendUrls(req);
  const authHeader = req.headers.get('authorization');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authHeader) headers['Authorization'] = authHeader;

  let lastErr: any = null;
  let lastHttpMsg = '';

  for (const backendUrl of candidates) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      const res = await fetch(`${backendUrl}/auth/super-admin/keys`, {
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        return NextResponse.json(data, {
          headers: { 'X-Data-Source': 'backend-db', 'X-Backend-Url': backendUrl },
        });
      }
      const errBody = await res.json().catch(() => ({}));
      lastHttpMsg = errBody?.message || errBody?.error || `HTTP ${res.status}`;
      if (res.status !== 404 && res.status < 500) {
        return NextResponse.json(
          { error: lastHttpMsg, code: 'BACKEND_ERROR' },
          { status: res.status },
        );
      }
    } catch (err: any) {
      lastErr = err;
    }
  }

  return NextResponse.json(
    {
      error: lastHttpMsg || formatBackendFetchError(lastErr, candidates),
      code: 'BACKEND_UNREACHABLE',
    },
    { status: 503 },
  );
}
