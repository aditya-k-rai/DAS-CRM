'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { clearLeadDirectoryCaches, clearAllDashboardCaches } from '@/lib/cacheUtils';

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'HR' | 'MANAGER' | 'TEAM_LEADER' | 'SALES_EXEC' | 'UNASSIGNED';
export type PlanType = 'FREE_TRIAL' | 'GROW' | 'GROWTH' | 'BUSINESS' | 'ENTERPRISE' | 'PRO' | 'MAX' | 'STARTER' | 'BASIC' | 'PRO_50' | 'PRO_MAX';

/**
 * 🎯 SINGLE SOURCE OF TRUTH: Canonical SaaS Plan Seat Allocation
 * Maps plan tiers strictly to their exact user seat limit.
 */
export function getPlanSeatQuota(planType?: string): number {
  if (!planType) return 18;
  const p = planType.toUpperCase().replace(/\s+/g, '_');
  switch (p) {
    case 'FREE_TRIAL':
    case 'TRIAL':
      return 6;
    case 'GROW':
    case 'GROWTH':
    case 'STARTER':
    case 'BASIC':
      return 6;
    case 'BUSINESS':
    case 'PRO':
      return 18;
    case 'PRO_50':
      return 50;
    case 'ENTERPRISE':
    case 'PRO_MAX':
    case 'MAX':
      return 60;
    default:
      return 18;
  }
}

export function formatPlanName(planType?: string): string {
  if (!planType) return 'Business Plan';
  const p = planType.toUpperCase().replace(/\s+/g, '_');
  switch (p) {
    case 'FREE_TRIAL': return 'Free Trial';
    case 'GROW': case 'GROWTH': return 'Grow Plan';
    case 'BUSINESS': return 'Business Plan';
    case 'ENTERPRISE': return 'Enterprise Plan';
    case 'PRO': return 'Pro Plan';
    case 'PRO_50': return 'Pro 50 Plan';
    case 'PRO_MAX': case 'MAX': return 'Enterprise Max';
    default: return `${planType.replace('_', ' ')} Plan`;
  }
}

export interface PlanConfig {
  id: PlanType;
  name: string;
  seats: number;
  durationMinDays?: number;
  durationMaxDays?: number;
  defaultDurationDays?: number;
  hasAllAiFeatures: boolean;
  hasWhatsApp: boolean;
  hasEmailMarketing: boolean;
  upgradeable?: boolean;
  emailMonthlyQuota?: number;
  whatsAppCreditQuota?: number;
  description: string;
}

export const PLAN_CONFIGS: Record<string, PlanConfig> = {
  FREE_TRIAL: {
    id: 'FREE_TRIAL',
    name: 'Free Trial Plan',
    seats: 6,
    durationMinDays: 15,
    durationMaxDays: 40,
    defaultDurationDays: 30,
    hasAllAiFeatures: false,
    hasWhatsApp: false,
    hasEmailMarketing: false,
    upgradeable: true,
    emailMonthlyQuota: 0,
    whatsAppCreditQuota: 0,
    description: '6 Users · Core CRM Pipeline · Trial period only',
  },
  GROW: {
    id: 'GROW',
    name: 'Grow Plan',
    seats: 6,
    hasAllAiFeatures: false, // Blocked
    hasWhatsApp: false, // Blocked
    hasEmailMarketing: false, // Blocked
    upgradeable: false, // Self-upgrade not available — contact Super Admin
    emailMonthlyQuota: 0,
    whatsAppCreditQuota: 0,
    description: 'Total 6 Employees Quota · Core CRM · No WhatsApp or Email · Cannot self-upgrade',
  },
  GROWTH: {
    id: 'GROWTH',
    name: 'Grow Plan',
    seats: 6,
    hasAllAiFeatures: false,
    hasWhatsApp: false,
    hasEmailMarketing: false,
    upgradeable: false,
    emailMonthlyQuota: 0,
    whatsAppCreditQuota: 0,
    description: 'Total 6 Employees Quota · Core CRM · No WhatsApp or Email · Cannot self-upgrade',
  },
  BUSINESS: {
    id: 'BUSINESS',
    name: 'Business Plan',
    seats: 18,
    hasAllAiFeatures: true,
    hasWhatsApp: true,
    hasEmailMarketing: true,
    upgradeable: true,
    emailMonthlyQuota: 5000,
    whatsAppCreditQuota: 20000,
    description: 'Total 18 Users Quota · All Features · 5k Email/mo · 20k WhatsApp Credit Quota',
  },
  ENTERPRISE: {
    id: 'ENTERPRISE',
    name: 'Enterprise Plan',
    seats: 60,
    hasAllAiFeatures: true,
    hasWhatsApp: true,
    hasEmailMarketing: true,
    upgradeable: false, // Highest tier
    emailMonthlyQuota: 0, // Unlimited
    whatsAppCreditQuota: 0, // Unlimited
    description: 'Total 60 Users Quota · All Features No Limit (Unlimited Email & WhatsApp)',
  },
};

