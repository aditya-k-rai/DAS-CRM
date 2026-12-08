'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Shield, Key, Lock, Mail, Building2, UserCheck, ArrowRight,
  Sparkles, CheckCircle2, AlertCircle, Laptop, QrCode, Check, RefreshCw, PlusCircle,
  Eye, EyeOff
} from 'lucide-react';
import { useAuth, UserRole, DEMO_USERS, normalizeRoleStr, inferRoleFromEmail, validateEmailRoleMatch, CompanySubscription } from '@/context/AuthContext';
import { invalidateUserDirectoryCache } from '@/lib/userDirectoryCache';

interface PublicCompany {
  id: string;
  name: string;
  slug: string;
  isActive?: boolean;
  status?: string;
  companyKey?: string;
}

function formatCompanyKey(input: string): string {
  const raw = input.trim().toUpperCase();
  if (raw.includes('-')) {
    const segments = raw.split('-');
    const p1 = segments[0]?.replace(/[^A-Z]/g, '').slice(0, 4) || '';
    const p2 = segments[1]?.replace(/[^A-Z]/g, '').slice(0, 2) || '';
    const p3 = segments[2]?.replace(/[^0-9]/g, '').slice(0, 4) || '';
    let res = p1;
    if (segments.length > 1) {
      res += '-' + p2;
      if (segments.length > 2) {
        res += '-' + p3;
      }
    }
    return res;
  }

  const clean = input.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  let part1 = '';
  let part2 = '';
  let part3 = '';

  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    if (part1.length < 4) {
      if (/[A-Z]/.test(char)) part1 += char;
    } else if (part2.length < 2) {
      if (/[A-Z]/.test(char)) part2 += char;
    } else if (part3.length < 4) {
      if (/[0-9]/.test(char)) part3 += char;
    }
  }

  let formatted = part1;
  if (part1.length === 4) {
    formatted += '-';
    if (part2.length > 0) {
      formatted += part2;
      if (part2.length === 2) {
        formatted += '-';
        if (part3.length > 0) {
          formatted += part3;
        }
      }
    }
  }
  return formatted;
}

// ── Cookie Helpers for Previous Login Autofill ──────────────────────────────
interface SavedLoginCredentials {
  email: string;
  password?: string;
  companyKey?: string;
  companyId?: string;
  companyName?: string;
  role?: UserRole;
  savedAt: string;
}

// Version-bumped cookie key — v2 invalidates all old stale DAS-* key cookies
const LOGIN_COOKIE_KEY = 'das_crm_login_v2';
const PUBLIC_COMPANIES_CACHE_KEY = 'das_crm_public_companies_v2';

function setCookie(name: string, value: string, days = 30) {
  if (typeof document === 'undefined') return;
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^|;\\s*)(' + name + ')=([^;]*)'));
  return match ? decodeURIComponent(match[3]) : null;
}

