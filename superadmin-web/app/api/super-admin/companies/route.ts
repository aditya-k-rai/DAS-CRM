import { NextResponse } from 'next/server';
import { formatBackendFetchError, getCandidateBackendUrls } from '@/lib/backendUrl';

export async function GET(req: Request) {
  const candidates = getCandidateBackendUrls(req);
  const authHeader = req.headers.get('authorization');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authHeader) headers['Authorization'] = authHeader;

  let lastErr: any = null;
  let lastHttpStatus = 0;
  let lastHttpMsg = '';

  for (const backendUrl of candidates) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      const res = await fetch(`${backendUrl}/auth/super-admin/companies`, {
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          const mapped = data.map((c: any) => {
            const seatsUsed = Math.max(c.seatsUsed ?? 0, 1);
            const totalUsersCount = Math.max(c.totalUsersCount ?? 0, 1);
            return {
              ...c,
              seatsUsed,
              totalUsersCount,
            };
          });
          return NextResponse.json(mapped, {
            headers: {
              'X-Data-Source': 'backend-db',
              'X-Backend-Url': backendUrl,
            },
          });
        }
      }

      lastHttpStatus = res.status;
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
      error: lastHttpMsg
        ? `Backend returned error (${lastHttpMsg})`
        : formatBackendFetchError(lastErr, candidates),
      code: 'BACKEND_UNREACHABLE',
    },
    { status: lastHttpStatus >= 400 && lastHttpStatus < 500 ? lastHttpStatus : 503 },
  );
}