export interface CompanySubscription {
  id: string;
  companyName: string;
  planType: PlanType;
  trialDaysLeft: number;
  isExpired: boolean;
  userSeatsAllocated: number;
  userSeatsUsed: number;
  hasTeamLeaders: boolean;
  features: {
    whatsApp: boolean; // HARD-BLOCKED during FREE_TRIAL and GROWTH
    emailAutomation: boolean; // HARD-BLOCKED during FREE_TRIAL and GROWTH
    aiLeadScoring: boolean;
    customSalaryBuilder: boolean;
    exportCSV: boolean;
  };
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
  companyId: string;
  companyName: string;
  phone?: string;
  managerId?: string;
  teamLeaderId?: string;
  hasAssignedRole?: boolean;
  roleNotAssigned?: boolean;
  unassignedMessage?: string;
}

export interface RoleTransitionLock {
  id: string;
  oldRole: string;
  newRole: string;
  initiatedAt: string;
  expiresAt: string;
  hoursRemaining: number;
}

export const MOCK_COMPANY_SUB: CompanySubscription = {
  id: 'comp_default',
  companyName: 'Adorable Trading',
  planType: 'BUSINESS',
  trialDaysLeft: 30,
  isExpired: false,
  userSeatsAllocated: 18, // Business Plan standard quota
  userSeatsUsed: 3, // 3 verified active seats (Admin, Sales Exec, Manager)
  hasTeamLeaders: true,
  features: {
    whatsApp: true,
    emailAutomation: true,
    aiLeadScoring: true,
    customSalaryBuilder: true,
    exportCSV: true,
  },
};

export const DEMO_USERS: Record<UserRole, UserProfile> = {
  SUPER_ADMIN: {
    id: 'usr_super',
    name: 'Super Administrative',
    email: 'adtyamighty@gmail.com',
    role: 'SUPER_ADMIN',
    avatar: 'SA',
    companyId: 'platform_system',
    companyName: 'Adorable Trading System Admin',
  },
  ADMIN: {
    id: 'usr_admin',
    name: 'Admin',
    email: 'admin@das.com',
    role: 'ADMIN',
    avatar: 'AD',
    companyId: 'comp_das',
    companyName: 'Adorable Trading',
  },
  HR: {
    id: 'usr_hr',
    name: 'HR Manager',
    email: 'hr@das.com',
    role: 'HR',
    avatar: 'HR',
    companyId: 'comp_das',
    companyName: 'Adorable Trading',
  },
  MANAGER: {
    id: 'usr_mgr',
    name: 'Department Manager',
    email: 'manager@das.com',
    role: 'MANAGER',
    avatar: 'MG',
    companyId: 'comp_das',
    companyName: 'Adorable Trading',
  },
  TEAM_LEADER: {
    id: 'usr_tl',
    name: 'Team Leader',
    email: 'teamleader@das.com',
    role: 'TEAM_LEADER',
    avatar: 'TL',
    companyId: 'comp_das',
    companyName: 'Adorable Trading',
    managerId: 'usr_mgr',
  },
  SALES_EXEC: {
    id: 'usr_rep',
    name: 'Sales Executive',
    email: 'rep@das.com',
    role: 'SALES_EXEC',
    avatar: 'SE',
    companyId: 'comp_das',
    companyName: 'Adorable Trading',
    managerId: 'usr_mgr',
    teamLeaderId: 'usr_tl',
  },
  UNASSIGNED: {
    id: 'usr_unassigned',
    name: 'Unassigned User',
    email: 'unassigned@das.com',
    role: 'UNASSIGNED',
    avatar: 'UA',
    companyId: 'comp_das',
    companyName: 'Adorable Trading',
    hasAssignedRole: false,
    roleNotAssigned: true,
    unassignedMessage: 'Your role is not assigned. Contact Admin or Manager.',
  },
};

