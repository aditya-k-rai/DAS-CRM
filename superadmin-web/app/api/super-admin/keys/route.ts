import { NextResponse } from 'next/server';
import { getStoredCompanies } from '@/lib/superAdminStore';

export async function GET(req: Request) {
  const backendUrl = process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';

  try {
    const authHeader = req.headers.get('authorization');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authHeader) headers['Authorization'] = authHeader;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    const res = await fetch(`${backendUrl}/auth/super-admin/keys`, {
      headers,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      return NextResponse.json(data, {
        headers: { 'X-Data-Source': 'backend-db' },
      });
    }
    const errBody = await res.json().catch(() => ({}));
    return NextResponse.json(
      {
        error: errBody?.message || errBody?.error || `Backend returned HTTP ${res.status}`,
        code: 'BACKEND_ERROR',
      },
      { status: res.status || 502 },
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        error: err?.message || 'Backend database unreachable. Cannot load live keys.',
        code: 'BACKEND_UNREACHABLE',
      },
      { status: 503 },
    );
  }
}
