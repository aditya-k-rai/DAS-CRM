import { NextResponse } from 'next/server';
import { updateStoredCompanyExpiry } from '@/lib/superAdminStore';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const backendUrl = process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';

  try {
    const body = await req.json();
    const { expiryDate, registrationKey, companyName, reason } = body;

    if (!expiryDate) {
      return NextResponse.json({ error: 'expiryDate is required' }, { status: 400 });
    }

    // 1. Update internal shared store
    const updated = updateStoredCompanyExpiry(id, expiryDate);

    // 2. Forward to NestJS backend (allow 15s for cloud cold start / pooler wake-up)
    const authHeader = req.headers.get('authorization');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authHeader) headers['Authorization'] = authHeader;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      const res = await fetch(`${backendUrl}/auth/super-admin/companies/${id}/expiry`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ expiryDate, registrationKey, companyName, reason }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const backendData = await res.json();
        return NextResponse.json({ ...backendData, persistedToDb: true });
      }
      const errData = await res.json().catch(() => ({}));
      return NextResponse.json(
        {
          error: errData?.message || `Backend rejected expiry update (HTTP ${res.status})`,
          persistedToDb: false,
        },
        { status: res.status },
      );
    } catch (err) {
      // Backend timeout / offline - proceed with updated in-memory store
    }

    return NextResponse.json({
      success: true,
      persistedToDb: false,
      companyId: id,
      expiryDate: updated?.expiryDate || expiryDate,
      isExpired: updated?.isExpired ?? false,
      trialDaysLeft: updated?.trialDaysLeft ?? 30,
      validityDays: updated?.validityDays ?? 30,
      message: `Expiry date updated locally (backend unreachable): ${expiryDate}`,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update expiry' }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return PATCH(req, { params });
}