interface AuthContextType {
  currentUser: UserProfile;
  subscription: CompanySubscription;
  token: string | null;
  roleTransitionLock: RoleTransitionLock | null;
  isLocked: boolean;
  switchRole: (role: UserRole) => void;
  updateSubscription: (sub: Partial<CompanySubscription>) => void;
  toggleScenario: (hasTL: boolean) => void;
  canEdit: () => boolean;
  canAccessFeature: (feat: keyof CompanySubscription['features']) => boolean;
  canAccessAIFeature: (feature: 'lead-scoring' | 'chat-instructions' | 'templates' | 'automation' | 'analytics') => boolean;
  isSeatExceeded: boolean;
  setAuthSession: (user: UserProfile, token: string, sub?: CompanySubscription, refreshToken?: string) => void;
  updateUserProfile: (updates: Partial<UserProfile>) => void;
  logout: () => void;
  setRoleLockState: (lock: RoleTransitionLock | null) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function normalizeRoleStr(r?: any): UserRole {
  // SECURITY: Never escalate an unknown/empty role to ADMIN.
  // If the role is missing or unrecognized, it must be UNASSIGNED (lowest privilege).
  if (!r) return 'UNASSIGNED';
  let str = '';
  if (typeof r === 'string') {
    str = r;
  } else if (typeof r === 'object' && r !== null) {
    str = typeof r.name === 'string' ? r.name : typeof r.role === 'string' ? r.role : String(r);
  } else {
    str = String(r);
  }

  const norm = str.trim().toUpperCase();
  if (norm === 'UNASSIGNED' || norm === 'NONE' || norm === 'NO_ROLE' || norm === 'PENDING' || norm === '') return 'UNASSIGNED';
  if (norm === 'SUPER_ADMIN' || norm === 'SYSTEM_ADMIN' || norm === 'SUPERADMIN') return 'SUPER_ADMIN';
  if (norm === 'ADMIN' || norm === 'TENANT_ADMIN' || norm === 'OWNER' || norm === 'COMPANY_ADMIN') return 'ADMIN';
  if (norm === 'HR' || norm === 'HR_MANAGER' || norm === 'HUMAN_RESOURCES' || norm === 'HR_ADMIN' || norm === 'HR_EXEC') return 'HR';
  if (norm === 'MANAGER' || norm === 'DEPT_MANAGER' || norm === 'SALES_MANAGER') return 'MANAGER';
  if (norm === 'TEAM_LEADER' || norm === 'TL' || norm === 'LEAD') return 'TEAM_LEADER';
  if (norm === 'SALES_EXEC' || norm === 'EMPLOYEE' || norm === 'STAFF' || norm === 'REP' || norm === 'EXECUTIVE' || norm === 'SALES_REP' || norm === 'SALES' || norm === 'USER' || norm === 'VIEWER') return 'SALES_EXEC';

  // SECURITY: Any unrecognized role string → UNASSIGNED (least privilege), never ADMIN.
  return 'UNASSIGNED';
}

export function inferRoleFromEmail(email?: string | null): UserRole | null {
  if (!email) return null;
  const em = email.toLowerCase().trim();
  if (em === 'adtyamighty@gmail.com') return 'SUPER_ADMIN';
  if (em.includes('hr.manager') || em.includes('hr@') || em.includes('.hr@') || em.startsWith('hr.')) return 'HR';
  if (em.includes('manager@') || em.includes('.mgr@') || em.startsWith('mgr.') || em.includes('.manager@')) return 'MANAGER';
  if (em.includes('lead@') || em.includes('.tl@') || em.startsWith('tl.') || em.includes('teamleader@')) return 'TEAM_LEADER';
  if (em.includes('sales@') || em.includes('.rep@') || em.includes('exec@') || em.includes('employee@') || em.startsWith('rep.')) return 'SALES_EXEC';
  if (em.includes('admin@') || em.includes('owner@')) return 'ADMIN';
  return null;
}

export function validateEmailRoleMatch(email?: string | null, selectedRole?: UserRole): { valid: boolean; expectedRole?: UserRole } {
  if (!email || !selectedRole) return { valid: true };
  const expected = inferRoleFromEmail(email);
  if (!expected) return { valid: true };
  return {
    valid: normalizeRoleStr(expected) === normalizeRoleStr(selectedRole),
    expectedRole: expected,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserProfile>(() => {
    if (typeof window !== 'undefined') {
      // SECURITY: Restore session ONLY when BOTH a token AND a stored user profile exist.
      // Never restore from role alone — that has no proof of real authentication.
      const storedToken = localStorage.getItem('das_crm_token');
      const stored = localStorage.getItem('das_crm_user');

      if (storedToken && stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.email && parsed.id) {
            // Validate it is not the demo sentinel — demo accounts have no real token
            const isDemoSentinel =
              parsed.id === 'usr_admin' ||
              parsed.id === 'usr_hr' ||
              parsed.id === 'usr_mgr' ||
              parsed.id === 'usr_tl' ||
              parsed.id === 'usr_rep' ||
              parsed.id === 'usr_unassigned' ||
              parsed.id === 'usr_super';

            if (!isDemoSentinel) {
              parsed.role = normalizeRoleStr(parsed.role || inferRoleFromEmail(parsed.email));
              // Prevent SUPER_ADMIN escalation for non-super-admin emails
              if (parsed.role === 'SUPER_ADMIN' && parsed.email?.toLowerCase() !== 'adtyamighty@gmail.com') {
                parsed.role = 'ADMIN';
              }
              // Patch company name from last registered company if needed
              if (!parsed.companyName || parsed.companyName === 'DAS Organization') {
                try {
                  const lastReg = JSON.parse(localStorage.getItem('last_registered_company') || '{}');
                  if (lastReg?.name) parsed.companyName = lastReg.name;
                } catch (_) {}
              }
              // Patch phone if missing
              if (!parsed.phone) {
                try {
                  const lastReg = JSON.parse(localStorage.getItem('last_registered_company') || '{}');
                  if (lastReg?.phone) parsed.phone = lastReg.phone;
                } catch (_) {}
              }
              return parsed;
            }
          }
        } catch (_) {}
      }

      // SECURITY: No valid token+user pair found. Do NOT fall back to any DEMO user.
      // The AuthGuard in (dashboard)/layout.tsx will redirect to /login.
      // Return the minimum-privilege sentinel so nothing is rendered.
    }
    return DEMO_USERS.UNASSIGNED;
  });

