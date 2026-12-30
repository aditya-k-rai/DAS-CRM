import { NextResponse } from 'next/server';
import { updateStoredCompanyExpiry } from '@/lib/superAdminStore';
import {
  BackendAttemptInfo,
  formatBackendAttempts,
  getCandidateBackendUrls,
  isRenderNoServerResponse,
} from '@/lib/backendUrl';

export const maxDuration = 60;

async function tryExtendOnBackend(
  backendUrl: string,
  id: string,
  headers: Record<string, string>,
  payload: {
    expiryDate: string;
    registrationKey?: string;
    companyName?: string;
    reason?: string;
  },
): Promise<
  | { ok: true; data: any }
  | { ok: false; fatalStatus?: number; fatalMessage?: string; attempt: BackendAttemptInfo }
> {
  const cleanDate = payload.expiryDate.includes('T')
    ? payload.expiryDate.split('T')[0]
    : payload.expiryDate;
  const targetTime = new Date(`${cleanDate}T23:59:59.999Z`).getTime();
  const isStillActive = !isNaN(targetTime) && targetTime > Date.now();
  const diffDays = !isNaN(targetTime)
    ? Math.max(0, Math.ceil((targetTime - Date.now()) / (1000 * 60 * 60 * 24)))
    : 30;

  const subRoutes: Array<{ url: string; method: 'PATCH' | 'PUT'; body: any }> = [
    {
      url: `${backendUrl}/auth/super-admin/companies/${encodeURIComponent(id)}/expiry`,
      method: 'PATCH',
      body: payload,
    },
    {
      url: `${backendUrl}/auth/super-admin/companies/${encodeURIComponent(id)}`,
      method: 'PATCH',
      body: {
        expiryDate: cleanDate,
        name: payload.companyName,
        companyName: payload.companyName,
        registrationKey: payload.registrationKey,
        isActive: isStillActive,
      },
    },
    {
      url: `${backendUrl}/auth/super-admin/companies/${encodeURIComponent(id)}`,
      method: 'PUT',
      body: {
        expiryDate: cleanDate,
        name: payload.companyName,
        companyName: payload.companyName,
        registrationKey: payload.registrationKey,
        isActive: isStillActive,
      },
    },
  ];

  if (payload.registrationKey && payload.registrationKey !== 'N/A') {
    subRoutes.push({
      url: `${backendUrl}/auth/super-admin/keys/company/${encodeURIComponent(payload.registrationKey)}/expiry`,
      method: 'PATCH',
      body: { expiryDate: cleanDate },
    });
  }

  let lastRouteStatus = 404;
  let lastRouteMsg = 'HTTP 404';

  for (let i = 0; i < subRoutes.length; i++) {
    const target = subRoutes[i];
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), i === 0 ? 30000 : 15000);
    try {
      const res = await fetch(target.url, {
        method: target.method,
        headers,
        body: JSON.stringify(target.body),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const backendData = await res.json().catch(() => ({}));
        return {
          ok: true,
          data: {
            ...backendData,
            expiryDate: backendData?.expiryDate || cleanDate,
            isExpired: backendData?.isExpired ?? !isStillActive,
            trialDaysLeft: backendData?.trialDaysLeft ?? diffDays,
          },
        };
      }

      if (isRenderNoServerResponse(res)) {
        return {
          ok: false,
          attempt: {
            url: backendUrl,
            status: 404,
            reason: 'HTTP 404 (Render service not found / inactive)',
            isRenderNoServer: true,
          },
        };
      }

      const errData = await res.json().catch(() => ({}));
      lastRouteStatus = res.status;
      lastRouteMsg = errData?.message || errData?.error || `HTTP ${res.status}`;

      // Non-404 4xx errors (400/401/403) came from a real live backend route
      if (res.status !== 404 && res.status < 500) {
        return {
          ok: false,
          fatalStatus: res.status,
          fatalMessage: lastRouteMsg,
          attempt: { url: backendUrl, status: res.status, reason: lastRouteMsg },
        };
      }
      // On 404 from a live server, continue trying the fallback endpoints on the same server
    } catch (err: any) {
      clearTimeout(timeoutId);
      const causeCode = err?.cause?.code || err?.code || '';
      const msg =
        err?.name === 'AbortError'
          ? 'Timed out waiting for backend response'
          : `${err?.message || 'Network error'}${causeCode ? ` (${causeCode})` : ''}`;
      return {
        ok: false,
        attempt: { url: backendUrl, reason: msg },
      };
    }
  }

  return {
    ok: false,
    attempt: {
      url: backendUrl,
      status: lastRouteStatus,
      reason: `${lastRouteMsg} (expiry route not found on server — redeploy backend)`,
    },
  };
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const candidates = getCandidateBackendUrls(req);

  try {
    const body = await req.json();
    const { expiryDate, registrationKey, companyName, reason } = body;

    if (!expiryDate) {
      return NextResponse.json({ error: 'expiryDate is required' }, { status: 400 });
    }

    const authHeader = req.headers.get('authorization');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authHeader) headers['Authorization'] = authHeader;

    const attempts: BackendAttemptInfo[] = [];

    for (const backendUrl of candidates) {
      const outcome = await tryExtendOnBackend(backendUrl, id, headers, {
        expiryDate,
        registrationKey,
        companyName,
        reason,
      });

      if (outcome.ok) {
        updateStoredCompanyExpiry(id, outcome.data?.expiryDate || expiryDate);
        return NextResponse.json({
          ...outcome.data,
          persistedToDb: true,
          backendUrl,
        });
      }

      if (outcome.fatalStatus) {
        return NextResponse.json(
          {
            error: `Backend rejected expiry update (${outcome.fatalMessage})`,
            persistedToDb: false,
          },
          { status: outcome.fatalStatus },
        );
      }

      attempts.push(outcome.attempt);
    }

    const anyLiveHost404 = attempts.some((a) => a.status === 404 && !a.isRenderNoServer);
    return NextResponse.json(
      {
        error: formatBackendAttempts(attempts),
        code: anyLiveHost404 ? 'BACKEND_ROUTE_MISSING' : 'BACKEND_UNREACHABLE',
        persistedToDb: false,
      },
      { status: anyLiveHost404 ? 404 : 503 },
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update expiry', persistedToDb: false },
      { status: 500 },
    );
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return PATCH(req, { params });
}