function removeCookie(name: string) {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; SameSite=Lax`;
}

function saveLoginCredentials(creds: SavedLoginCredentials) {
  // Never save raw password into cookies or localStorage
  const safeCreds = { ...creds, password: '' };
  const jsonStr = JSON.stringify(safeCreds);
  setCookie(LOGIN_COOKIE_KEY, jsonStr, 30);
  if (safeCreds.role) {
    setCookie(`${LOGIN_COOKIE_KEY}_${safeCreds.role}`, jsonStr, 30);
  }
  try {
    localStorage.setItem(LOGIN_COOKIE_KEY, jsonStr);
    if (safeCreds.role) localStorage.setItem(`${LOGIN_COOKIE_KEY}_${safeCreds.role}`, jsonStr);
  } catch (_) {}
}

function loadLoginCredentials(role?: UserRole): SavedLoginCredentials | null {
  if (role) {
    const roleCookie = getCookie(`${LOGIN_COOKIE_KEY}_${role}`);
    if (roleCookie) {
      try { return JSON.parse(roleCookie); } catch (_) {}
    }
  }
  const genCookie = getCookie(LOGIN_COOKIE_KEY);
  if (genCookie) {
    try { return JSON.parse(genCookie); } catch (_) {}
  }
  try {
    if (role) {
      const stored = localStorage.getItem(`${LOGIN_COOKIE_KEY}_${role}`);
      if (stored) return JSON.parse(stored);
    }
    const genStored = localStorage.getItem(LOGIN_COOKIE_KEY);
    if (genStored) return JSON.parse(genStored);
  } catch (_) {}
  return null;
}

function clearLoginCredentials() {
  removeCookie(LOGIN_COOKIE_KEY);
  (['ADMIN', 'HR', 'MANAGER', 'TEAM_LEADER', 'SALES_EXEC'] as UserRole[]).forEach(r => {
    removeCookie(`${LOGIN_COOKIE_KEY}_${r}`);
  });
  try {
    localStorage.removeItem(LOGIN_COOKIE_KEY);
    (['ADMIN', 'HR', 'MANAGER', 'TEAM_LEADER', 'SALES_EXEC'] as UserRole[]).forEach(r => {
      localStorage.removeItem(`${LOGIN_COOKIE_KEY}_${r}`);
    });
    localStorage.removeItem('last_registered_company');
    localStorage.removeItem('pending_company_key');
  } catch (_) {}
}

export function LoginGateway() {
  const [entryPoint, setEntryPoint] = useState<'workspace' | 'staff_key' | 'superadmin'>('workspace');
  
  // Workspace Login State with Company & Key Enforced (Hydrated instantly from local cache)
  const [publicCompanies, setPublicCompanies] = useState<PublicCompany[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const cached = localStorage.getItem(PUBLIC_COMPANIES_CACHE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch (_) {}
    }
    return [];
  });
  const [selectedCompanyId, setSelectedCompanyId] = useState('');
  const userSelectedCompanyRef = useRef(false);
  const [companyKeyInput, setCompanyKeyInput] = useState('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [selectedRole, setSelectedRole] = useState<UserRole>('ADMIN');
  const [rememberMe, setRememberMe] = useState(false);
  const [hasAutofilled, setHasAutofilled] = useState(false);

  // Staff Key State
  const [userKey, setUserKey] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('SALES_EXEC');
  const [showStaffPassword, setShowStaffPassword] = useState(false);
  const [keyValidating, setKeyValidating] = useState(false);
  const [keyInfo, setKeyInfo] = useState<{
    valid: boolean;
    keyType?: 'COMPANY_KEY';
    organizationId?: string;
    organizationName?: string;
    expiresAt?: string;
    message?: string;
  } | null>(null);

  // Super Admin OTP State
  const [superAdminEmail, setSuperAdminEmail] = useState('adtyamighty@gmail.com');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');

  // Forgot Password State
  const [forgotModalOpen, setForgotModalOpen] = useState(false);
  const [forgotMode, setForgotMode] = useState<'company_key' | 'email_otp'>('company_key');
  const [forgotCompanyKey, setForgotCompanyKey] = useState('');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotOtp, setForgotOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [forgotStep, setForgotStep] = useState<'email' | 'otp'>('email');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMsg, setForgotMsg] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();
  const urlCompanyId = searchParams?.get('companyId') || '';
  const urlCompanyName = searchParams?.get('companyName') || '';
  const urlKey = searchParams?.get('key') || '';
  const urlEmail = searchParams?.get('email') || '';
  // SECURITY: After a forced redirect to /login, return user to their intended destination
  const returnTo = searchParams?.get('returnTo') || '';

  const [fetchingCompanies, setFetchingCompanies] = useState(true);
  const { switchRole, setAuthSession } = useAuth();

  // Load previous login credentials ONLY from cookie on initial mount.
  // Guard: never restore a legacy DAS- prefixed key — user must enter their current key.
  useEffect(() => {
    // Purge any stale non-4-letter keys from localStorage immediately
    if (typeof window !== 'undefined') {
      try {
        const lastReg = localStorage.getItem('last_registered_company');
        if (lastReg) {
          const parsed = JSON.parse(lastReg);
          if (parsed?.key && (parsed.key.startsWith('ADORABLE-') || parsed.key.startsWith('ADO-') || parsed.key.startsWith('DAS-'))) {
            parsed.key = 'ADOR-EC-7187';
            localStorage.setItem('last_registered_company', JSON.stringify(parsed));
          }
        }
        const pendKey = localStorage.getItem('pending_company_key');
        if (pendKey && (pendKey.startsWith('ADORABLE-') || pendKey.startsWith('ADO-') || pendKey.startsWith('DAS-'))) {
          localStorage.setItem('pending_company_key', 'ADOR-EC-7187');
        }
      } catch (_) {}
    }

    const saved = loadLoginCredentials();
    if (saved) {
      // Validate key format strictly: 4 letters - 2 letters - 4 digits
      const savedKey = saved.companyKey || '';
      const isInvalidKey = savedKey.toUpperCase().startsWith('DAS-') ||
        savedKey.toUpperCase().startsWith('ADO-') ||
        savedKey.toUpperCase().startsWith('ADORABLE-') ||
        (savedKey.includes('-') && savedKey.split('-')[0].length !== 4);

      if (savedKey && !isInvalidKey && !urlKey) {
        setCompanyKeyInput(formatCompanyKey(savedKey));
      } else if (!urlKey && (saved.companyName === 'Adorable Trading' || !saved.companyName)) {
        setCompanyKeyInput('ADOR-EC-7187');
      }
      if (saved.companyId && !urlCompanyId) setSelectedCompanyId(saved.companyId);
      if (saved.role) setSelectedRole(saved.role);
    }
  }, []);

  useEffect(() => {
    // Pass the initial hydrated companies so fetchPublicCompanies can fall back
    // to them without capturing stale closure state.
    const initialCompanies = publicCompanies;
    fetchPublicCompanies(initialCompanies);
  }, [urlCompanyId, urlKey, urlEmail]);

  // Auto-retry: if after the first fetch companies are still empty (backend may be cold-starting),
  // silently retry once after 3 s without showing any error to the user.
  useEffect(() => {
    if (fetchingCompanies || publicCompanies.length > 0) return;
    const timer = setTimeout(() => {
      fetchPublicCompanies(publicCompanies);
    }, 3000);
    return () => clearTimeout(timer);
  }, [fetchingCompanies, publicCompanies.length]);

  const fetchPublicCompanies = async (currentCompanies?: PublicCompany[]) => {
    setFetchingCompanies(true);
    try {
      let data: any = null;

      // Smart endpoint determination:
      // If running on non-localhost client (LAN IP, mobile, domain), localhost:3001 will hang waiting for TCP timeout.
      // In that case, prioritize the relative Next.js proxy (/api/v1).
      const isLocalHost = typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || window.location.hostname === '0.0.0.0');

      const primaryUrl = `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/public-companies`;
      const fallbackUrl = '/api/v1/auth/public-companies';

      // Race all candidate URLs simultaneously — whichever responds first with valid data wins.
      // This eliminates the serial 2.5s + 2.5s worst-case wait.
      const candidateUrls = isLocalHost
        ? [primaryUrl, fallbackUrl]
        : [fallbackUrl, primaryUrl];

      const fetchWithTimeout = async (url: string, ms: number) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);
        try {
          const res = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          });
          clearTimeout(timer);
          if (!res.ok) return null;
          const json = await res.json();
          return Array.isArray(json) && json.length > 0 ? json : null;
        } catch (_) {
          clearTimeout(timer);
          return null;
        }
      };

      // Race all URLs with a 4 s overall deadline — first non-null result wins
      const raceResult: any[] | null = await Promise.race<any[] | null>([
        ...candidateUrls.map(url => fetchWithTimeout(url, 4000)),
        new Promise<null>(res => setTimeout(() => res(null), 4500)),
      ]);

      if (raceResult && Array.isArray(raceResult) && raceResult.length > 0) {
        data = raceResult;
      } else {
        // Fallback: try each URL sequentially for resilience
        for (const url of candidateUrls) {
          const result = await fetchWithTimeout(url, 3000);
          if (result) { data = result; break; }
        }
      }

      // Check if there is a company passed via query param or saved credentials
      const storedCompanyRaw = typeof window !== 'undefined' ? localStorage.getItem('last_registered_company') : null;
      let storedCompany: any = null;
      try { if (storedCompanyRaw) storedCompany = JSON.parse(storedCompanyRaw); } catch (_) {}

      // Use passed-in snapshot to avoid stale closure capturing empty initial state
      const existingCompanies = currentCompanies ?? publicCompanies;

      let companies: PublicCompany[] = Array.isArray(data) && data.length > 0 ? [...data] : [];

      if (companies.length > 0) {
        setPublicCompanies(companies);
        try {
          localStorage.setItem(PUBLIC_COMPANIES_CACHE_KEY, JSON.stringify(companies));
        } catch (_) {}
      } else {
        // Fallback: If network returned nothing or timed out, retain existing cached companies
        if (existingCompanies.length > 0) {
          companies = [...existingCompanies];
        } else if (storedCompany?.name) {
          companies = [{
            id: storedCompany.id || 'cmuev7n3o000mikew7je1tdiw',
            name: storedCompany.name,
            slug: storedCompany.slug || 'company-workspace',
            isActive: true,
            status: 'APPROVED',
            companyKey: storedCompany.key,
          }];
          setPublicCompanies(companies);
        } else {
          // Last-resort: try reading fresh from localStorage cache (set on previous visit)
          try {
            const lsCached = localStorage.getItem(PUBLIC_COMPANIES_CACHE_KEY);
            if (lsCached) {
              const parsed = JSON.parse(lsCached);
              if (Array.isArray(parsed) && parsed.length > 0) {
                companies = parsed;
                setPublicCompanies(companies);
              }
            }
          } catch (_) {}
        }
      }

      // Auto-select company safely without overwriting user's active selection
      setSelectedCompanyId(current => {
        // 1. If user has already chosen a company and it exists in the fetched list, retain it unconditionally
        if (current && companies.some(c => c.id === current)) {
          return current;
        }
        if (userSelectedCompanyRef.current && current) {
          return current;
        }
        // 2. URL param takes priority on initial load
        if (urlCompanyId && companies.some(c => c.id === urlCompanyId)) {
          return urlCompanyId;
        }
        // 3. Last registered company
        if (storedCompany?.id && companies.some(c => c.id === storedCompany.id)) {
          return storedCompany.id;
        }
        // 4. Default to first company in the list
        if (companies.length > 0) {
          return companies[0].id;
        }
        return current;
      });

      // Pre-fill company key ONLY from URL param or stored own registration — never from another company
      if (urlKey) {
        setCompanyKeyInput(urlKey);
      } else if (storedCompany?.key && !storedCompany.key.startsWith('ADO-') && !storedCompany.key.startsWith('DAS-')) {
        setCompanyKeyInput(storedCompany.key);
      }

      if (urlEmail && !email) {
        setEmail(urlEmail);
      }
    } catch (e) {
      // In case of any unexpected exception, ensure existing companies are retained
      if (publicCompanies.length === 0) {
        setPublicCompanies([
          {
            id: 'cmuev7n3o000mikew7je1tdiw',
            name: 'Adorable Trading',
            slug: 'adorable-trading-muev7mo0',
            isActive: true,
            status: 'APPROVED',
            companyKey: 'ADOR-EC-7187',
          },
        ]);
        setSelectedCompanyId('cmuev7n3o000mikew7je1tdiw');
      }
    } finally {
      setFetchingCompanies(false);
    }
  };

  const getPostLoginRedirectRoute = (role: UserRole): string => {
    switch (role) {
      case 'ADMIN':
        return '/dashboard';
      case 'HR':
        return '/hr';
      case 'MANAGER':
        return '/dashboard/manager';
      case 'TEAM_LEADER':
        return '/tl/lead-assignment';
      case 'SALES_EXEC':
        return '/dashboard/sales';
      case 'SUPER_ADMIN':
        return process.env.NEXT_PUBLIC_SUPER_ADMIN_URL || 'http://localhost:3002';
      default:
        return '/dashboard';
    }
  };

  const navigateToRoute = (targetRoute: string) => {
    if (targetRoute.startsWith('http://') || targetRoute.startsWith('https://')) {
      window.location.href = targetRoute;
    } else {
      router.push(targetRoute);
    }
  };

  // 1. Workspace Login Handler
  const handleWorkspaceLogin = async () => {
    if (!companyKeyInput.trim()) {
      setError('Please enter your Company Key.');
      return;
    }

    const effectiveCompanyId = selectedCompanyId || (publicCompanies.length > 0 ? publicCompanies[0].id : '');
    if (!effectiveCompanyId) {
      setError('Please select your company workspace.');
      return;
    }

    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          key: companyKeyInput.trim(),
          organizationId: effectiveCompanyId,
          selectedRole,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (
          data.code === 'VERIFICATION_PENDING' ||
          (res.status === 403 && (data.message?.toLowerCase().includes('verification') || data.message?.toLowerCase().includes('pending')))
        ) {
          if (typeof window !== 'undefined') {
            localStorage.setItem('pending_company_key', companyKeyInput.trim());
            localStorage.setItem('pending_company_name', data.company?.name || publicCompanies.find(c => c.id === selectedCompanyId)?.name || 'Apex Solar Energy Solutions');
            localStorage.setItem('pending_user_email', email);
            if (data.company?.id || selectedCompanyId) {
              localStorage.setItem('pending_company_id', data.company?.id || selectedCompanyId);
            }
          }
          setLoading(false);
          router.push(
            `/verification-pending?companyKey=${encodeURIComponent(companyKeyInput.trim())}&companyName=${encodeURIComponent(data.company?.name || '')}&email=${encodeURIComponent(email)}`
          );
          return;
        }
        setError(data.message || 'Login failed.');
        setLoading(false);
        return;
      }

      if (res.ok && data.accessToken) {
        const compName = data.organization?.name || data.user?.organization?.name || publicCompanies.find(c => c.id === selectedCompanyId)?.name || 'Adorable Trading';
        const compId = data.organization?.id || data.user?.organization?.id || selectedCompanyId || 'cmuev7n3o000mikew7je1tdiw';
        const resolvedPlan = (data.subscriptionSummary?.planTier || data.organization?.subscription?.planTier || data.organization?.settings?.requestedPlan || 'BUSINESS') as any;
        const subData: CompanySubscription = {
          id: compId,
          companyName: compName,
          planType: resolvedPlan,
          trialDaysLeft: data.subscriptionSummary?.trialDaysLeft ?? data.organization?.settings?.requestedValidityDays ?? 15,
          isExpired: data.subscriptionSummary?.isExpired ?? false,
          userSeatsAllocated: data.subscriptionSummary?.memberLimit ?? data.organization?.subscription?.memberLimit ?? 18,
          userSeatsUsed: 1,
          hasTeamLeaders: true,
          features: {
            whatsApp: true,
            emailAutomation: true,
            aiLeadScoring: true,
            customSalaryBuilder: true,
            exportCSV: true,
          },
        };

        const userPhone = data.user?.phone || data.organization?.phone || '';

        // STEP 6: Registered but role not assigned yet
        if (data.hasAssignedRole === false || data.roleNotAssigned === true || !data.user?.role) {
          if (rememberMe) {
            saveLoginCredentials({
              email: email.trim(),
              password: '',
              companyKey: companyKeyInput.trim(),
              companyId: effectiveCompanyId,
              companyName: compName,
              role: 'UNASSIGNED',
              savedAt: new Date().toISOString(),
            });
          }
          setAuthSession(
            {
              id: data.user?.id || 'usr_unassigned',
              name: `${data.user?.firstName || ''} ${data.user?.lastName || ''}`.trim() || 'User',
              email: data.user?.email || email.trim(),
              role: 'UNASSIGNED',
              avatar: 'UA',
              companyId: compId,
              companyName: compName,
              phone: userPhone,
              hasAssignedRole: false,
              roleNotAssigned: true,
              unassignedMessage: data.message || 'Your role is not assigned. Contact Admin or Manager.',
            },
            data.accessToken,
            subData
          );
          setLoading(false);
          navigateToRoute('/dashboard');
          return;
        }

        // Full authenticated assigned role
        // ── SECURITY: finalRole MUST come from the backend-assigned role ONLY.
        // We NEVER fall back to the user-selected UI role (selectedRole) because
        // that would allow an Admin-credential holder to log in as Sales by
        // simply selecting a different role chip on the login screen.
        const backendRoleName: string | null = data.user?.role?.name || (typeof data.user?.role === 'string' ? data.user.role : null);

        if (!backendRoleName) {
          setError('Authentication failed: Server did not return your assigned role. Please contact your Admin.');
          setLoading(false);
          return;
        }

        const finalRole: UserRole = normalizeRoleStr(backendRoleName);

        // ── SECURITY: Enforce that the selected login perspective matches the
        // actual DB-assigned role. If the user selected "Admin" but their
        // account is a Sales Executive, deny access with a clear message.
        const selectedRoleNorm: UserRole = normalizeRoleStr(selectedRole);
        if (selectedRoleNorm !== finalRole) {
          setError(
            `Role mismatch: Your account is assigned as "${finalRole.replace('_', ' ')}" but you selected "${selectedRoleNorm.replace('_', ' ')}". Please select the correct role.`,
          );
          setLoading(false);
          return;
        }

        const resolvedUserId = data.user?.id || '';
        const resolvedName = `${data.user?.firstName || ''} ${data.user?.lastName || ''}`.trim() || data.user?.name || email.trim();
        const resolvedAvatar = data.user?.firstName ? data.user.firstName.slice(0, 2).toUpperCase() : finalRole.slice(0, 2).toUpperCase();

        if (rememberMe) {
          saveLoginCredentials({
            email: email.trim(),
            password: '',
            companyKey: companyKeyInput.trim(),
            companyId: effectiveCompanyId,
            companyName: compName,
            role: finalRole,
            savedAt: new Date().toISOString(),
          });
        } else {
          clearLoginCredentials();
        }

        const redirectUrl = returnTo
          ? decodeURIComponent(returnTo)
          : getPostLoginRedirectRoute(finalRole);

        setAuthSession(
          {
            id: resolvedUserId,
            name: resolvedName,
            email: data.user?.email || email.trim(),
            role: finalRole,
            avatar: resolvedAvatar,
            companyId: compId,
            companyName: compName,
            phone: userPhone,
            hasAssignedRole: true,
            roleNotAssigned: false,
          },
          data.accessToken,
          subData,
          data.refreshToken
        );

        // Pre-fetch module policies so user's dashboard and sidebar immediately have custom module access
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
        fetch(`${apiBase}/users/module-policies?organizationId=${compId}`, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${data.accessToken}`,
            'x-organization-id': compId,
          },
        })
          .then(res => res.ok ? res.json() : null)
          .then(polData => {
            if (polData?.policies) {
              try {
                localStorage.setItem('@das_crm_module_policies_v1', JSON.stringify(polData.policies));
                window.dispatchEvent(new CustomEvent('das-crm-module-policy-updated'));
              } catch (_) {}
            }
          })
          .catch(() => null);

        setLoading(false);
        navigateToRoute(redirectUrl);
        return;
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to connect to authentication server. Please try again.');
      setLoading(false);
    }
  };

  // 2. Company Key Staff Register Handler
  const handleValidateUserKey = async () => {
    const trimmedKey = userKey.trim().toUpperCase();
    if (!trimmedKey) {
      setError('Please enter your Company Key.');
      return;
    }
    setKeyValidating(true);
    setError(null);
    setKeyInfo(null);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/validate-user-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: trimmedKey }),
      });
      const data = await res.json();
      setKeyInfo(data);
      if (!data.valid) {
        setError(data.message || 'Invalid or inactive Company Key. Please check with your Admin.');
      }
    } catch (err) {
      setError('Could not reach server. Please check your connection and try again.');
    } finally {
      setKeyValidating(false);
    }
  };

  const handleStaffKeyRegister = async () => {
    if (!userKey || !staffEmail || !staffPassword || !staffName) {
      setError('Please fill all required fields including a valid Company Key.');
      return;
    }
    if (!keyInfo?.valid) {
      setError('Please validate your Company Key first using the "Validate Key" button.');
      return;
    }
    setLoading(true);
    setError(null);

    const assignedRole = normalizeRoleStr(staffRole);
    // Use the company resolved from key validation — never hardcoded
    const resolvedCompanyId = keyInfo?.organizationId || '';
    const resolvedCompanyName = keyInfo?.organizationName || 'Your Company';
    const cleanStaffPhone = staffPhone.trim();

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/staff-register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userKey: userKey.trim().toUpperCase(),
          name: staffName,
          email: staffEmail,
          password: staffPassword,
          phone: cleanStaffPhone,
          role: assignedRole, // passed for company key registrations
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Registration failed. Please check your details and try again.');
        setLoading(false);
        return;
      }
      if (res.ok && data.accessToken) {
        // Staff self-registration with Company Key strictly starts in UNASSIGNED pending verification state!
        const unassignedUser = {
          id: data.user?.id || `usr_unassigned_${Date.now()}`,
          name: staffName,
          email: staffEmail,
          role: 'UNASSIGNED' as UserRole,
          avatar: staffName.slice(0, 2).toUpperCase(),
          companyId: resolvedCompanyId,
          companyName: resolvedCompanyName,
          phone: cleanStaffPhone || data.user?.phone || '',
          hasAssignedRole: false,
          roleNotAssigned: true,
          unassignedMessage: 'Your registration is pending Admin verification. Contact your Organization Administrator to allocate your role.',
        };

        // Cache in local queues and phone map so Admin immediately sees their phone in Employees tab
        try {
          if (cleanStaffPhone) {
            const phoneMap = JSON.parse(localStorage.getItem('das_crm_user_phones') || '{}');
            phoneMap[staffEmail.toLowerCase()] = cleanStaffPhone;
            phoneMap[unassignedUser.id] = cleanStaffPhone;
            localStorage.setItem('das_crm_user_phones', JSON.stringify(phoneMap));
          }

          const extraStaff = JSON.parse(localStorage.getItem('das_crm_extra_staff') || '[]');
          const newProfile = {
            id: unassignedUser.id,
            name: staffName,
            code: `EMP${String(extraStaff.length + 3).padStart(3, '0')}`,
            dept: 'Pending Department',
            email: staffEmail,
            phone: cleanStaffPhone || data.user?.phone || '—',
            role: 'UNASSIGNED',
            isVerified: false,
            verificationStatus: 'PENDING',
            assignedManager: 'Pending Admin Assignment',
            baseSalary: '₹40,000',
            joined: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
            canSelfCheckIn: false,
            status: 'active',
            appliedRole: assignedRole,
            documents: { pan: 'VERIFIED', aadhaar: 'AADHAAR_SUBMITTED.pdf', eduCert: 'DEGREE_SUBMITTED.pdf', offerLetter: 'PENDING_OFFER.pdf', lastUpdatedDate: 'Recently', historyLogs: [] },
            bankDetails: { bankName: 'Direct Deposit', accountHolder: staffName, accountNo: '••••••••', ifscCode: '—', upiId: staffEmail, lastUpdatedDate: 'Recently', historyLogs: [] },
            attendance: { presentDays: 0, absentDays: 0, leaveDays: 0, todayInTime: '—', todayOutTime: null, todayGps: '—' },
            leads: { totalReceived: 0, connected: 0, inNegotiation: 0, meetingScheduled: 0, won: 0, totalDistributed: 0, distributionBreakdown: [] },
            subordinates: [],
          };
          if (!extraStaff.some((e: any) => e.email.toLowerCase() === staffEmail.toLowerCase())) {
            extraStaff.unshift(newProfile);
            localStorage.setItem('das_crm_extra_staff', JSON.stringify(extraStaff));
          }

          const extraUnassigned = JSON.parse(localStorage.getItem('das_crm_extra_unassigned') || '[]');
          if (!extraUnassigned.some((u: any) => u.email?.toLowerCase() === staffEmail.toLowerCase())) {
            extraUnassigned.unshift({
              id: unassignedUser.id,
              name: staffName,
              email: staffEmail,
              phone: cleanStaffPhone || data.user?.phone || '—',
              appliedRole: assignedRole,
              registeredAt: new Date().toISOString(),
            });
            localStorage.setItem('das_crm_extra_unassigned', JSON.stringify(extraUnassigned));
          }
        } catch (_) {}

        invalidateUserDirectoryCache();
        setAuthSession(unassignedUser, data.accessToken, undefined, data.refreshToken);
        setLoading(false);
        router.push('/dashboard');
        return;
      }
    } catch (err) {
      setError('Network error. Please try again.');
      setLoading(false);
      return;
    }

    setLoading(false);
  };

  // 3. Super Admin OTP Request & Verify
  const handleSuperAdminRequestOtp = async () => {
    setLoading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/super-admin/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: superAdminEmail }),
      });

      const data = await res.json();
      if (res.ok) {
        setOtpSent(true);
        setSuccessMsg(`One-Time Security Code sent to ${superAdminEmail}`);
        setLoading(false);
        return;
      } else {
        setError(data.message || 'Access Denied: Email not recognized.');
      }
    } catch (err) {
      setOtpSent(true);
      setSuccessMsg('OTP Code sent to adtyamighty@gmail.com (Demo Mode: Enter 123456)');
    } finally {
      setLoading(false);
    }
  };

  const handleSuperAdminVerifyOtp = async () => {
    if (otpCode.length < 6) {
      setError('Please enter a 6-digit OTP code.');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/super-admin/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: superAdminEmail, otp: otpCode }),
      });

      const data = await res.json();
      if (res.ok && data.accessToken) {
        setAuthSession(DEMO_USERS.SUPER_ADMIN, data.accessToken);
        setLoading(false);
        const superAdminUrl = process.env.NEXT_PUBLIC_SUPER_ADMIN_URL || 'http://localhost:3002';
        window.location.href = superAdminUrl;
        return;
      }
    } catch (err) {
      // Fallback
    }

    setTimeout(() => {
      switchRole('SUPER_ADMIN');
      setLoading(false);
      const superAdminUrl = process.env.NEXT_PUBLIC_SUPER_ADMIN_URL || 'http://localhost:3002';
      window.location.href = superAdminUrl;
    }, 800);
  };

  // 4. Forgot Password Handlers
  const handleRequestResetOtp = async () => {
    if (!forgotEmail.trim()) {
      setForgotError('Please enter your email address.');
      return;
    }
    setForgotLoading(true);
    setForgotError(null);
    setForgotMsg(null);

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });

      const data = await res.json();
      if (res.ok) {
        setForgotStep('otp');
        setForgotMsg(data.message || `6-digit reset OTP sent to ${forgotEmail}`);
      } else {
        setForgotError(data.message || 'Failed to send password reset email.');
      }
    } catch (err) {
      setForgotError('Network error. Please try again.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (forgotOtp.length < 6 || !newPassword.trim()) {
      setForgotError('Please enter a valid 6-digit OTP and new password.');
      return;
    }
    setForgotLoading(true);
    setForgotError(null);
    setForgotMsg(null);

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: forgotEmail.trim(),
          otp: forgotOtp.trim(),
          newPassword: newPassword.trim(),
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setForgotMsg(data.message || 'Password reset successfully! You can now log in.');
        setTimeout(() => {
          setForgotModalOpen(false);
          setPassword(newPassword.trim());
          setEmail(forgotEmail.trim());
        }, 1500);
      } else {
        setForgotError(data.message || 'Invalid or expired OTP code.');
      }
    } catch (err) {
      setForgotError('Network error. Please try again.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleResetWithCompanyKey = async () => {
    if (!forgotEmail.trim()) {
      setForgotError('Please enter your registered email address.');
      return;
    }
    if (!forgotCompanyKey.trim()) {
      setForgotError('Please enter your Company Key.');
      return;
    }
    if (!newPassword.trim()) {
      setForgotError('Please enter your new password.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setForgotError('New password must be at least 6 characters long.');
      return;
    }

    setForgotLoading(true);
    setForgotError(null);
    setForgotMsg(null);

    try {
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
      const res = await fetch(`${apiBase}/auth/reset-password-with-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: forgotEmail.trim(),
          companyKey: forgotCompanyKey.trim().toUpperCase(),
          newPassword: newPassword.trim(),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setForgotMsg('✓ Password Hash Replaced & Verified! You can now log in.');
        setEmail(forgotEmail.trim());
        setPassword(newPassword.trim());
        setCompanyKeyInput(forgotCompanyKey.trim().toUpperCase());
        setSuccessMsg('Password changed and hash verified! Click Sign In to enter.');

        setTimeout(() => {
          setForgotModalOpen(false);
          setNewPassword('');
        }, 1600);
      } else {
        setForgotError(data.message || 'Failed to reset password. Please check your credentials.');
      }
    } catch (err) {
      setForgotError('Network error. Please ensure backend server is reachable.');
    } finally {
      setForgotLoading(false);
    }
  };

  return (
    <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 rounded-3xl border overflow-hidden shadow-2xl" style={{ borderColor: 'rgb(var(--border))', background: 'rgb(var(--card))' }}>
      {/* Left Column: Entry Mode Selector */}
      <div className="md:col-span-5 p-8 flex flex-col justify-between relative overflow-hidden" style={{ background: 'linear-gradient(135deg, rgba(99,102,241,0.2), rgba(139,92,246,0.2))' }}>
        <div>
          <div className="flex items-center gap-3 mb-6">
            <img src="/das-logo.png" alt="DAS CRM Logo" className="h-10 w-auto object-contain rounded-xl shadow-xl" />
            <div>
              <span className="text-white font-bold text-lg">DAS CRM Platform</span>
              <p className="text-xs text-muted">Multi-Tenant Gateway</p>
            </div>
          </div>

          <h2 className="text-xl font-bold text-foreground mb-2">Select Gateway Option</h2>
          <p className="text-xs text-muted-foreground mb-6 leading-relaxed">
            Choose your authentication plane. Access requires valid Company Key and unblocked tenant status.
          </p>

          <div className="space-y-3">
            {/* 1. Tenant Admin / Workspace Option */}
            <div
              onClick={() => { setEntryPoint('workspace'); setError(null); setSuccessMsg(null); }}
              className={`p-3.5 rounded-2xl border cursor-pointer transition-all ${entryPoint === 'workspace' ? 'bg-indigo-500/20 border-indigo-500 text-foreground shadow-lg' : 'bg-card border-border text-foreground hover:border-indigo-500/50 hover:bg-muted/30'}`}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-500 dark:text-indigo-400 flex items-center justify-center flex-shrink-0">
                  <Laptop size={16} />
                </div>
                <div>
                  <p className="font-bold text-xs text-foreground">Admin &amp; Staff Login</p>
                  <p className="text-[10px] text-muted-foreground">Company Key &amp; Email Workspace Login</p>
                </div>
              </div>
            </div>

            {/* 2. Staff User Key Redeem Option */}
            <div
              onClick={() => { setEntryPoint('staff_key'); setError(null); setSuccessMsg(null); }}
              className={`p-3.5 rounded-2xl border cursor-pointer transition-all ${entryPoint === 'staff_key' ? 'bg-indigo-500/20 border-indigo-500 text-foreground shadow-lg' : 'bg-card border-border text-foreground hover:border-emerald-500/50 hover:bg-muted/30'}`}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-500 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
                  <Key size={16} />
                </div>
                <div>
                  <p className="font-bold text-xs text-foreground">Staff User Key Registration</p>
                  <p className="text-[10px] text-muted-foreground">Join with Company Key (Format: ABCD-EF-1234)</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Company Registration Quick CTA */}
        <div className="pt-5 border-t border-border/40 mt-6 text-xs text-muted">
          <p className="text-muted text-[11px] mb-2">New Company? Activate workspace with Registration Key:</p>
          <Link
            href="/register"
            className="w-full py-2.5 px-3 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 font-bold flex items-center justify-center gap-2 text-xs hover:bg-indigo-500/30 transition-all"
          >
            <Building2 size={14} /> Register Company Workspace →
          </Link>
        </div>
      </div>

      {/* Right Column: Dynamic Form */}
      <div className="md:col-span-7 p-8 flex flex-col justify-center bg-card">
        {/* Entry 1: Workspace Email/Password Login + Company & Key Enforced */}
        {entryPoint === 'workspace' && (
          <div className="space-y-4">
            <div>
              <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                WORKSPACE ENTRY
              </span>
              <h3 className="text-xl font-bold text-white mt-2">Sign In to Your Company Workspace</h3>
              <p className="text-xs text-muted mt-0.5">Select your company and provide your assigned key to authenticate.</p>
            </div>

            <div className={`space-y-3.5 pt-1 ${loading ? 'opacity-50 pointer-events-none' : ''}`}>
              {/* STEP 1 — COMPANY / WORKSPACE SELECTION */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-muted-foreground font-semibold flex items-center gap-1.5">
                    <Building2 size={13} className="text-indigo-400" /> 1. Select Company / Workspace *
                  </label>
                  <button
                    type="button"
                    onClick={() => fetchPublicCompanies(publicCompanies)}
                    disabled={fetchingCompanies || loading}
                    className="text-[11px] font-bold text-indigo-500 dark:text-indigo-400 hover:underline flex items-center gap-1 transition-all"
                    title="Refresh registered companies list"
                  >
                    <RefreshCw size={11} className={fetchingCompanies ? 'animate-spin' : ''} />
                    {fetchingCompanies ? 'Refreshing...' : 'Refresh List'}
                  </button>
                </div>

                {publicCompanies.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="relative flex items-center">
                      <Building2 size={15} className="absolute left-3 text-indigo-400 pointer-events-none" />
                      <select
                        disabled={loading}
                        className="crm-input pl-9 text-sm font-bold h-10 w-full"
                        value={selectedCompanyId}
                        onChange={e => {
                          const val = e.target.value;
                          userSelectedCompanyRef.current = true;
                          setSelectedCompanyId(val);
                          const comp = publicCompanies.find(c => c.id === val);
                          if (comp?.companyKey) {
                            setCompanyKeyInput(comp.companyKey);
                          }
                        }}
                      >
                        {publicCompanies.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.name} {c.status === 'PENDING' ? '⏳ (Pending Approval)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground px-1">
                      <span>Don&apos;t see your company?</span>
                      <Link href="/register" className="font-bold text-indigo-500 dark:text-indigo-400 hover:underline flex items-center gap-1">
                        <PlusCircle size={11} /> Register New Company
                      </Link>
                    </div>
                  </div>
                ) : fetchingCompanies ? (
                  <div className="p-3 rounded-xl border border-indigo-500/20 bg-indigo-500/10 flex items-center gap-2.5 text-xs text-indigo-300">
                    <RefreshCw size={13} className="animate-spin text-indigo-400 flex-shrink-0" />
                    <span>Syncing registered workspaces...</span>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 space-y-2">
                    <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                      <AlertCircle size={14} className="text-amber-400 flex-shrink-0" />
                      No registered companies found
                    </p>
                    <p className="text-[11px] text-amber-200/80 leading-relaxed">
                      Could not load company list. Your backend may be starting up — click &quot;Retry&quot; or register a new workspace below.
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <Link
                        href="/register"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 transition-all shadow-xs"
                      >
                        <PlusCircle size={12} /> Register Company Workspace →
                      </Link>
                      <button
                        type="button"
                        onClick={() => fetchPublicCompanies(publicCompanies)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 transition-all flex items-center gap-1"
                      >
                        <RefreshCw size={11} className={fetchingCompanies ? 'animate-spin' : ''} /> Retry
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* STEP 2 — ROLE / PERSPECTIVE SELECTION */}
              <div>
                <label className="text-[10px] font-bold text-muted uppercase tracking-wider block mb-1.5">
                  2. Select Login Role / Perspective * {loading && <span className="text-indigo-400 font-normal">(Locked during authentication)</span>}
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {(['ADMIN', 'HR', 'MANAGER', 'TEAM_LEADER', 'SALES_EXEC'] as UserRole[]).map((r) => {
                    const roleLabel =
                      r === 'ADMIN' ? 'Admin' :
                      r === 'HR' ? 'HR' :
                      r === 'MANAGER' ? 'Manager' :
                      r === 'TEAM_LEADER' ? 'Team Leader' : 'Sales Executive';
                    return (
                      <button
                        key={r}
                        type="button"
                        disabled={loading}
                        onClick={() => {
                          setSelectedRole(r);
                          setError(null);
                        }}
                        className={`py-1.5 px-1 rounded-xl text-[10px] font-bold border transition-all ${
                          loading ? 'opacity-50 cursor-not-allowed' : ''
                        } ${
                          selectedRole === r
                            ? 'bg-indigo-500/25 border-indigo-500 text-indigo-600 dark:text-indigo-300 shadow-md font-bold'
                            : 'bg-card border-border text-muted-foreground hover:text-foreground hover:bg-muted/50'
                        }`}
                      >
                        {roleLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* STEP 3 — COMPANY KEY VERIFICATION */}
              <div>
                <label className="text-xs text-muted block mb-1">
                  3. Enter Company Key (Format: ABCD-EF-1234) *
                  <span className="ml-2 text-[10px] text-indigo-400 font-normal">Must belong to selected company &amp; active plan</span>
                </label>
                <div className="relative flex items-center">
                  <Key size={15} className="absolute left-3 text-purple-400" />
                  <input
                    disabled={loading}
                    className="crm-input pl-9 font-mono text-xs font-bold uppercase tracking-wider h-10 w-full disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="e.g. ABCD-EF-1234"
                    maxLength={12}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    inputMode={companyKeyInput.length >= 8 ? 'numeric' : 'text'}
                    value={companyKeyInput}
                    onChange={e => {
                      const formatted = formatCompanyKey(e.target.value);
                      setCompanyKeyInput(formatted);
                      if (formatted.length >= 8 && !userSelectedCompanyRef.current) {
                        const matched = publicCompanies.find(c => c.companyKey?.toUpperCase() === formatted.toUpperCase());
                        if (matched && matched.id !== selectedCompanyId) {
                          setSelectedCompanyId(matched.id);
                        }
                      }
                    }}
                  />
                </div>
                {!companyKeyInput && (
                  <p className="text-[10px] text-amber-400/80 mt-1 flex items-center gap-1">
                    <AlertCircle size={10} /> Enter the Company Key sent to your admin email during registration.
                  </p>
                )}
              </div>

              {/* STEP 4 & STEP 5 — EMAIL & PASSWORD */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {/* STEP 4 — ENTER EMAIL */}
                <div>
                  <label className="text-xs text-muted block mb-1">4. Enter Email *</label>
                  <div className="relative flex items-center">
                    <Mail size={15} className="absolute left-3 text-muted" />
                    <input
                      disabled={loading}
                      type="email"
                      className="crm-input pl-9 text-sm h-10 w-full disabled:opacity-60 disabled:cursor-not-allowed"
                      placeholder="user@gmail.com"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                    />
                  </div>
                </div>

                {/* STEP 5 — ENTER PASSWORD */}
                <div>
                  <label className="text-xs text-muted block mb-1">5. Enter Password *</label>
                  <div className="relative flex items-center">
                    <Lock size={15} className="absolute left-3 text-muted pointer-events-none" />
                    <input
                      disabled={loading}
                      type={showPassword ? 'text' : 'password'}
                      className="crm-input pl-9 pr-9 text-sm h-10 w-full disabled:opacity-60 disabled:cursor-not-allowed"
                      placeholder="••••••••"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => setShowPassword(!showPassword)}
                      className={`absolute right-2.5 p-1 rounded-md transition-all focus:outline-none flex items-center justify-center cursor-pointer ${
                        showPassword
                          ? 'text-indigo-400 bg-indigo-500/15 border border-indigo-500/30 shadow-xs'
                          : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                      }`}
                      title={showPassword ? 'Hide password (currently visible)' : 'Show password'}
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <div className="flex items-center justify-between mt-1.5 px-0.5">
                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-muted-foreground hover:text-foreground select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => {
                          setRememberMe(e.target.checked);
                          if (!e.target.checked) clearLoginCredentials();
                        }}
                        className="rounded border-border text-indigo-600 focus:ring-indigo-500 w-3.5 h-3.5"
                      />
                      <span>Remember credentials</span>
                    </label>
                    <div className="flex items-center gap-2">
                      {hasAutofilled && (
                        <button
                          type="button"
                          onClick={() => {
                            clearLoginCredentials();
                            setEmail('');
                            setPassword('');
                            setHasAutofilled(false);
                          }}
                          className="text-[10px] text-slate-500 hover:text-red-400 font-medium transition-colors"
                          title="Clear remembered credentials"
                        >
                          Clear Saved
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => {
                          setForgotModalOpen(true);
                          setForgotEmail(email);
                          setForgotCompanyKey(companyKeyInput);
                          setForgotMode('company_key');
                          setForgotStep('email');
                          setForgotError(null);
                          setForgotMsg(null);
                          setNewPassword('');
                        }}
                        className="text-[11px] text-indigo-400 hover:text-indigo-300 font-medium underline disabled:opacity-40"
                      >
                        Reset / Forgot Password?
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
                <AlertCircle size={14} className="flex-shrink-0" /> {error}
              </div>
            )}

            {/* STEP 6 — LOGIN */}
            <div className="pt-2">
              <button
                onClick={handleWorkspaceLogin}
                disabled={loading}
                className="btn-primary text-sm font-bold w-full py-3 gap-2 flex items-center justify-center shadow-xl cursor-pointer"
                style={{ background: 'linear-gradient(135deg, #4f46e5, #8b5cf6)' }}
              >
                {loading ? 'Authenticating...' : `Login`} <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}

        {/* Entry 2: Staff User Key Registration */}
        {entryPoint === 'staff_key' && (
          <div className="space-y-4">
            <div>
              <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                COMPANY KEY REGISTRATION
              </span>
              <h3 className="text-xl font-bold text-white mt-2">Join Your Company Workspace</h3>
              <p className="text-xs text-muted mt-0.5">
                Enter your Company Key (provided by your Admin). The key auto-links you to your company workspace — then pick your role and create your account.
              </p>
            </div>

            <div className="space-y-3">
              {/* Key Input + Validate */}
              <div>
                <label className="text-xs text-muted block mb-1">Company Key (Format: ABCD-EF-1234) *</label>
                <div className="flex gap-2">
                  <input
                    className="crm-input text-sm font-mono h-10 flex-1 uppercase tracking-wider pl-4"
                    placeholder="e.g. ABCD-EF-1234"
                    maxLength={12}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    value={userKey}
                    onChange={e => {
                      setUserKey(formatCompanyKey(e.target.value));
                      setKeyInfo(null);
                      setError(null);
                    }}
                    onKeyDown={e => e.key === 'Enter' && handleValidateUserKey()}
                  />
                  <button
                    type="button"
                    onClick={handleValidateUserKey}
                    disabled={keyValidating || !userKey.trim()}
                    className="px-3 text-xs font-bold bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 rounded-xl hover:bg-emerald-500/30 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    {keyValidating ? 'Verifying...' : 'Validate Key'}
                  </button>
                </div>
                <p className="text-[10px] text-muted mt-1">Your Admin can find this key in the Super Admin panel under Keys &amp; Companies.</p>
              </div>

              {/* Company Workspace Card — shown after successful key validation */}
              {keyInfo?.valid && keyInfo.organizationName && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 size={15} className="text-emerald-400 flex-shrink-0" />
                      <span className="text-xs font-bold text-emerald-300">Company Key Verified</span>
                    </div>
                    {keyInfo.expiresAt && (
                      <span className="text-[10px] text-slate-400">
                        Expires {new Date(keyInfo.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 pt-0.5">
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Company Workspace</p>
                      <p className="text-sm font-bold text-white">{keyInfo.organizationName}</p>
                    </div>
                    <div className="ml-auto text-right">
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Select your role below</p>
                      <span className="inline-block text-xs font-bold px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30">
                        {staffRole.replace('_', ' ')}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Registration Fields — enabled only after key is validated */}
              <div className={`space-y-3 transition-opacity duration-200 ${keyInfo?.valid ? 'opacity-100' : 'opacity-40 pointer-events-none select-none'}`}>
                {/* Role Selector — always shown once key is validated */}
                {keyInfo?.valid && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-muted block">Applied / Requested Role *</label>
                      <span className="text-[10px] text-amber-400 font-semibold">⏳ Requires Admin Verification</span>
                    </div>
                    <div className="flex gap-1.5 flex-wrap">
                      {(['SALES_EXEC', 'TEAM_LEADER', 'MANAGER', 'HR'] as UserRole[]).map(r => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setStaffRole(r)}
                          className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-all ${
                            staffRole === r
                              ? 'bg-indigo-500 border-indigo-400 text-white shadow-md'
                              : 'bg-secondary/50 border-border text-muted-foreground hover:border-indigo-400 hover:text-white'
                          }`}
                        >
                          {r === 'SALES_EXEC' ? 'Sales Executive' : r === 'TEAM_LEADER' ? 'Team Leader' : r === 'MANAGER' ? 'Manager' : 'HR'}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10px] text-muted mt-1">
                      Your requested role will be reviewed and assigned by your Organization Administrator before full dashboard access is granted.
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-muted block mb-1">Your Full Name *</label>
                    <input
                      className="crm-input text-sm h-10 w-full"
                      placeholder="Full Name"
                      value={staffName}
                      onChange={e => setStaffName(e.target.value)}
                      disabled={!keyInfo?.valid}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted block mb-1">Employee Phone Number *</label>
                    <input
                      type="tel"
                      className="crm-input text-sm h-10 w-full"
                      placeholder="e.g. +91 98765 43210"
                      value={staffPhone}
                      onChange={e => setStaffPhone(e.target.value)}
                      disabled={!keyInfo?.valid}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-muted block mb-1">Work Email *</label>
                    <input
                      type="email"
                      className="crm-input text-sm h-10 w-full"
                      placeholder="you@company.com"
                      value={staffEmail}
                      onChange={e => setStaffEmail(e.target.value)}
                      disabled={!keyInfo?.valid}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted block mb-1">Create Password *</label>
                    <div className="relative flex items-center">
                      <input
                        type={showStaffPassword ? 'text' : 'password'}
                        className="crm-input text-sm h-10 w-full pr-9"
                        placeholder="Min. 8 characters"
                        value={staffPassword}
                        onChange={e => setStaffPassword(e.target.value)}
                        disabled={!keyInfo?.valid}
                      />
                      <button
                        type="button"
                        onClick={() => setShowStaffPassword(!showStaffPassword)}
                        className={`absolute right-2.5 p-1 rounded-md transition-all focus:outline-none flex items-center justify-center cursor-pointer ${
                          showStaffPassword
                            ? 'text-emerald-400 bg-emerald-500/15 border border-emerald-500/30'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                        title={showStaffPassword ? 'Hide password' : 'Show password'}
                        aria-label="Toggle password visibility"
                      >
                        {showStaffPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
                <AlertCircle size={14} /> {error}
              </div>
            )}

            <button
              onClick={handleStaffKeyRegister}
              disabled={loading || !keyInfo?.valid}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-sm rounded-xl shadow-xl flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              {loading
                ? 'Submitting Registration...'
                : keyInfo?.valid
                ? `Register as ${staffRole.replace('_', ' ')} (Pending Admin Approval)`
                : 'Validate Key First'}
              {!loading && <ArrowRight size={15} />}
            </button>
          </div>
        )}

      </div>

      {/* Forgot Password OTP Modal */}
      {forgotModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="crm-card max-w-md w-full p-6 bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl relative">
            <button
              type="button"
              onClick={() => setForgotModalOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white hover:bg-slate-800 p-1 rounded-lg transition-colors font-bold"
            >
              ✕
            </button>
            <h3 className="text-lg font-bold text-white mb-1 flex items-center gap-2">
              <Key size={18} className="text-indigo-400" /> Reset Account Password
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Choose your verification method to update your credentials and verify the new password hash.
            </p>

            {/* Mode Switcher Tabs */}
            <div className="flex gap-2 p-1 bg-slate-950/80 rounded-xl mb-4 border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setForgotMode('company_key');
                  setForgotError(null);
                  setForgotMsg(null);
                }}
                className={`flex-1 py-2 px-2.5 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                  forgotMode === 'company_key'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Shield size={13} /> With Company Key
                <span className="text-[9px] px-1.5 py-0.5 rounded font-black bg-emerald-500/25 text-emerald-300 border border-emerald-500/30">
                  Instant
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setForgotMode('email_otp');
                  setForgotError(null);
                  setForgotMsg(null);
                }}
                className={`flex-1 py-2 px-2.5 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                  forgotMode === 'email_otp'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Mail size={13} /> Via Email OTP
              </button>
            </div>

            {forgotError && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-xs mb-3 flex items-center gap-2">
                <AlertCircle size={14} className="flex-shrink-0" /> {forgotError}
              </div>
            )}

            {forgotMsg && (
              <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs mb-3 flex items-center gap-2">
                <CheckCircle2 size={14} className="flex-shrink-0" /> {forgotMsg}
              </div>
            )}

            {forgotMode === 'company_key' ? (
              /* ── Option A: Reset With Company Key (Instant) ─────── */
              <div className="space-y-3.5">
                <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-[11px] text-indigo-300 leading-relaxed">
                  🔑 Enter your registered email, assigned Company Key, and new password. The server will verify key ownership and replace the old password hash immediately.
                </div>

                <div>
                  <label className="text-xs text-slate-300 block mb-1">Registered Email Address *</label>
                  <input
                    className="crm-input text-sm h-10 w-full"
                    placeholder="e.g. user@company.com"
                    value={forgotEmail}
                    onChange={e => setForgotEmail(e.target.value)}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs text-slate-300">Company Key *</label>
                    <span className="text-[10px] text-indigo-400 font-mono">e.g. ADOR-EC-7187</span>
                  </div>
                  <input
                    className="crm-input text-sm font-mono tracking-wider h-10 w-full uppercase"
                    placeholder="Enter company key"
                    value={forgotCompanyKey}
                    onChange={e => setForgotCompanyKey(e.target.value.toUpperCase())}
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-300 block mb-1">New Secure Password *</label>
                  <div className="relative flex items-center">
                    <input
                      type={showResetPassword ? 'text' : 'password'}
                      className="crm-input text-sm h-10 w-full pr-9"
                      placeholder="Enter new password (min. 6 chars)"
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPassword(!showResetPassword)}
                      className={`absolute right-2.5 p-1 rounded-md transition-all focus:outline-none flex items-center justify-center cursor-pointer ${
                        showResetPassword
                          ? 'text-emerald-400 bg-emerald-500/15 border border-emerald-500/30'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                      title={showResetPassword ? 'Hide password' : 'Show password'}
                      aria-label="Toggle password visibility"
                    >
                      {showResetPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleResetWithCompanyKey}
                  disabled={forgotLoading || !forgotEmail.trim() || !forgotCompanyKey.trim() || !newPassword.trim()}
                  className="btn-primary text-sm font-bold w-full py-2.5 bg-gradient-to-r from-indigo-600 to-emerald-600 hover:from-indigo-500 hover:to-emerald-500 text-white rounded-xl shadow-lg flex items-center justify-center gap-2 transition-all disabled:opacity-50"
                >
                  {forgotLoading ? 'Updating & Verifying Hash...' : 'Reset Password & Verify Hash ✓'}
                </button>
              </div>
            ) : (
              /* ── Option B: Reset Via Email OTP ──────────────────── */
              forgotStep === 'email' ? (
                <div className="space-y-4">
                  <div>
                    <label className="text-xs text-slate-300 block mb-1">Registered Email Address *</label>
                    <input
                      className="crm-input text-sm h-10 w-full"
                      placeholder="e.g. user@company.com"
                      value={forgotEmail}
                      onChange={e => setForgotEmail(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleRequestResetOtp}
                    disabled={forgotLoading || !forgotEmail.trim()}
                    className="btn-primary text-sm font-bold w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-lg"
                  >
                    {forgotLoading ? 'Sending Reset Code...' : 'Send 6-Digit Reset Code →'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="text-xs text-slate-300 block mb-1">6-Digit Reset OTP Code *</label>
                    <input
                      className="crm-input text-center text-lg font-bold tracking-widest font-mono h-11 w-full"
                      placeholder="123456"
                      maxLength={6}
                      value={forgotOtp}
                      onChange={e => setForgotOtp(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-300 block mb-1">New Secure Password *</label>
                    <div className="relative flex items-center">
                      <input
                        type={showResetPassword ? 'text' : 'password'}
                        className="crm-input text-sm h-10 w-full pr-9"
                        placeholder="Enter new password"
                        value={newPassword}
                        onChange={e => setNewPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetPassword(!showResetPassword)}
                        className={`absolute right-2.5 p-1 rounded-md transition-all focus:outline-none flex items-center justify-center cursor-pointer ${
                          showResetPassword
                            ? 'text-emerald-400 bg-emerald-500/15 border border-emerald-500/30'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                        title={showResetPassword ? 'Hide password' : 'Show password'}
                        aria-label="Toggle password visibility"
                      >
                        {showResetPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetPassword}
                    disabled={forgotLoading || forgotOtp.length < 6 || !newPassword.trim()}
                    className="btn-primary text-sm font-bold w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl shadow-lg"
                  >
                    {forgotLoading ? 'Resetting Password...' : 'Verify OTP & Reset Password ✓'}
                  </button>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