  const [subscription, setSubscription] = useState<CompanySubscription>(() => {
    if (typeof window !== 'undefined') {
      const storedSub = localStorage.getItem('das_crm_subscription');
      if (storedSub) {
        try {
          const parsed = JSON.parse(storedSub);
          if (parsed && parsed.companyName && parsed.companyName !== 'DAS Organization') {
            const plan: PlanType = parsed.planType || 'BUSINESS';
            parsed.planType = plan;
            parsed.userSeatsAllocated = parsed.userSeatsAllocated || getPlanSeatQuota(plan);
            return parsed;
          }
        } catch (_) {}
      }
      const storedUser = localStorage.getItem('das_crm_user');
      if (storedUser) {
        try {
          const parsedUser = JSON.parse(storedUser);
          if (parsedUser && parsedUser.companyName && parsedUser.companyName !== 'DAS Organization') {
            const plan: PlanType = 'BUSINESS';
            return {
              ...MOCK_COMPANY_SUB,
              id: parsedUser.companyId || 'comp_current',
              companyName: parsedUser.companyName,
              planType: plan,
              userSeatsAllocated: getPlanSeatQuota(plan),
            };
          }
        } catch (_) {}
      }
      const lastReg = localStorage.getItem('last_registered_company');
      if (lastReg) {
        try {
          const parsedReg = JSON.parse(lastReg);
          if (parsedReg?.name) {
            const plan: PlanType = (parsedReg.planTier || 'BUSINESS') as PlanType;
            return {
              ...MOCK_COMPANY_SUB,
              id: parsedReg.id || 'comp_current',
              companyName: parsedReg.name,
              planType: plan,
              userSeatsAllocated: parsedReg.memberLimit || getPlanSeatQuota(plan),
            };
          }
        } catch (_) {}
      }
    }
    return MOCK_COMPANY_SUB;
  });

