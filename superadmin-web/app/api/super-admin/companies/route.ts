import { NextResponse } from 'next/server';
import {
  BackendAttemptInfo,
  formatBackendAttempts,
  getCandidateBackendUrls,
  isRenderNoServerResponse,
} from '@/lib/backendUrl';

export const maxDuration = 60;

export async function GET(req: Request) {
  const candidates = getCandidateBackendUrls(req);
  const authHeader = req.headers.get('authorization');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authHeader) headers['Authorization'] = authHeader;

  const attempts: BackendAttemptInfo[] = [];
  let lastHttpStatus = 0;

  for (const backendUrl of candidates) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);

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

      if (isRenderNoServerResponse(res)) {
        attempts.push({
          url: backendUrl,
          status: 404,
          reason: 'HTTP 404 (Render service not found / inactive)',
          isRenderNoServer: true,
        });
        continue;
      }

      lastHttpStatus = res.status;
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.message || errBody?.error || `HTTP ${res.status}`;
      if (res.status !== 404 && res.status < 500) {
        return NextResponse.json(
          { error: msg, code: 'BACKEND_ERROR' },
          { status: res.status },
        );
      }
      attempts.push({ url: backendUrl, status: res.status, reason: msg });
    } catch (err: any) {
      const causeCode = err?.cause?.code || err?.code || '';
      const msg =
        err?.name === 'AbortError'
          ? 'Timed out waiting for backend response'
          : `${err?.message || 'Network error'}${causeCode ? ` (${causeCode})` : ''}`;
      attempts.push({ url: backendUrl, reason: msg });
    }
  }

  return NextResponse.json(
    {
      error: formatBackendAttempts(attempts),
      code: 'BACKEND_UNREACHABLE',
    },
    { status: lastHttpStatus >= 400 && lastHttpStatus < 500 ? lastHttpStatus : 503 },
  );
}
