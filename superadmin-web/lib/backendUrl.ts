/**
 * Shared Backend URL Resolver & Resilient Fetch Helper for Super Admin API Routes.
 * Supports:
 * 1. User-configured gateway URL passed via `x-backend-url` header
 * 2. Server-side `BACKEND_API_URL` environment variable (recommended for Vercel)
 * 3. `NEXT_PUBLIC_API_URL` (skipped in Vercel/production if pointing to localhost)
 * 4. Known Render cloud candidates + local NestJS default (3001)
 */

const CLOUD_BACKEND_CANDIDATES = [
  'https://das-backend.onrender.com/api/v1',
  'https://dascrm-backend.onrender.com/api/v1',
];

export function normalizeBackendApiUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed.endsWith('/api/v1') ? trimmed : `${trimmed}/api/v1`;
}

export function getCandidateBackendUrls(req?: Request): string[] {
  const isVercelOrProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  const candidates: string[] = [];

  const headerUrl = normalizeBackendApiUrl(req?.headers?.get('x-backend-url'));
  if (headerUrl) candidates.push(headerUrl);

  const serverEnvUrl = normalizeBackendApiUrl(process.env.BACKEND_API_URL);
  if (serverEnvUrl) candidates.push(serverEnvUrl);

  const publicEnvUrl = normalizeBackendApiUrl(process.env.NEXT_PUBLIC_API_URL);
  if (publicEnvUrl) {
    const isLocalhost = /localhost|127\.0\.0\.1/i.test(publicEnvUrl);
    if (!isVercelOrProd || !isLocalhost) {
      candidates.push(publicEnvUrl);
    }
  }

  for (const c of CLOUD_BACKEND_CANDIDATES) {
    candidates.push(c);
  }

  if (!isVercelOrProd) {
    candidates.push('http://localhost:3001/api/v1');
  }

  return Array.from(new Set(candidates));
}

export interface BackendAttemptInfo {
  url: string;
  status?: number;
  reason: string;
  isRenderNoServer?: boolean;
}

export function isRenderNoServerResponse(res: Response): boolean {
  return res.status === 404 && (res.headers.get('x-render-routing') || '').toLowerCase() === 'no-server';
}

export function formatBackendAttempts(attempts: BackendAttemptInfo[]): string {
  if (!attempts.length) return 'No backend URLs configured';
  const details = attempts.map((a) => `${a.url} -> ${a.reason}`).join('; ');
  const allDead = attempts.every((a) => a.isRenderNoServer);
  const hint = allDead
    ? 'Configured cloud backend hosts returned Render 404 (no-server). Enter your active backend URL in Gateway Settings or set BACKEND_API_URL in Vercel.'
    : 'Could not complete request on live backend. Verify your Backend Gateway URL and ensure the latest backend is deployed & running.';
  return `${hint} [${details}]`;
}

export function formatBackendFetchError(err: any, attemptedUrls: string[]): string {
  const causeCode = err?.cause?.code || err?.code || '';
  const baseMsg = err?.name === 'AbortError'
    ? 'Request timed out waiting for backend'
    : (err?.message || 'Backend connection error');
  const tried = attemptedUrls.join(', ');
  const hint = causeCode === 'ECONNREFUSED' || baseMsg.toLowerCase().includes('fetch failed')
    ? 'Backend server is not reachable. Configure your live Render Backend URL in the Gateway bar or start the backend server.'
    : baseMsg;
  return `${hint} [Tried: ${tried}${causeCode ? ` (${causeCode})` : ''}]`;
}