  const [token, setToken] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('das_crm_token');
    }
    return null;
  });
  const [roleTransitionLock, setRoleTransitionLock] = useState<RoleTransitionLock | null>(null);

  // Sync subscription companyName with currentUser companyName whenever currentUser changes
  useEffect(() => {
    if (currentUser?.companyName && currentUser.companyName !== 'DAS Organization' && subscription.companyName !== currentUser.companyName) {
      setSubscription(prev => ({
        ...prev,
        id: currentUser.companyId || prev.id,
        companyName: currentUser.companyName,
      }));
    }
  }, [currentUser?.companyName, currentUser?.companyId]);

  // Refresh live subscription/key validity status from PostgreSQL (/auth/me)
  useEffect(() => {
    if (!token || token.startsWith('demo_') || token.startsWith('offline_')) return;
    const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
    fetch(`${apiBase}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((me) => {
        if (me?.subscriptionSummary) {
          const sum = me.subscriptionSummary;
          setSubscription((prev) => {
            const nextPlan: PlanType = sum.planTier || prev.planType;
            const updated: CompanySubscription = {
              ...prev,
              id: me.companyId || prev.id,
              companyName: me.companyName || prev.companyName,
              planType: nextPlan,
              trialDaysLeft: sum.trialDaysLeft ?? prev.trialDaysLeft,
              isExpired: Boolean(sum.isExpired),
              userSeatsAllocated: sum.memberLimit ?? getPlanSeatQuota(nextPlan),
            };
            try {
              localStorage.setItem('das_crm_subscription', JSON.stringify(updated));
            } catch (_) {}
            return updated;
          });
        }
      })
      .catch(() => {});
  }, [token]);

  // localStorage hydration is fully handled by the lazy useState initializer above.
  // Enforce plan features
  useEffect(() => {
    if (subscription.planType === 'FREE_TRIAL' || subscription.planType === 'GROWTH' || subscription.planType === 'STARTER') {
      setSubscription(prev => ({
        ...prev,
        features: { ...prev.features, whatsApp: false, emailAutomation: false },
      }));
    }
  }, [subscription.planType]);

  const switchRole = (role: UserRole) => {
    const normRole = normalizeRoleStr(role);
    const targetUser = DEMO_USERS[normRole] || DEMO_USERS.ADMIN;
    setCurrentUser(targetUser);
    setToken('demo_active_token');
    localStorage.setItem('das_crm_active_role', normRole);
    localStorage.setItem('das_crm_user', JSON.stringify(targetUser));
    localStorage.setItem('das_crm_token', 'demo_active_token');
  };

  const updateSubscription = (patch: Partial<CompanySubscription>) => {
    setSubscription(prev => {
      const updated = {
        ...prev,
        ...patch,
        features: { ...prev.features, ...(patch.features || {}) },
      };
      // WhatsApp and Email are blocked on FREE_TRIAL and GROWTH
      if (updated.planType === 'FREE_TRIAL' || updated.planType === 'GROWTH' || updated.planType === 'STARTER') {
        updated.features.whatsApp = false;
        updated.features.emailAutomation = false;
      }
      if (updated.planType === 'BUSINESS' || updated.planType === 'ENTERPRISE' || updated.planType === 'PRO' || updated.planType === 'PRO_50' || updated.planType === 'PRO_MAX' || updated.planType === 'MAX') {
        updated.features.whatsApp = true;
        updated.features.emailAutomation = true;
      }
      return updated;
    });
  };

  const toggleScenario = (hasTL: boolean) => {
    setSubscription(prev => ({ ...prev, hasTeamLeaders: hasTL }));
  };

  const canEdit = useCallback((): boolean => {
    if (currentUser.role === 'SUPER_ADMIN') return true;
    if (roleTransitionLock) return false; // Lock out edits during 24hr transition
    if (subscription.isExpired) return false;
    return true;
  }, [currentUser.role, roleTransitionLock, subscription.isExpired]);

  const canAccessFeature = useCallback((feat: keyof CompanySubscription['features']): boolean => {
    if (currentUser.role === 'SUPER_ADMIN') return true;
    const plan = subscription.planType;
    // Hard block WhatsApp and Email Automation on FREE_TRIAL and GROWTH
    if ((plan === 'FREE_TRIAL' || plan === 'GROWTH' || plan === 'STARTER') && (feat === 'whatsApp' || feat === 'emailAutomation')) {
      return false;
    }
    return !!subscription.features[feat];
  }, [currentUser.role, subscription.planType, subscription.features]);

  const canAccessAIFeature = useCallback((feature: 'lead-scoring' | 'chat-instructions' | 'templates' | 'automation' | 'analytics'): boolean => {
    if (currentUser.role === 'SUPER_ADMIN') return true;
    const plan = subscription.planType;
    // Free Trial has ONLY the Lead Score feature
    if (plan === 'FREE_TRIAL' || plan === 'STARTER') {
      return feature === 'lead-scoring';
    }
    // Growth, Business, and Enterprise have all AI features
    return true;
  }, [currentUser.role, subscription.planType]);

  const isSeatExceeded = subscription.userSeatsUsed > subscription.userSeatsAllocated;

  const setAuthSession = (user: UserProfile, newTok: string, sub?: CompanySubscription, refreshToken?: string) => {
    let userPhone = user.phone;
    if (!userPhone && typeof window !== 'undefined') {
      try {
        const lastReg = JSON.parse(localStorage.getItem('last_registered_company') || '{}');
        if (lastReg?.phone) userPhone = lastReg.phone;
      } catch (_) {}
    }
    const normalizedUser = {
      ...user,
      role: normalizeRoleStr(user.role || inferRoleFromEmail(user.email)),
      phone: userPhone,
    };
    const compName = user.companyName || sub?.companyName || 'Organization Workspace';
    const effectivePlan: PlanType = sub?.planType || subscription.planType || 'BUSINESS';
    const allocatedSeats = sub?.userSeatsAllocated || getPlanSeatQuota(effectivePlan);

    const effectiveSub: CompanySubscription = sub ? {
      ...sub,
      companyName: compName,
      planType: effectivePlan,
      userSeatsAllocated: allocatedSeats,
    } : {
      ...subscription,
      id: user.companyId || subscription.id,
      companyName: compName,
      planType: effectivePlan,
      userSeatsAllocated: allocatedSeats,
    };

    setCurrentUser(normalizedUser);
    setToken(newTok);
    setSubscription(effectiveSub);

    localStorage.setItem('das_crm_user', JSON.stringify(normalizedUser));
    localStorage.setItem('das_crm_token', newTok);
    if (refreshToken) {
      localStorage.setItem('das_crm_refresh_token', refreshToken);
    }
    localStorage.setItem('das_crm_active_role', normalizedUser.role);
    localStorage.setItem('das_crm_subscription', JSON.stringify(effectiveSub));
  };

  const updateUserProfile = (updates: Partial<UserProfile>) => {
    setCurrentUser(prev => {
      const updated = { ...prev, ...updates };
      if (typeof window !== 'undefined') {
        localStorage.setItem('das_crm_user', JSON.stringify(updated));
        if (updates.phone) {
          try {
            const lastReg = JSON.parse(localStorage.getItem('last_registered_company') || '{}');
            lastReg.phone = updates.phone;
            localStorage.setItem('last_registered_company', JSON.stringify(lastReg));
          } catch (_) {}
        }
      }
      return updated;
    });
  };


  const logout = () => {
    setToken(null);
    setCurrentUser(DEMO_USERS.UNASSIGNED); // SECURITY: Never restore to ADMIN on logout
    setRoleTransitionLock(null);

    // Clear all session storage keys
    localStorage.removeItem('das_crm_user');
    localStorage.removeItem('das_crm_token');
    localStorage.removeItem('das_crm_refresh_token');
    localStorage.removeItem('das_crm_active_role');
    localStorage.removeItem('das_crm_subscription');

    // Clear session column reordering & layout customization
    localStorage.removeItem('das_crm_lead_col_order');
    localStorage.removeItem('das_crm_lead_col_titles');
    localStorage.removeItem('das_crm_lead_col_widths');
    localStorage.removeItem('das_crm_leads_col_order');

    // Invalidate and purge stale lead and dashboard caches to prevent cross-account sticking
    clearLeadDirectoryCaches();
    clearAllDashboardCaches();

    // Clear saved login credentials so they don't auto-fill on the next visit
    localStorage.removeItem('das_crm_login_v2');
    (['ADMIN', 'HR', 'MANAGER', 'TEAM_LEADER', 'SALES_EXEC', 'UNASSIGNED'] as const).forEach(r => {
      localStorage.removeItem(`das_crm_login_v2_${r}`);
    });

    // Expire the login cookies too
    const expiry = 'Thu, 01 Jan 1970 00:00:00 UTC';
    document.cookie = `das_crm_login_v2=; expires=${expiry}; path=/; SameSite=Lax`;
    (['ADMIN', 'HR', 'MANAGER', 'TEAM_LEADER', 'SALES_EXEC', 'UNASSIGNED'] as const).forEach(r => {
      document.cookie = `das_crm_login_v2_${r}=; expires=${expiry}; path=/; SameSite=Lax`;
    });
  };



  const setRoleLockState = (lock: RoleTransitionLock | null) => {
    setRoleTransitionLock(lock);
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        subscription,
        token,
        roleTransitionLock,
        isLocked: !!roleTransitionLock,
        switchRole,
        updateSubscription,
        toggleScenario,
        canEdit,
        canAccessFeature,
        canAccessAIFeature,
        isSeatExceeded,
        setAuthSession,
        updateUserProfile,
        logout,
        setRoleLockState,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    // SECURITY: When AuthContext is not available (SSR or missing provider),
    // return a completely locked-down state. NEVER grant ADMIN or any privileged
    // access as a fallback — this would be a privilege escalation by default.
    return {
      currentUser: DEMO_USERS.UNASSIGNED, // Lowest-privilege sentinel
      subscription: MOCK_COMPANY_SUB,
      token: null,
      roleTransitionLock: null,
      isLocked: true, // Lock everything
      switchRole: () => {},
      updateSubscription: () => {},
      toggleScenario: () => {},
      canEdit: () => false, // No edit access when unauthenticated
      canAccessFeature: () => false, // No feature access when unauthenticated
      canAccessAIFeature: () => false, // No AI access when unauthenticated
      isSeatExceeded: false,
      setAuthSession: () => {},
      updateUserProfile: () => {},
      logout: () => {},
      setRoleLockState: () => {},
    };
  }
  return ctx;
}
