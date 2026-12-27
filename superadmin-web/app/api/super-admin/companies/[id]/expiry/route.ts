import { NextResponse } from 'next/server';
import { updateStoredCompanyExpiry } from '@/lib/superAdminStore';
import { formatBackendFetchError, getCandidateBackendUrls } from '@/lib/backendUrl';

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

    let lastErr: any = null;
    for (const backendUrl of candidates) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 25000);

        const res = await fetch(`${backendUrl}/auth/super-admin/companies/${id}/expiry`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ expiryDate, registrationKey, companyName, reason }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (res.ok) {
          const backendData = await res.json();
          updateStoredCompanyExpiry(id, backendData?.expiryDate || expiryDate);
          return NextResponse.json({ ...backendData, persistedToDb: true, backendUrl });
        }

        const errData = await res.json().catch(() => ({}));
        if (res.status !== 404 && res.status < 500) {
          return NextResponse.json(
            {
              error: errData?.message || errData?.error || `Backend rejected expiry update (HTTP ${res.status})`,
              persistedToDb: false,
            },
            { status: res.status },
          );
        }
        lastErr = new Error(errData?.message || `HTTP ${res.status}`);
      } catch (err: any) {
        lastErr = err;
      }
    }

    return NextResponse.json(
      {
        error: formatBackendFetchError(lastErr, candidates),
        code: 'BACKEND_UNREACHABLE',
        persistedToDb: false,
      },
      { status: 503 },
    );
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update expiry', persistedToDb: false }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return PATCH(req, { params });
}
