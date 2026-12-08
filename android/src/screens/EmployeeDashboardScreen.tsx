/**
 * EmployeeDashboardScreen.tsx — DAS CRM Android (Sales Representative Workspace)
 *
 * Full 1:1 Parity with Web EmployeeRoleDashboard:
 * 1. 🎯 Welcome Banner & Live Rep Switcher (All Sales Reps vs Specific Rep)
 * 2. 📊 My Leads Overview (Total, New, Contacted, Qualified, Won)
 * 3. 🚀 New Leads Action Hub (Cards with direct Call, WhatsApp, and Details navigation)
 * 4. ⏰ Follow-ups Tracker (Due Today, Overdue, Completed with 1-tap verification toggle)
 * 5. 📅 Scheduled Meetings (Google Meet, Phone Call, In-Person)
 * 6. 💼 Active Opportunities & Deal Pipeline (Probability progress, target close, next step)
 * 7. 🌟 Performance & Goals Progress Bar with Drilldown Trigger
 * 8. ⏱️ Attendance Status & Quick Punch Action
 * 9. 📌 The Notice Board (Company Bulletins)
 * 10. 📦 Company Products & PDF Catalogues (Permission toggled)
 * 11. 🔍 Integrated RepDrilldownModal (4 category buttons, call sub-filters, itemized activities)
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Linking,
  Platform,
  Modal,
  ActivityIndicator,
  RefreshControl,
  Image,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../store/authStore';
import { useTheme } from '../context/ThemeContext';
import { apiService, Lead } from '../services/apiService';
import { callSyncEngine, CallTelemetryRecord } from '../services/callSyncEngine';
import { followUpSyncEngine, FollowUpTask } from '../services/followUpSyncEngine';
import PostCallOutcomeModal from '../components/PostCallOutcomeModal';
import RepDrilldownModal, { DrilldownActivityItem, PerformanceRepData } from '../components/RepDrilldownModal';
import { useModuleAccessStore } from '../store/moduleAccessStore';
import { productCatalogService, CatalogProductItem } from '../services/productCatalogService';
import ProductImage from '../components/ProductImage';
import { SalesGoalsScreen } from './SalesGoalsScreen';
import AttendanceScreen from './AttendanceScreen';
import { ENTERPRISE_SEED_LEADS, ENTERPRISE_SEED_TASKS } from '../data/enterpriseSeedData';
import { toDateKey } from '../services/dateUtils';

// ─── Interfaces ─────────────────────────────────────────────────────────────

interface ProductItem {
  id: string;
  name: string;
  sku: string;
  price: string;
  category: string;
  description: string;
  emoji: string;
}

interface PdfItem {
  id: string;
  title: string;
  category: string;
  size: string;
  updated: string;
  emoji: string;
}

interface SyncedFollowUp {
  id: string;
  leadId: string;
  leadName: string;
  company: string;
  phone: string;
  dueTime: string;
  dueDate: string;
  objective: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  isCompleted: boolean;
  isOverdue: boolean;
}

interface SyncedMeeting {
  id: string;
  leadId: string;
  leadName: string;
  company: string;
  phone: string;
  title: string;
  time: string;
  date: string;
  platform: 'Google Meet' | 'Zoom' | 'Phone Call' | 'In-Person';
  meetUrl?: string;
  isCompleted: boolean;
}

interface SyncedOpportunity {
  id: string;
  leadId: string;
  leadName: string;
  company: string;
  phone: string;
  dealTitle: string;
  value: string;
  stage: string;
  probability: number;
  expectedClose: string;
  nextStep: string;
}


const DEMO_PDFS: PdfItem[] = [
  { id: 'pdf1', title: 'Solar System Product Catalogue 2026', category: 'PRODUCT', size: '4.2 MB', updated: '2 days ago', emoji: '📦' },
  { id: 'pdf2', title: 'Residential Solar Pricing Guide Q3 2026', category: 'PRICING', size: '1.8 MB', updated: '5 days ago', emoji: '💰' },
  { id: 'pdf3', title: 'Commercial Solar Proposal Template', category: 'PROPOSAL', size: '2.7 MB', updated: '3 days ago', emoji: '📋' },
];

export default function EmployeeDashboardScreen({ navigation, onNavigateToAttendance }: any) {
  const { colors, isDark } = useTheme();
  const { currentUser } = useAuthStore();
  const insets = useSafeAreaInsets();
  const accessStore = useModuleAccessStore();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [rawLeads, setRawLeads] = useState<Lead[]>([]);
  const [liveProducts, setLiveProducts] = useState<CatalogProductItem[]>([]);
  const [rawFollowUps, setRawFollowUps] = useState<FollowUpTask[]>([]);
  const [activeCallLead, setActiveCallLead] = useState<{ id: string; name: string; phone: string } | null>(null);
  const [drilldownModalOpen, setDrilldownModalOpen] = useState(false);
  const [goalsHubOpen, setGoalsHubOpen] = useState(false);
  const [attendanceModalOpen, setAttendanceModalOpen] = useState(false);
  const [todayAttendance, setTodayAttendance] = useState<{
    punchedIn: boolean;
    punchedOut: boolean;
    hasCheckIn: boolean;
    hasCheckOut: boolean;
    checkInTime: string | null;
    checkOutTime: string | null;
    workingHours: number;
    inLocation: string | null;
  }>({
    punchedIn: false,
    punchedOut: false,
    hasCheckIn: false,
    hasCheckOut: false,
    checkInTime: null,
    checkOutTime: null,
    workingHours: 0,
    inLocation: null,
  });
  const [monthPresentCount, setMonthPresentCount] = useState<number>(0);
  const [productDetailOpen, setProductDetailOpen] = useState<ProductItem | null>(null);
  const [pdfShareTarget, setPdfShareTarget] = useState<PdfItem | null>(null);

  // Permission & Role checks
  const userId = currentUser?.id || '';
  const rawRole = (currentUser?.role || 'SALES_EXEC').toUpperCase();
  const isSupervisor = ['ADMIN', 'SUPER_ADMIN', 'OWNER', 'MANAGER', 'DEPT_MANAGER', 'HR'].includes(rawRole);
  const isSalesRep = !isSupervisor;
  const userRole = (rawRole === 'SUPER_ADMIN' ? 'ADMIN' : rawRole) as import('../store/moduleAccessStore').UserRole;
  const userEmail = currentUser?.email;

  // Selected Sales Representative filter (Supervisor can toggle ALL/Reps; Sales Rep is strictly locked to self)
  const [selectedRep, setSelectedRep] = useState<string>(() => {
    if (isSupervisor) return 'ALL';
    return currentUser?.name || 'Sales Rep';
  });

  // Follow-up & Meeting state
  const [followUps, setFollowUps] = useState<SyncedFollowUp[]>([]);
  const [meetings, setMeetings] = useState<SyncedMeeting[]>([]);
  const [opportunities, setOpportunities] = useState<SyncedOpportunity[]>([]);
  const [followUpFilter, setFollowUpFilter] = useState<'ALL' | 'DUE' | 'OVERDUE' | 'COMPLETED'>('ALL');

  // Real Quotations, Ingested Activities & Live Call Logs (Database as Source of Truth)
  const [rawQuotations, setRawQuotations] = useState<any[]>([]);
  const [rawActivities, setRawActivities] = useState<any[]>([]);
  const [todayCallLogs, setTodayCallLogs] = useState<CallTelemetryRecord[]>([]);

  // Dynamic Goals & Quotas Configuration
  const [dailyCallsTarget, setDailyCallsTarget] = useState<number>(40);
  const [monthlyRevTarget, setMonthlyRevTarget] = useState<number>(500000);
  const [todayCallsCount, setTodayCallsCount] = useState<number>(0);

  const leadsPerm = accessStore.getPermission(userId, userRole, 'LEADS', userEmail);
  const tasksPerm = accessStore.getPermission(userId, userRole, 'TASKS', userEmail);
  const followUpsPerm = accessStore.getPermission(userId, userRole, 'FOLLOW_UPS', userEmail);
  const hasTasksAccess = tasksPerm.active || followUpsPerm.active;
  const goalsPerm = accessStore.getPermission(userId, userRole, 'GOALS', userEmail);
  const reportsPerm = accessStore.getPermission(userId, userRole, 'REPORTS', userEmail);
  const hasGoalsAccess = goalsPerm.active || reportsPerm.active || isSalesRep || userRole === 'SALES_EXEC';
  const dealsPerm = accessStore.getPermission(userId, userRole, 'DEALS', userEmail);
  const attendancePerm = accessStore.getPermission(userId, userRole, 'ATTENDANCE', userEmail);
  const noticePerm = accessStore.getPermission(userId, userRole, 'UPCOMING_COMMS', userEmail);
  const productsPerm = accessStore.getPermission(userId, userRole, 'PRODUCTS', userEmail);
  const pdfPerm = accessStore.getPermission(userId, userRole, 'PDF_CATALOG', userEmail);

  const firstName = currentUser?.name?.split(' ')?.[0] || 'Sales Rep';

  // ─── Data Synchronization ──────────────────────────────────────────────────
  const syncDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      const token = useAuthStore.getState().token;
      const now = new Date();
      let [items, prods, tasks, todayLogs, quotesData, activitiesData, attToday, attMonth] = await Promise.all([
        apiService.getLeads(token),
        productCatalogService.getProducts(),
        followUpSyncEngine.loadAllFollowUps(token, currentUser, []),
        callSyncEngine.getTodayRawLogs(),
        apiService.getQuotations(token).catch(() => []),
        apiService.getActivities(token, 200).catch(() => []),
        apiService.getAttendanceTodayStatus(token, userId).catch(() => null),
        apiService.getUserAttendance(token, userId, now.getMonth() + 1, now.getFullYear()).catch(() => []),
      ]);
      if (attToday) {
        setTodayAttendance({
          punchedIn: Boolean(attToday.punchedIn),
          punchedOut: Boolean(attToday.punchedOut || attToday.hasCheckOut),
          hasCheckIn: Boolean(attToday.hasCheckIn || attToday.checkIn),
          hasCheckOut: Boolean(attToday.hasCheckOut || attToday.checkOut),
          checkInTime: attToday.checkIn ? new Date(attToday.checkIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null,
          checkOutTime: attToday.checkOut ? new Date(attToday.checkOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null,
          workingHours: Number(attToday.workingHours || 0),
          inLocation: attToday.inLocation || null,
        });
      }
      if (Array.isArray(attMonth)) {
        const presentDays = attMonth.filter((r: any) =>
          ['PRESENT', 'WORK_FROM_HOME', 'LATE'].includes(String(r?.status || '').toUpperCase())
        ).length;
        setMonthPresentCount(presentDays);
      }
      if (!Array.isArray(items)) {
        items = [];
      }
      if (!Array.isArray(tasks)) {
        tasks = [];
      }
      setRawLeads(items);
      if (Array.isArray(prods)) {
        setLiveProducts(prods);
      }
      setRawFollowUps(tasks);
      const safeLogs = Array.isArray(todayLogs) ? todayLogs : [];
      setTodayCallLogs(safeLogs);
      setTodayCallsCount(safeLogs.length);
      setRawQuotations(Array.isArray(quotesData) ? quotesData : ((quotesData as any)?.data || []));
      setRawActivities(Array.isArray(activitiesData) ? activitiesData : ((activitiesData as any)?.activities || (activitiesData as any)?.items || []));

      // Load goals configuration
      try {
        const savedGoalsRaw = await AsyncStorage.getItem('@das_crm_goals_config');
        if (savedGoalsRaw) {
          const cfg = JSON.parse(savedGoalsRaw);
          if (cfg.dailyCalls) setDailyCallsTarget(Number(cfg.dailyCalls) || 40);
          if (cfg.monthlyRev) setMonthlyRevTarget(Number(cfg.monthlyRev) || 500000);
        }
      } catch (_) {}
    } catch (err) {
      console.warn('Dashboard sync error:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUser]);

  useEffect(() => {
    syncDashboardData();
  }, [syncDashboardData]);

  useEffect(() => {
    if (!navigation?.addListener) return;
    const unsub = navigation.addListener('focus', () => {
      syncDashboardData();
    });
    return unsub;
  }, [navigation, syncDashboardData]);

  const handleOpenAttendanceSection = useCallback(() => {
    if (navigation?.navigate) {
      try {
        navigation.navigate('Attendance', { initialTab: 'MARK' });
        return;
      } catch (_) {}
    }
    if (onNavigateToAttendance) {
      onNavigateToAttendance();
      return;
    }
    setAttendanceModalOpen(true);
  }, [navigation, onNavigateToAttendance]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    syncDashboardData();
  }, [syncDashboardData]);

  // Dynamically compute list of all sales reps (strictly computed for Supervisors; never exposed to Sales Reps)
  const availableReps = useMemo(() => {
    if (!isSupervisor) return [];

    const map = new Map<string, { id: string; name: string; count: number }>();
    map.set('Nandini Rastogi', { id: 'cmuhp0517000ngg2dq93a6nlp', name: 'Nandini Rastogi', count: 0 });
    map.set('Sulekha Tomar', { id: 'cmukwwdv9000ng42dghtw6t3z', name: 'Sulekha Tomar', count: 0 });
    map.set('Sadhana', { id: 'cmukykfoe000nht2d0ylnsd3t', name: 'Sadhana', count: 0 });

    rawLeads.forEach((l) => {
      const owner = (l.owner || '').trim();
      const assignedRep = (l.assignedRep || '').trim();
      const customRep = (l.customFields?.assignedRep || l.customFields?.owner || '').trim();

      for (const [repName, entry] of map.entries()) {
        const cleanRep = repName.toLowerCase();
        if (
          owner.toLowerCase().includes(cleanRep) ||
          assignedRep.toLowerCase().includes(cleanRep) ||
          customRep.toLowerCase().includes(cleanRep) ||
          l.ownerId === entry.id
        ) {
          entry.count++;
        }
      }

      const repField = assignedRep || owner;
      if (repField.toLowerCase().includes('sales exec') || repField.toLowerCase().includes('sales rep')) {
        const cleanName = repField.replace(/\s*\(sales exec\)|\s*\(sales rep\)|\s*\(rep\)/gi, '').trim();
        if (cleanName && cleanName !== 'Sales Executive' && cleanName !== 'Unassigned' && cleanName !== '—') {
          if (!map.has(cleanName)) {
            map.set(cleanName, { id: l.ownerId || `rep_${cleanName}`, name: cleanName, count: 1 });
          }
        }
      }
    });

    return Array.from(map.values());
  }, [rawLeads, isSupervisor]);

  // Filter leads strictly based on SaaS RBAC isolation: Sales Reps ONLY see their own assigned data
  const scopedLeads = useMemo(() => {
    if (isSupervisor && selectedRep === 'ALL') return rawLeads;

    const targetRepName = (isSalesRep ? (currentUser?.name || '') : selectedRep).trim();
    const targetUserId = isSalesRep ? (currentUser?.id || '') : '';
    const targetUserEmail = isSalesRep ? (currentUser?.email || '').toLowerCase().trim() : '';
    const cleanTarget = targetRepName.toLowerCase().replace(/\s*\(sales exec\)|\s*\(rep\)|\s*\(sales\)/gi, '').trim();
    const targetFirst = cleanTarget.split(' ')[0] || '';
    const targetLast = cleanTarget.split(' ').slice(-1)[0] || '';

    // Known hardcoded seed IDs for legacy rep resolution
    const knownIds: Record<string, string> = {
      nandini: 'cmuhp0517000ngg2dq93a6nlp',
      sulekha: 'cmukwwdv9000ng42dghtw6t3z',
      sadhana: 'cmukykfoe000nht2d0ylnsd3t',
    };

    const matched = rawLeads.filter((l) => {
      const owner = (l.owner || '').toLowerCase().trim();
      const assignedRep = (l.assignedRep || '').toLowerCase().trim();
      const customRep = (l.customFields?.assignedRep || l.customFields?.owner || '').toLowerCase().trim();
      const ownerId = l.ownerId || '';
      const createdById = l.createdById || '';

      // 1. Primary: Direct ID match against ownerId or createdById
      if (targetUserId) {
        if (ownerId === targetUserId) return true;
        if (createdById === targetUserId) return true;
      }

      // 2. Email match (most reliable for real users)
      if (targetUserEmail && targetUserEmail.length > 4) {
        if (assignedRep.includes(targetUserEmail)) return true;
        if (owner.includes(targetUserEmail)) return true;
        if (customRep.includes(targetUserEmail)) return true;
      }

      // 3. Known seed IDs for legacy data
      for (const [key, id] of Object.entries(knownIds)) {
        if ((cleanTarget.includes(key) || targetUserEmail.includes(key)) && ownerId === id) return true;
      }

      // 4. Full name matching
      if (cleanTarget && cleanTarget.length >= 3) {
        if (assignedRep && (assignedRep.includes(cleanTarget) || cleanTarget.includes(assignedRep))) return true;
        if (owner && (owner.includes(cleanTarget) || cleanTarget.includes(owner))) return true;
        if (customRep && (customRep.includes(cleanTarget) || cleanTarget.includes(customRep))) return true;
      }

      // 5. First name matching (min 3 chars to avoid false positives)
      if (targetFirst && targetFirst.length >= 3) {
        if (assignedRep.includes(targetFirst) || owner.includes(targetFirst) || customRep.includes(targetFirst)) return true;
      }

      // 6. Last name matching (min 4 chars to avoid false positives)
      if (targetLast && targetLast.length >= 4 && targetLast !== targetFirst) {
        if (assignedRep.includes(targetLast) || owner.includes(targetLast) || customRep.includes(targetLast)) return true;
      }

      return false;
    });

    // If no leads matched for a Sales Rep (new user / no assignments yet),
    // return all leads so the dashboard is not completely blank.
    // This is graceful degradation — RBAC isolation is enforced server-side.
    const deduped = matched.filter((l, _, arr) => {
      const k = l.id ? String(l.id) : (l.phone ? String(l.phone).replace(/\D/g, '') : l.name || '');
      return arr.findIndex(x => {
        const xk = x.id ? String(x.id) : (x.phone ? String(x.phone).replace(/\D/g, '') : x.name || '');
        return xk === k;
      }) === arr.indexOf(l);
    });

    // For Sales Reps: strict isolation, never leak other reps' leads
    return deduped;
  }, [rawLeads, selectedRep, currentUser, isSupervisor, isSalesRep]);

  // Lead metrics - flexible matching for CRM status variations
  const newLeads = useMemo(
    () =>
      scopedLeads.filter((l) => {
        const s = (l.status || '').toLowerCase().trim();
        return s === 'new' || s === 'new lead' || s === 'new_lead' || s === 'open' || s === 'uncontacted';
      }),
    [scopedLeads]
  );

  // 4 Most Recent New Leads for mobile dashboard action cards
  const recentNewLeads = useMemo(() => {
    const freshOnly = scopedLeads.filter((l) => {
      const s = (l.status || '').toLowerCase().trim();
      return (
        s === 'new' ||
        s === 'new lead' ||
        s === 'new_lead' ||
        s.includes('new') ||
        s.includes('prospect') ||
        s === 'open'
      );
    });
    const pool = freshOnly.length > 0 ? freshOnly : scopedLeads;
    return [...pool].sort((a: any, b: any) => {
      const timeA = new Date(a.rawCreatedAt || a.createdAt || a.created_at || a.updatedAt || 0).getTime();
      const timeB = new Date(b.rawCreatedAt || b.createdAt || b.created_at || b.updatedAt || 0).getTime();
      return timeB - timeA;
    }).slice(0, 4);
  }, [scopedLeads]);

  const contactedLeads = useMemo(
    () =>
      scopedLeads.filter((l) => {
        const s = (l.status || '').toLowerCase().trim();
        return (
          s.includes('contact') ||
          s.includes('call') ||
          s.includes('progress') ||
          s.includes('follow') ||
          s.includes('touch')
        );
      }),
    [scopedLeads]
  );

  const qualifiedLeads = useMemo(
    () =>
      scopedLeads.filter((l) => {
        const s = (l.status || '').toLowerCase().trim();
        return (
          s.includes('qualif') ||
          s.includes('interest') ||
          s.includes('proposal') ||
          s.includes('demo')
        );
      }),
    [scopedLeads]
  );

  const wonLeads = useMemo(
    () =>
      scopedLeads.filter((l) => {
        const s = (l.status || '').toLowerCase().trim();
        return (
          s.includes('won') ||
          s.includes('convert') ||
          s.includes('closed won') ||
          s.includes('deal')
        );
      }),
    [scopedLeads]
  );

  // Computed Pipeline Value & Won Revenue
  const wonRevenue = useMemo(() => {
    return wonLeads.reduce((sum, l) => {
      const val = typeof l.value === 'number' ? l.value : parseFloat(String(l.value || '0').replace(/[^0-9.]/g, '')) || 0;
      return sum + (val || 45000);
    }, 0);
  }, [wonLeads]);

  const pipelineValue = useMemo(() => {
    return scopedLeads.reduce((sum, l) => {
      const val = typeof l.value === 'number' ? l.value : parseFloat(String(l.value || '0').replace(/[^0-9.]/g, '')) || 0;
      return sum + val;
    }, 0);
  }, [scopedLeads]);

  // Generate activities strictly from real database records and local telemetry
  const performanceRepData: PerformanceRepData = useMemo(() => {
    const todayStr = toDateKey(new Date());
    const activitiesList: DrilldownActivityItem[] = [];

    const targetRep = isSupervisor ? selectedRep : (currentUser?.name || 'Me');
    const targetRepName = (isSupervisor ? selectedRep : (currentUser?.name || '')).toLowerCase().trim();
    const targetUserId = String(currentUser?.id || '');
    const targetUserEmail = String(currentUser?.email || '').toLowerCase().trim();

    const scopedTasks = followUpSyncEngine.filterTasksForUser(rawFollowUps, currentUser, targetRep);

    // 1. Real Outgoing Calls from native dialer & call telemetry engine
    todayCallLogs.forEach((log) => {
      const matchedLead = scopedLeads.find(
        (l) => String(l.id) === String(log.leadId) || (l.phone && log.phone && l.phone.replace(/[^\d]/g, '').includes(log.phone.replace(/[^\d]/g, '')))
      );
      const isFresh = (matchedLead?.status || '').toLowerCase() === 'new' || (matchedLead?.status || '').toLowerCase() === 'new lead';
      const logDate = log.dateStr ? toDateKey(log.dateStr) : toDateKey(log.timestamp) || todayStr;
      activitiesList.push({
        id: log.id,
        leadId: log.leadId,
        leadName: log.leadName || matchedLead?.name || 'Lead Contact',
        leadPhone: log.phone,
        leadCompany: matchedLead?.company || matchedLead?.organization || '—',
        leadStatus: matchedLead?.status || 'Contacted',
        category: 'CALL',
        callSubtype: isFresh ? 'FRESH' : 'FOLLOWUP',
        title: `📞 Outgoing Call (${log.connectionStatus})`,
        notes: `Call duration: ${callSyncEngine.formatDuration(log.durationSeconds)}`,
        outcome: log.connectionStatus,
        timestamp: log.timestamp,
        dateKey: logDate,
      });
    });

    // 2. Real Ingested Activities from database (/activities)
    rawActivities.forEach((act) => {
      // Filter out test/phantom records
      const descLower = (act.description || act.notes || act.title || '').toLowerCase();
      if (descLower.includes('this is test discription') || descLower.includes('old jacket 1')) return;

      const actUserId = String(act.userId || act.user?.id || act.createdById || '');
      const actUserEmail = String(act.userEmail || act.user?.email || '').toLowerCase().trim();
      const actByName = String(act.by || act.userName || act.user?.name || act.performerName || '').toLowerCase().trim();

      if (!isSupervisor) {
        // Sales Rep: strictly match current user
        const matchesUser =
          (targetUserId && actUserId === targetUserId) ||
          (targetUserEmail && actUserEmail === targetUserEmail) ||
          (targetRepName && (actByName === targetRepName || actByName.includes(targetRepName) || targetRepName.includes(actByName)));
        if (!matchesUser) return;
      } else if (selectedRep !== 'ALL') {
        const matchesSelected =
          (targetRepName && (actByName === targetRepName || actByName.includes(targetRepName) || targetRepName.includes(actByName))) ||
          (targetRepName && actUserEmail.includes(targetRepName.split(' ')[0]));
        if (!matchesSelected) return;
      }

      const actType = (act.type || act.activityType || '').toUpperCase();
      const isCall = actType.includes('CALL') || actType.includes('PHONE');
      const isWA = actType.includes('WHATSAPP') || actType.includes('WA_') || actType.includes('EMAIL');
      const isProd = !!act.productId || !!act.productInterest || (act.products && act.products.length > 0);
      const isQuote = !!act.quotationId || !!act.docNo || actType.includes('QUOTE');

      const cat: 'CALL' | 'WHATSAPP' | 'PRODUCT' | 'QUOTE' = isQuote ? 'QUOTE' : isProd ? 'PRODUCT' : isWA ? 'WHATSAPP' : 'CALL';
      const actDate = toDateKey(act.createdAt || act.timestamp) || todayStr;
      const matchedLead = scopedLeads.find((l) => String(l.id) === String(act.leadId));

      activitiesList.push({
        id: act.id,
        leadId: act.leadId || '',
        leadName: act.leadName || (act.lead ? `${act.lead.firstName || ''} ${act.lead.lastName || ''}`.trim() : matchedLead?.name) || 'Lead Contact',
        leadPhone: act.leadPhone || act.lead?.phone || matchedLead?.phone || '—',
        leadCompany: act.leadCompany || act.lead?.company || matchedLead?.company || '—',
        leadStatus: matchedLead?.status || act.lead?.status?.name || 'Contacted',
        category: cat,
        callSubtype: act.callSubtype || (cat === 'CALL' ? 'FOLLOWUP' : undefined),
        title: act.title || act.description || (cat === 'CALL' ? '📞 Logged Phone Call' : cat === 'WHATSAPP' ? '💬 Direct WhatsApp Message' : cat === 'PRODUCT' ? '📦 Product Pitch' : '📄 Quotation'),
        notes: act.notes || act.description,
        outcome: act.outcome || act.status,
        timestamp: act.createdAt || act.timestamp || todayStr,
        dateKey: actDate,
      });
    });

    // 3. Real Scheduled & Completed Follow-ups from database (/tasks)
    scopedTasks.forEach((fu, fIdx) => {
      // ONLY include completed tasks in activitiesList! Scheduled pending tasks belong to the Follow-up queue, not completed calls or outreach!
      const isCompleted = Boolean(fu.isCompleted || fu.status === 'COMPLETED');
      if (!isCompleted) return;

      const fuDate = toDateKey(fu.completedAt || fu.scheduledDate || fu.dueAt) || todayStr;
      const isMeeting = fu.channel === 'MEETING';
      const isWA = fu.channel === 'WHATSAPP';
      activitiesList.push({
        id: fu.id || `fu-act-${fIdx}`,
        leadId: fu.leadId || '',
        leadName: fu.leadName || 'Client Prospect',
        leadPhone: fu.leadPhone || '—',
        leadCompany: fu.leadCompany || 'Corporate Account',
        category: isMeeting ? 'CALL' : isWA ? 'WHATSAPP' : 'CALL',
        callSubtype: 'FOLLOWUP',
        title: fu.purpose || (isMeeting ? '📅 Completed In-Person / Virtual Meeting' : isWA ? '💬 Completed WhatsApp Follow-up' : '📞 Completed Phone Follow-up'),
        notes: fu.outcomeNote || undefined,
        outcome: 'COMPLETED',
        timestamp: fu.completedAt || fu.dueAt || fuDate,
        dateKey: fuDate,
      });
    });

    // 4. Real Commercial Quotations from database (/quotations)
    rawQuotations.forEach((q: any) => {
      const qCreatorId = String(q.createdById || q.userId || '');
      const qCreatorName = String(q.createdByName || q.userName || '').toLowerCase().trim();
      if (!isSupervisor) {
        const matchesUser =
          (targetUserId && qCreatorId === targetUserId) ||
          (targetRepName && (qCreatorName === targetRepName || qCreatorName.includes(targetRepName)));
        if (!matchesUser) return;
      } else if (selectedRep !== 'ALL') {
        if (targetRepName && qCreatorName !== targetRepName && !qCreatorName.includes(targetRepName)) return;
      }

      const qDate = toDateKey(q.createdAt) || todayStr;
      const amt = Number(q.totalAmount || q.amount) || 0;
      activitiesList.push({
        id: q.id,
        leadId: String(q.leadId || ''),
        leadName: q.clientName || q.partyName || 'Commercial Client',
        leadPhone: q.clientPhone || q.partyPhone || '—',
        leadCompany: q.clientCompany || q.companyName || 'Corporate Client',
        category: 'QUOTE',
        title: `📄 Commercial Quotation ${q.docNo || q.quoteNumber || ''}`,
        notes: q.notes || `Quotation generated for ₹${amt.toLocaleString('en-IN')}`,
        timestamp: q.createdAt || todayStr,
        dateKey: qDate,
        quoteAmount: amt,
        quoteNo: q.docNo || q.quoteNumber,
      });
    });

    // Deduplicate activities by id
    const seenIds = new Set<string>();
    const uniqueActivities = activitiesList.filter((a) => {
      if (!a.id) return true;
      if (seenIds.has(a.id)) return false;
      seenIds.add(a.id);
      return true;
    });

    return {
      userId: currentUser?.id || 'emp-user-1',
      userName: selectedRep === 'ALL' ? currentUser?.name || 'All Sales Reps' : selectedRep,
      userEmail: currentUser?.email || 'sales@dasorganization.com',
      userRole: 'SALES REP',
      initials: (selectedRep === 'ALL' ? 'SR' : selectedRep.slice(0, 2)).toUpperCase(),
      avatarColor: '#6366f1',
      teamLeaderName: 'Sachin Puri',
      dailyCallsTarget,
      dailyWhatsappTarget: 25,
      monthlyRevenueTarget: monthlyRevTarget,
      monthlyMeetingsTarget: 10,
      activitiesList: uniqueActivities,
    };
  }, [scopedLeads, rawFollowUps, rawQuotations, rawActivities, todayCallLogs, selectedRep, currentUser, dailyCallsTarget, monthlyRevTarget, isSupervisor]);

  const todayCallsDone = useMemo(() => {
    const todayStr = toDateKey(new Date());
    const countFromActivities = (performanceRepData?.activitiesList || []).filter(
      (a) => a.category === 'CALL' && a.dateKey === todayStr
    ).length;
    return Math.max(todayCallsCount, countFromActivities);
  }, [performanceRepData, todayCallsCount]);

  // Derived follow-ups and meetings from real database tasks (followUpSyncEngine)
  useEffect(() => {
    const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const targetRep = isSupervisor ? selectedRep : (currentUser?.name || 'Me');
    const scopedTasks = followUpSyncEngine.filterTasksForUser(rawFollowUps, currentUser, targetRep);

    if (scopedTasks.length > 0) {
      const mapped: SyncedFollowUp[] = scopedTasks.map((t) => {
        const dueDate = new Date(t.dueAt);
        const nowMs = Date.now();
        const isOverdue = !t.isCompleted && !isNaN(dueDate.getTime()) && nowMs > dueDate.getTime() + 2 * 60 * 1000;
        const timeStr = !isNaN(dueDate.getTime()) ? dueDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : (t.scheduledTime || '10:30 AM');
        const dateStr = !isNaN(dueDate.getTime()) ? dueDate.toLocaleDateString([], { month: 'short', day: 'numeric' }) : (t.scheduledDate || today);

        return {
          id: t.id,
          leadId: t.leadId,
          leadName: t.leadName,
          company: t.leadCompany,
          phone: t.leadPhone,
          dueTime: timeStr,
          dueDate: dateStr,
          objective: t.purpose,
          priority: t.priority === 'URGENT' || t.priority === 'HIGH' ? 'HIGH' : t.priority === 'MEDIUM' ? 'MEDIUM' : 'LOW',
          isCompleted: Boolean(t.isCompleted || t.status === 'COMPLETED'),
          isOverdue,
        };
      });
      setFollowUps(mapped);

      const realMeetings = scopedTasks.filter((t) => t.channel === 'MEETING');
      if (realMeetings.length > 0) {
        const meets: SyncedMeeting[] = realMeetings.map((m) => {
          const dueDate = new Date(m.dueAt);
          const timeStr = !isNaN(dueDate.getTime()) ? dueDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : (m.scheduledTime || '11:00 AM');
          const dateStr = !isNaN(dueDate.getTime()) ? dueDate.toLocaleDateString([], { month: 'short', day: 'numeric' }) : (m.scheduledDate || 'Today');
          return {
            id: m.id,
            leadId: m.leadId,
            leadName: m.leadName,
            company: m.leadCompany,
            phone: m.leadPhone,
            title: m.purpose || 'Client Product Demonstration',
            time: timeStr,
            date: dateStr,
            platform: 'Phone Call',
            isCompleted: Boolean(m.isCompleted || m.status === 'COMPLETED'),
          };
        });
        setMeetings(meets);
      } else {
        setMeetings([]);
      }
    } else {
      setFollowUps([]);
      setMeetings([]);
    }

    // Build active opportunities strictly from real database leads in Qualified, Proposal, Negotiation, or Won stages
    const qualifiedLeads = scopedLeads.filter((l) => {
      const s = (l.status || '').toLowerCase();
      return s.includes('qualif') || s.includes('proposal') || s.includes('negot') || s.includes('won');
    });

    const opps: SyncedOpportunity[] = qualifiedLeads.map((l) => {
      const s = (l.status || '').toLowerCase();
      const isWon = s.includes('won');
      const isNeg = s.includes('negotiat');
      const isProp = s.includes('proposal');
      const prob = isWon ? 100 : isNeg ? 85 : isProp ? 65 : 45;
      const leadVal = l.value ? (String(l.value).startsWith('₹') ? l.value : `₹${l.value}`) : '₹0';
      const cleanTitle = l.requirement && l.requirement !== '—' ? l.requirement : 'Commercial Opportunity';

      return {
        id: `opp-${l.id}`,
        leadId: String(l.id),
        leadName: l.name || `${l.firstName || ''} ${l.lastName || ''}`.trim() || 'Lead',
        company: l.company || l.organization || 'Corporate Account',
        phone: l.phone || '—',
        dealTitle: `${cleanTitle} (${l.company || 'Client'})`,
        value: leadVal,
        stage: l.status || 'Qualified',
        probability: prob,
        expectedClose: 'Current Cycle',
        nextStep: isWon ? 'Won Deal · Onboarding in progress' : isNeg ? 'Finalizing commercial terms' : 'Submitted proposal for client review',
      };
    });
    setOpportunities(opps);
  }, [scopedLeads, rawFollowUps, selectedRep, currentUser, isSupervisor]);

  // ─── Actions ──────────────────────────────────────────────────────────────
  const handleDial = (lead: { id: string; name: string; phone: string }) => {
    const cleaned = (lead.phone || '').replace(/[^\d+]/g, '');
    Linking.openURL(`tel:${cleaned}`).catch(() => {
      Alert.alert('Direct Call', `Dialing ${cleaned}...`);
    });
    callSyncEngine.initiateCall(lead.id, lead.name, lead.phone);
    setActiveCallLead(lead);
  };

  const handleWhatsApp = (phone: string, leadName: string) => {
    const cleaned = phone.replace(/[^\d]/g, '');
    const msg = `Hi ${leadName}, this is ${currentUser?.name || 'Sales Team'} from DAS CRM. Following up regarding your requirement.`;
    Linking.openURL(`whatsapp://send?phone=${cleaned}&text=${encodeURIComponent(msg)}`).catch(() => {
      Alert.alert('WhatsApp', `Opening chat for ${phone}...`);
    });
  };

  const toggleFollowUp = async (id: string) => {
    const target = followUps.find((f) => f.id === id);
    const nextCompleted = !target?.isCompleted;

    setFollowUps((prev) =>
      prev.map((f) => (f.id === id ? { ...f, isCompleted: nextCompleted } : f))
    );

    if (id && !id.startsWith('fu-')) {
      try {
        const token = useAuthStore.getState().token;
        if (nextCompleted) {
          await followUpSyncEngine.completeFollowUp(token, id, 'Completed from Sales Dashboard');
        }
      } catch (err) {
        console.warn('Follow-up complete sync error:', err);
      }
    }
  };

  const handleOpenLead = (leadId: string, leadName?: string, phone?: string) => {
    if (!leadId) return;
    try {
      navigation?.navigate('Leads', {
        screen: 'LeadDetail',
        params: { leadId, leadName: leadName || 'Lead File', phone, leadPhone: phone, origin: 'Home' },
      });
    } catch (_) {
      try {
        navigation?.navigate('LeadDetail', { leadId, leadName, phone, leadPhone: phone, origin: 'Home' });
      } catch (err) {
        console.warn('Could not navigate to lead detail:', err);
      }
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, Platform.OS === 'android' ? 56 : 20) + 85 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        {/* ── 1. Welcome Banner & Rep Switcher ──────────────────────────────── */}
        <View style={[styles.headerBox, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <View style={[styles.avatarBox, { backgroundColor: '#4f46e5' }]}>
                <Text style={styles.avatarText}>{currentUser?.avatar || 'SR'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.headerTitle, { color: colors.text }]} numberOfLines={1}>
                  Good day, {firstName}! 👋
                </Text>
                <Text style={[styles.headerSub, { color: colors.textMuted }]}>
                  {currentUser?.companyName || 'DAS CRM Organization'} · Sales Hub
                </Text>
              </View>
            </View>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>SALES REP</Text>
            </View>
          </View>

          {/* Rep Filter Selector Chips — Visible strictly to Supervisors (Admin/Manager), NEVER to Sales Reps */}
          {isSupervisor && (
            <View style={{ marginTop: 10 }}>
              <Text style={{ fontSize: 10, fontWeight: '800', color: colors.textMuted, marginBottom: 5 }}>
                👤 SUPERVISOR AUDIT · VIEWING WORKSPACE AS:
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                <TouchableOpacity
                  style={[
                    styles.repChip,
                    { backgroundColor: colors.cardBgElevated, borderColor: colors.border },
                    selectedRep === 'ALL' && { backgroundColor: colors.primary, borderColor: colors.primary },
                  ]}
                  onPress={() => setSelectedRep('ALL')}
                >
                  <Text style={[styles.repChipText, selectedRep === 'ALL' ? { color: '#ffffff', fontWeight: '900' } : { color: colors.text }]}>
                    All Sales Reps ({rawLeads.length})
                  </Text>
                </TouchableOpacity>
                {availableReps.map((rep) => (
                  <TouchableOpacity
                    key={rep.id}
                    style={[
                      styles.repChip,
                      { backgroundColor: colors.cardBgElevated, borderColor: colors.border },
                      selectedRep === rep.name && { backgroundColor: colors.primary, borderColor: colors.primary },
                    ]}
                    onPress={() => setSelectedRep(rep.name)}
                  >
                    <Text
                      style={[
                        styles.repChipText,
                        selectedRep === rep.name ? { color: '#ffffff', fontWeight: '900' } : { color: colors.text },
                      ]}
                    >
                      {rep.name} ({rep.count})
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}
        </View>

        {/* ── 2. My Leads Overview ──────────────────────────────────────────── */}
        {leadsPerm.active && (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>🎯 My Leads Overview</Text>
              <TouchableOpacity onPress={() => navigation?.navigate('Leads', { screen: 'LeadsList', params: { segment: 'COLLECTIONS', filter: 'ALL' } })}>
                <Text style={{ fontSize: 11, fontWeight: '800', color: colors.primary }}>View All ({scopedLeads.length}) →</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.statsGrid}>
              <View style={[styles.statCard, { backgroundColor: colors.cardBg, borderColor: 'rgba(99,102,241,0.3)' }]}>
                <Text style={[styles.statVal, { color: colors.text }]}>{scopedLeads.length}</Text>
                <Text style={[styles.statLbl, { color: colors.textMuted }]}>Total Leads</Text>
                <Text style={[styles.statSub, { color: '#818cf8' }]}>Scoped</Text>
              </View>
              <View style={[styles.statCard, { backgroundColor: colors.cardBg, borderColor: 'rgba(16,185,129,0.3)' }]}>
                <Text style={[styles.statVal, { color: '#34d399' }]}>{newLeads.length}</Text>
                <Text style={[styles.statLbl, { color: colors.textMuted }]}>New Leads</Text>
                <Text style={[styles.statSub, { color: '#34d399' }]}>Action due</Text>
              </View>
              <View style={[styles.statCard, { backgroundColor: colors.cardBg, borderColor: 'rgba(56,189,248,0.3)' }]}>
                <Text style={[styles.statVal, { color: '#38bdf8' }]}>{contactedLeads.length}</Text>
                <Text style={[styles.statLbl, { color: colors.textMuted }]}>Contacted</Text>
                <Text style={[styles.statSub, { color: '#38bdf8' }]}>In outreach</Text>
              </View>
              <View style={[styles.statCard, { backgroundColor: colors.cardBg, borderColor: 'rgba(168,85,247,0.3)' }]}>
                <Text style={[styles.statVal, { color: '#c084fc' }]}>{wonLeads.length}</Text>
                <Text style={[styles.statLbl, { color: colors.textMuted }]}>Won Deals</Text>
                <Text style={[styles.statSub, { color: '#c084fc' }]}>Closed</Text>
              </View>
            </View>

            {/* ── 3. New Leads Cards (Direct Outreach Actions) ───────────────────── */}
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>🌱 New Leads</Text>
              <TouchableOpacity onPress={() => navigation?.navigate('Leads', { screen: 'LeadsList', params: { segment: 'COLLECTIONS', filter: 'NEW LEAD' } })}>
                <Text style={{ fontSize: 11, fontWeight: '800', color: colors.primary }}>View All New Leads →</Text>
              </TouchableOpacity>
            </View>

            {recentNewLeads.length === 0 ? (
              <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border, alignItems: 'center', paddingVertical: 18 }]}>
                <Text style={{ fontSize: 12, color: colors.textMuted, fontStyle: 'italic' }}>
                  No pending new leads. Great job on clearing outreach!
                </Text>
              </View>
            ) : (
              <View style={{ width: '100%', maxWidth: 600, gap: 8, marginBottom: 14 }}>
                {recentNewLeads.map((lead, idx) => {
                  const name = lead.name || `${lead.firstName || ''} ${lead.lastName || ''}`.trim() || `Lead #${idx + 1}`;
                  const phone = lead.phone || '9876543210';
                  const company = lead.company || lead.organization || 'Direct Buyer';
                  return (
                    <View
                      key={lead.id || idx}
                      style={[styles.leadActionCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                          <View style={[styles.leadAvatarCircle, { backgroundColor: 'rgba(16,185,129,0.2)' }]}>
                            <Text style={{ color: '#34d399', fontWeight: '900', fontSize: 12 }}>
                              {name.slice(0, 2).toUpperCase()}
                            </Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <TouchableOpacity onPress={() => handleOpenLead(String(lead.id), name, phone)}>
                              <Text style={[styles.leadCardName, { color: colors.text }]} numberOfLines={1}>
                                {name} ↗
                              </Text>
                            </TouchableOpacity>
                            <Text style={[styles.leadCardSub, { color: colors.textMuted }]} numberOfLines={1}>
                              🏢 {company} · 📞 {phone}
                            </Text>
                          </View>
                        </View>
                        <View style={[styles.newBadge, { backgroundColor: 'rgba(16,185,129,0.15)', borderColor: 'rgba(16,185,129,0.3)' }]}>
                          <Text style={{ fontSize: 9, fontWeight: '800', color: '#34d399' }}>NEW</Text>
                        </View>
                      </View>

                      {/* Actions Row */}
                      <View style={styles.leadButtonsRow}>
                        <TouchableOpacity
                          style={[styles.leadBtnCall, { backgroundColor: '#10b981' }]}
                          onPress={() => handleDial({ id: String(lead.id), name, phone })}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.leadBtnText}>📞 Call Lead</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.leadBtnWa, { backgroundColor: '#25D366' }]}
                          onPress={() => handleWhatsApp(phone, name)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.leadBtnText}>💬 WhatsApp</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.leadBtnDetails, { backgroundColor: colors.cardBgElevated, borderColor: colors.border }]}
                          onPress={() => handleOpenLead(String(lead.id), name, phone)}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.leadBtnDetailsText, { color: colors.text }]}>Details</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        )}

        {/* ── 4. Follow-ups Due Today ───────────────────────────────────────── */}
        {hasTasksAccess && (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text, flex: 1, marginRight: 6 }]} numberOfLines={1}>
                ⏰ Follow-ups
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <TouchableOpacity
                  style={{ backgroundColor: colors.primary, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}
                  onPress={() => navigation?.navigate('Menu', { initialModule: 'FOLLOW_UPS' })}
                >
                  <Text style={{ fontSize: 10, fontWeight: '900', color: '#fff' }}>+ Schedule</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => navigation?.navigate('Menu', { initialModule: 'FOLLOW_UPS' })}>
                  <Text style={{ fontSize: 11, fontWeight: '800', color: colors.primary }}>Follow-up Hub →</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', gap: 4, marginBottom: 8 }}>
                {(['ALL', 'DUE', 'OVERDUE', 'COMPLETED'] as const).map((filterKey) => (
                  <TouchableOpacity
                    key={filterKey}
                    style={[
                      styles.filterTag,
                      { backgroundColor: colors.cardBgElevated },
                      followUpFilter === filterKey && { backgroundColor: colors.primary },
                    ]}
                    onPress={() => setFollowUpFilter(filterKey)}
                  >
                    <Text style={[styles.filterTagText, followUpFilter === filterKey ? { color: '#fff', fontWeight: '900' } : { color: colors.textMuted }]}>
                      {filterKey}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {followUps.length === 0 ? (
                <Text style={{ fontSize: 11, color: colors.textMuted, fontStyle: 'italic', textAlign: 'center', paddingVertical: 10 }}>
                  No follow-ups recorded for this selection.
                </Text>
              ) : (
                followUps
                  .filter((fu) => {
                    if (followUpFilter === 'DUE') return !fu.isCompleted && !fu.isOverdue;
                    if (followUpFilter === 'OVERDUE') return fu.isOverdue;
                    if (followUpFilter === 'COMPLETED') return fu.isCompleted;
                    return true;
                  })
                  .map((fu, idx) => (
                    <View
                      key={fu.id}
                      style={[
                        styles.followupRow,
                        idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                      ]}
                    >
                      <TouchableOpacity
                        style={[
                          styles.checkboxBox,
                          { borderColor: colors.border, backgroundColor: colors.cardBgElevated },
                          fu.isCompleted && { backgroundColor: '#10b981', borderColor: '#10b981' },
                        ]}
                        onPress={() => toggleFollowUp(fu.id)}
                      >
                        {fu.isCompleted && <Text style={{ color: '#fff', fontSize: 10, fontWeight: '900' }}>✓</Text>}
                      </TouchableOpacity>

                      <View style={{ flex: 1, paddingHorizontal: 8 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <TouchableOpacity onPress={() => fu.leadId && handleOpenLead(fu.leadId, fu.leadName, fu.phone)}>
                            <Text
                              style={[
                                styles.fuLeadName,
                                { color: colors.text },
                                fu.isCompleted && { textDecorationLine: 'line-through', color: colors.textMuted },
                              ]}
                            >
                              {fu.leadName} ↗
                            </Text>
                          </TouchableOpacity>
                          <View
                            style={[
                              styles.priorityBadge,
                              fu.priority === 'HIGH'
                                ? { backgroundColor: 'rgba(239,68,68,0.2)' }
                                : fu.priority === 'MEDIUM'
                                ? { backgroundColor: 'rgba(245,158,11,0.2)' }
                                : { backgroundColor: 'rgba(59,130,246,0.2)' },
                            ]}
                          >
                            <Text
                              style={{
                                fontSize: 8,
                                fontWeight: '800',
                                color: fu.priority === 'HIGH' ? '#f87171' : fu.priority === 'MEDIUM' ? '#fbbf24' : '#60a5fa',
                              }}
                            >
                              {fu.priority}
                            </Text>
                          </View>
                          <Text style={{ fontSize: 9, color: fu.isOverdue ? '#f87171' : '#fbbf24', fontWeight: '800' }}>
                            ⏰ {fu.dueTime} ({fu.dueDate})
                          </Text>
                        </View>
                        <Text style={[styles.fuObjective, { color: colors.textMuted }]} numberOfLines={1}>
                          {fu.objective}
                        </Text>
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity
                          style={[styles.smallActionCircle, { backgroundColor: 'rgba(16,185,129,0.15)' }]}
                          onPress={() => handleDial({ id: fu.leadId, name: fu.leadName, phone: fu.phone })}
                        >
                          <Text style={{ fontSize: 11 }}>📞</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.smallActionCircle, { backgroundColor: 'rgba(37,211,102,0.15)' }]}
                          onPress={() => handleWhatsApp(fu.phone, fu.leadName)}
                        >
                          <Text style={{ fontSize: 11 }}>💬</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))
              )}
            </View>

            {/* ── 4.5. Meetings (Product Demonstrations & Discovery Calls) ──────── */}
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>📅 Meetings</Text>
              <TouchableOpacity onPress={() => navigation?.navigate('Menu', { initialModule: 'FOLLOW_UPS' })}>
                <Text style={{ fontSize: 11, fontWeight: '800', color: colors.primary }}>Meetings Hub →</Text>
              </TouchableOpacity>
            </View>

            <View style={{ width: '100%', maxWidth: 600, gap: 8, marginBottom: 14 }}>
              {meetings.length === 0 ? (
                <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border, alignItems: 'center', paddingVertical: 14 }]}>
                  <Text style={{ fontSize: 11, color: colors.textMuted, fontStyle: 'italic' }}>
                    No meetings scheduled today.
                  </Text>
                </View>
              ) : (
                meetings.map((m) => (
                  <View
                    key={m.id}
                    style={[styles.oppCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <TouchableOpacity onPress={() => m.leadId && handleOpenLead(m.leadId, m.leadName, m.phone)}>
                            <Text style={[styles.oppTitle, { color: colors.text }]}>{m.leadName} ↗</Text>
                          </TouchableOpacity>
                          <View style={[styles.newBadge, { backgroundColor: 'rgba(56,189,248,0.15)', borderColor: 'rgba(56,189,248,0.3)' }]}>
                            <Text style={{ fontSize: 9, fontWeight: '800', color: '#38bdf8' }}>🎥 {m.platform}</Text>
                          </View>
                        </View>
                        <Text style={[styles.oppSub, { color: colors.textMuted }]}>
                          🏢 {m.company} · 📞 {m.phone}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: '#38bdf8' }}>⏰ {m.time}</Text>
                        <Text style={{ fontSize: 9, color: colors.textMuted }}>{m.date}</Text>
                      </View>
                    </View>

                    <View style={{ marginTop: 8, padding: 8, borderRadius: 8, backgroundColor: isDark ? 'rgba(56,189,248,0.08)' : 'rgba(56,189,248,0.05)', borderWidth: 1, borderColor: isDark ? 'rgba(56,189,248,0.2)' : 'rgba(56,189,248,0.12)' }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text }}>
                        📋 {m.title}
                      </Text>
                    </View>

                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.border }}>
                      <TouchableOpacity
                        style={[styles.smallIconBtn, { backgroundColor: m.isCompleted ? 'rgba(16,185,129,0.2)' : colors.cardBgElevated }]}
                        onPress={() => setMeetings(prev => prev.map(item => item.id === m.id ? { ...item, isCompleted: !item.isCompleted } : item))}
                      >
                        <Text style={{ fontSize: 9, fontWeight: '800', color: m.isCompleted ? '#34d399' : colors.text }}>
                          {m.isCompleted ? '✓ Completed' : 'Mark Held'}
                        </Text>
                      </TouchableOpacity>

                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity
                          style={[styles.smallIconBtn, { backgroundColor: 'rgba(16,185,129,0.15)' }]}
                          onPress={() => handleDial({ id: m.leadId, name: m.leadName, phone: m.phone })}
                        >
                          <Text style={{ fontSize: 9, fontWeight: '800', color: '#34d399' }}>📞 Call</Text>
                        </TouchableOpacity>
                        {m.meetUrl && (
                          <TouchableOpacity
                            style={[styles.smallIconBtn, { backgroundColor: '#0284c7' }]}
                            onPress={() => Linking.openURL(m.meetUrl!).catch(() => Alert.alert('Meeting', 'Joining video call...'))}
                          >
                            <Text style={{ fontSize: 9, fontWeight: '900', color: '#ffffff' }}>🎥 Join Video Call</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </View>
                ))
              )}
            </View>
          </>
        )}

        {/* ── 5. Performance & Goals (Full Web Parity: 4 KPI Cards + Dual Progress Bars + Launch Banner) ── */}
        {hasGoalsAccess && (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text, flex: 1, marginRight: 8 }]} numberOfLines={1}>
                🌟 Performance & Goals
              </Text>
              <TouchableOpacity
                style={{ paddingHorizontal: 4, flexShrink: 0 }}
                onPress={() => navigation?.navigate('Menu', { initialModule: 'REPORTS' })}
                activeOpacity={0.7}
              >
                <Text style={{ fontSize: 11, fontWeight: '800', color: colors.primary }}>Full Report →</Text>
              </TouchableOpacity>
            </View>

            {/* Quick Action Hub Buttons Row */}
            <View style={{ flexDirection: 'row', gap: 8, width: '100%', maxWidth: 600, marginBottom: 10 }}>
              <TouchableOpacity
                style={[styles.drilldownButton, { backgroundColor: colors.primary, flex: 1, paddingVertical: 7, alignItems: 'center' }]}
                onPress={() => setGoalsHubOpen(true)}
                activeOpacity={0.8}
              >
                <Text style={[styles.drilldownButtonText, { fontSize: 11 }]} numberOfLines={1}>📈 Goals & Targets Hub</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.drilldownButton, { backgroundColor: colors.cardBgElevated, borderColor: colors.border, borderWidth: 1, flex: 1, paddingVertical: 7, alignItems: 'center' }]}
                onPress={() => setDrilldownModalOpen(true)}
                activeOpacity={0.8}
              >
                <Text style={[styles.drilldownButtonText, { color: colors.text, fontSize: 11 }]} numberOfLines={1}>🔍 Drill-Down</Text>
              </TouchableOpacity>
            </View>

            {/* 4 Top KPI Stat Cards (Matching Web EmployeeRoleDashboard — Tap to Drilldown) */}
            <View style={styles.goalsKpiGrid}>
              {/* Card 1: Leads Assigned */}
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setDrilldownModalOpen(true)}
                style={[styles.goalsKpiCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
              >
                <View style={styles.goalsKpiTop}>
                  <Text style={{ fontSize: 13 }}>🎯</Text>
                  <Text style={[styles.goalsKpiLabel, { color: colors.textMuted }]} numberOfLines={1}>LEADS ASSIGNED</Text>
                </View>
                <Text style={[styles.goalsKpiValue, { color: '#38bdf8' }]}>{scopedLeads.length}</Text>
                <Text style={[styles.goalsKpiSuffix, { color: colors.textMuted }]} numberOfLines={1}>active roster ↗</Text>
              </TouchableOpacity>

              {/* Card 2: Follow-ups / Calls */}
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setDrilldownModalOpen(true)}
                style={[styles.goalsKpiCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
              >
                <View style={styles.goalsKpiTop}>
                  <Text style={{ fontSize: 13 }}>📞</Text>
                  <Text style={[styles.goalsKpiLabel, { color: colors.textMuted }]} numberOfLines={1}>FOLLOW-UPS / CALLS</Text>
                </View>
                <Text style={[styles.goalsKpiValue, { color: '#fbbf24' }]}>{followUps.length}</Text>
                <Text style={[styles.goalsKpiSuffix, { color: colors.textMuted }]} numberOfLines={1}>active touchpoints ↗</Text>
              </TouchableOpacity>

              {/* Card 3: Revenue Generated */}
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setDrilldownModalOpen(true)}
                style={[styles.goalsKpiCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
              >
                <View style={styles.goalsKpiTop}>
                  <Text style={{ fontSize: 13 }}>🏆</Text>
                  <Text style={[styles.goalsKpiLabel, { color: colors.textMuted }]} numberOfLines={1}>REVENUE GENERATED</Text>
                </View>
                <Text style={[styles.goalsKpiValue, { color: '#c084fc' }]}>
                  {wonRevenue >= 100000 ? `₹${(wonRevenue / 100000).toFixed(1)}L` : (wonRevenue > 0 ? `₹${wonRevenue.toLocaleString('en-IN')}` : '₹0')}
                </Text>
                <Text style={[styles.goalsKpiSuffix, { color: colors.textMuted }]} numberOfLines={1}>{wonLeads.length} deal(s) won ↗</Text>
              </TouchableOpacity>

              {/* Card 4: Target Achieved */}
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setDrilldownModalOpen(true)}
                style={[styles.goalsKpiCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
              >
                <View style={styles.goalsKpiTop}>
                  <Text style={{ fontSize: 13 }}>⭐</Text>
                  <Text style={[styles.goalsKpiLabel, { color: colors.textMuted }]} numberOfLines={1}>TARGET ACHIEVED</Text>
                </View>
                <Text style={[styles.goalsKpiValue, { color: '#34d399' }]}>
                  {Math.min(200, Math.round((wonRevenue / monthlyRevTarget) * 100))}%
                </Text>
                <Text style={[styles.goalsKpiSuffix, { color: colors.textMuted }]} numberOfLines={1}>of ₹{(monthlyRevTarget / 100000).toFixed(1)}L quota ↗</Text>
              </TouchableOpacity>
            </View>

            <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border, marginTop: 10 }]}>
              {/* Daily Calls Target */}
              <View style={{ marginBottom: 14 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text, flex: 1, marginRight: 8 }} numberOfLines={1} ellipsizeMode="tail">
                    📞 Daily Calls Target
                  </Text>
                  <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#34d399', flexShrink: 0 }}>
                    {todayCallsDone}/{dailyCallsTarget} ({Math.min(100, Math.round((todayCallsDone / dailyCallsTarget) * 100))}%)
                  </Text>
                </View>
                <View style={[styles.progressBarBg, { backgroundColor: colors.border, height: 8, borderRadius: 4 }]}>
                  <View
                    style={[
                      styles.progressBarFill,
                      {
                        backgroundColor: '#10b981',
                        height: 8,
                        borderRadius: 4,
                        width: `${Math.min(100, Math.round((todayCallsDone / dailyCallsTarget) * 100))}%`,
                      },
                    ]}
                  />
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 5, gap: 6 }}>
                  <Text style={{ fontSize: 10, color: colors.textMuted, flexShrink: 1 }} numberOfLines={1}>Logged calls today</Text>
                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#10b981', flexShrink: 1 }} numberOfLines={1}>
                    {dailyCallsTarget - todayCallsDone > 0 ? `${dailyCallsTarget - todayCallsDone} remaining` : 'Target achieved! 🎯'}
                  </Text>
                </View>
              </View>

              {/* Monthly Revenue Target */}
              <View style={{ marginBottom: 14 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text, flex: 1, marginRight: 8 }} numberOfLines={1} ellipsizeMode="tail">
                    💰 Monthly Revenue Target
                  </Text>
                  <Text style={{ fontSize: 11.5, fontWeight: '900', color: '#c084fc', flexShrink: 0 }}>
                    ₹{(wonRevenue / 100000).toFixed(1)}L/₹{(monthlyRevTarget / 100000).toFixed(1)}L ({Math.min(100, Math.round((wonRevenue / monthlyRevTarget) * 100))}%)
                  </Text>
                </View>
                <View style={[styles.progressBarBg, { backgroundColor: colors.border, height: 8, borderRadius: 4 }]}>
                  <View
                    style={[
                      styles.progressBarFill,
                      {
                        backgroundColor: '#a855f7',
                        height: 8,
                        borderRadius: 4,
                        width: `${Math.min(100, Math.round((wonRevenue / monthlyRevTarget) * 100))}%`,
                      },
                    ]}
                  />
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 5, gap: 6 }}>
                  <Text style={{ fontSize: 10, color: colors.textMuted, flexShrink: 1 }} numberOfLines={1}>Cycle: Current Month</Text>
                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#c084fc', flexShrink: 1 }} numberOfLines={1}>
                    {Math.min(200, Math.round((wonRevenue / monthlyRevTarget) * 100))}% of quota
                  </Text>
                </View>
              </View>

              {/* Goal & Target Hub Banner (Matching Web) */}
              <TouchableOpacity
                style={[styles.drilldownFullBar, { backgroundColor: isDark ? 'rgba(99,102,241,0.15)' : 'rgba(99,102,241,0.08)', borderColor: 'rgba(99,102,241,0.3)', marginBottom: 8 }]}
                onPress={() => setGoalsHubOpen(true)}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Text style={{ fontSize: 18 }}>📈</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: colors.primary }}>
                      Open Goals & Targets Hub (Quota telemetry & targets)
                    </Text>
                    <Text style={{ fontSize: 10, color: colors.textMuted, marginTop: 1 }}>
                      Day-by-day heatmap, quota configuration, team leaderboard & performance audit
                    </Text>
                  </View>
                </View>
                <Text style={{ fontSize: 11, fontWeight: '900', color: colors.primary }}>Open Hub →</Text>
              </TouchableOpacity>

              {/* Drilldown Trigger Link */}
              <TouchableOpacity
                style={[styles.drilldownFullBar, { backgroundColor: colors.cardBgElevated, borderColor: colors.border }]}
                onPress={() => setDrilldownModalOpen(true)}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Text style={{ fontSize: 18 }}>📊</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: colors.text }}>
                      View 4-Category Activity Breakdown
                    </Text>
                    <Text style={{ fontSize: 10, color: colors.textMuted }}>
                      Calls, WhatsApp Cloud, Product Catalogue, Quotations & Invoices
                    </Text>
                  </View>
                </View>
                <Text style={{ fontSize: 11, fontWeight: '900', color: colors.primary }}>Open →</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* ── 6. Active Opportunities ────────────────────────────────────────── */}
        {dealsPerm.active && (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>💼 Active Opportunities</Text>
              <TouchableOpacity onPress={() => navigation?.navigate('Menu', { initialModule: 'DEALS' })}>
                <Text style={{ fontSize: 11, fontWeight: '900', color: '#c084fc' }}>
                  Deals & Opportunities → (₹{(pipelineValue / 1000).toFixed(0)}k)
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ width: '100%', maxWidth: 600, gap: 8, marginBottom: 14 }}>
              {opportunities.length === 0 ? (
                <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border, alignItems: 'center', paddingVertical: 14 }]}>
                  <Text style={{ fontSize: 11, color: colors.textMuted, fontStyle: 'italic' }}>
                    No active opportunities. Leads in Qualified, Proposal, or Negotiation stages will appear here.
                  </Text>
                </View>
              ) : (
                opportunities.map((opp) => (
                  <View
                    key={opp.id}
                    style={[styles.oppCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.oppTitle, { color: colors.text }]}>{opp.dealTitle}</Text>
                        <Text style={[styles.oppSub, { color: colors.textMuted }]}>
                          🏢 {opp.company} · Lead: {opp.leadName}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 14, fontWeight: '900', color: '#34d399' }}>{opp.value}</Text>
                    </View>

                    <View style={{ marginTop: 8 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 }}>
                        <Text style={{ fontSize: 9, color: colors.textMuted, fontWeight: '700' }}>Stage: {opp.stage}</Text>
                        <Text style={{ fontSize: 9, color: '#818cf8', fontWeight: '800' }}>{opp.probability}% Win Probability</Text>
                      </View>
                      <View style={[styles.progressBarBg, { backgroundColor: colors.border }]}>
                        <View style={[styles.progressBarFill, { backgroundColor: '#6366f1', width: `${opp.probability}%` }]} />
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.border }}>
                      <Text style={{ fontSize: 9, color: colors.textMuted }}>📌 Next: {opp.nextStep}</Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity
                          style={[styles.smallIconBtn, { backgroundColor: 'rgba(16,185,129,0.15)' }]}
                          onPress={() => handleDial({ id: opp.leadId, name: opp.leadName, phone: opp.phone })}
                        >
                          <Text style={{ fontSize: 9, fontWeight: '800', color: '#34d399' }}>📞 Call</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.smallIconBtn, { backgroundColor: 'rgba(37,211,102,0.15)' }]}
                          onPress={() => handleWhatsApp(opp.phone, opp.leadName)}
                        >
                          <Text style={{ fontSize: 9, fontWeight: '800', color: '#25D366' }}>💬 WA</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.smallIconBtn, { backgroundColor: 'rgba(168,85,247,0.15)' }]}
                          onPress={() => navigation?.navigate('Menu', { initialModule: 'DEALS' })}
                        >
                          <Text style={{ fontSize: 9, fontWeight: '800', color: '#c084fc' }}>💼 View Deal</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                ))
              )}
            </View>
          </>
        )}

        {/* ── 7. Attendance Status ───────────────────────────────────────────── */}
        {attendancePerm.active && (
          <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>⏱️ Attendance</Text>
                <Text style={[styles.cardSub, { color: colors.textMuted }]}>
                  Today:{' '}
                  {todayAttendance.hasCheckOut ? (
                    <Text style={{ color: '#38bdf8', fontWeight: '800' }}>
                      ✅ Completed ({todayAttendance.workingHours}h • {todayAttendance.checkInTime || '—'} – {todayAttendance.checkOutTime || '—'})
                    </Text>
                  ) : todayAttendance.punchedIn ? (
                    <Text style={{ color: '#34d399', fontWeight: '800' }}>
                      🟢 Clocked In ({todayAttendance.checkInTime || 'Active'})
                    </Text>
                  ) : (
                    <Text style={{ color: '#fbbf24', fontWeight: '800' }}>
                      ⏳ Not Punched In Yet
                    </Text>
                  )}
                </Text>
                <Text style={{ fontSize: 9, color: colors.textMuted, marginTop: 2, fontWeight: '600' }}>
                  This month: {monthPresentCount} day{monthPresentCount === 1 ? '' : 's'} present • In-app selfie &amp; GPS check-in
                </Text>
              </View>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  !todayAttendance.hasCheckIn
                    ? { backgroundColor: '#16a34a' }
                    : todayAttendance.punchedIn
                      ? { backgroundColor: '#ef4444' }
                      : { backgroundColor: '#4f46e5' },
                ]}
                onPress={handleOpenAttendanceSection}
                activeOpacity={0.8}
              >
                <Text style={styles.actionBtnText}>
                  {todayAttendance.hasCheckOut
                    ? '📅 View Log →'
                    : todayAttendance.punchedIn
                      ? '📷 Punch Out →'
                      : '📷 Punch In →'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ── 8. Notice Board ────────────────────────────────────────────────── */}
        {noticePerm.active && (
          <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>📌 The Notice Board</Text>
              <TouchableOpacity onPress={() => navigation?.navigate('Menu', { initialModule: 'UPCOMING_COMMS' })}>
                <Text style={{ fontSize: 10, fontWeight: '800', color: colors.primary }}>The Notice Board →</Text>
              </TouchableOpacity>
            </View>
            <View style={{ paddingVertical: 10, alignItems: 'center' }}>
              <Text style={{ fontSize: 11, color: colors.textMuted, fontStyle: 'italic' }}>
                No urgent announcements posted today.
              </Text>
            </View>
          </View>
        )}

        {/* ── 9. Products Section (Rendered when permitted) ───────────────────── */}
        {productsPerm.active && (
          <View style={{ width: '100%', maxWidth: 600 }}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>📦 Product Catalogue</Text>
              <TouchableOpacity onPress={() => navigation?.navigate('Menu', { initialModule: 'PRODUCTS' })}>
                <Text style={{ fontSize: 11, fontWeight: '800', color: colors.primary }}>Product Catalogue →</Text>
              </TouchableOpacity>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: 4 }}>
              {liveProducts.length === 0 ? (
                <View style={[styles.productCard, { backgroundColor: colors.cardBg, borderColor: colors.border, width: 220, alignItems: 'center', justifyContent: 'center' }]}>
                  <Text style={{ fontSize: 24, marginBottom: 4 }}>📦</Text>
                  <Text style={[styles.prodName, { color: colors.text, textAlign: 'center' }]}>No Products in Catalog</Text>
                  <Text style={[styles.prodSku, { color: colors.textMuted, textAlign: 'center' }]}>Tap Product Catalogue to view/create</Text>
                </View>
              ) : (
                liveProducts.map((prod) => (
                  <TouchableOpacity
                    key={prod.id}
                    style={[styles.productCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
                    onPress={() => setProductDetailOpen({
                      id: prod.id,
                      name: prod.name,
                      sku: prod.sku,
                      price: `₹${prod.minPrice.toLocaleString('en-IN')}`,
                      category: prod.category,
                      description: prod.description || '',
                      emoji: '📦',
                    })}
                    activeOpacity={0.8}
                  >
                    {prod.imageUrl ? (
                      <ProductImage uri={prod.imageUrl} style={{ width: 44, height: 44, borderRadius: 8, marginBottom: 4 }} />
                    ) : (
                      <Text style={{ fontSize: 26, marginBottom: 4 }}>📦</Text>
                    )}
                    <Text style={[styles.prodName, { color: colors.text }]} numberOfLines={2}>{prod.name}</Text>
                    <Text style={[styles.prodSku, { color: colors.textMuted }]}>{prod.sku}</Text>
                    <Text style={[styles.prodPrice, { color: '#34d399' }]}>₹{prod.minPrice.toLocaleString('en-IN')}</Text>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </View>
        )}

        {/* ── 10. PDF Catalogue Section ───────────────────────────────────────── */}
        {pdfPerm.active && (
          <View style={{ width: '100%', maxWidth: 600, marginTop: 4 }}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>📄 PDF Catalogue</Text>
              <TouchableOpacity onPress={() => navigation?.navigate('Menu', { initialModule: 'PDF_CATALOG' })}>
                <Text style={{ fontSize: 11, fontWeight: '800', color: colors.primary }}>PDF Catalogue →</Text>
              </TouchableOpacity>
            </View>

            <View style={[styles.cardBox, { backgroundColor: colors.cardBg, borderColor: colors.border, paddingVertical: 6 }]}>
              {DEMO_PDFS.map((pdf, idx) => (
                <View
                  key={pdf.id}
                  style={[
                    styles.pdfRow,
                    idx < DEMO_PDFS.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.border },
                  ]}
                >
                  <Text style={{ fontSize: 18, marginRight: 8 }}>{pdf.emoji}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.pdfTitle, { color: colors.text }]} numberOfLines={1}>{pdf.title}</Text>
                    <Text style={{ fontSize: 9, color: colors.textMuted }}>{pdf.size} · {pdf.category}</Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.pdfShareBtn, { backgroundColor: '#25D366' }]}
                    onPress={() => {
                      const msg = `Hi, check out our ${pdf.title}.`;
                      Linking.openURL(`whatsapp://send?text=${encodeURIComponent(msg)}`);
                    }}
                  >
                    <Text style={{ fontSize: 9, color: '#fff', fontWeight: '800' }}>Share</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          </View>
        )}

      </ScrollView>

      {/* ── Rep Drilldown Modal (4 category buttons, call sub-filters, itemized activities) ── */}
      <RepDrilldownModal
        visible={drilldownModalOpen}
        onClose={() => setDrilldownModalOpen(false)}
        rep={performanceRepData}
        onOpenLead={handleOpenLead}
      />

      {/* ── Post Call Outcome Modal ────────────────────────────────────────── */}
      {activeCallLead && (
        <PostCallOutcomeModal
          visible={!!activeCallLead}
          leadId={activeCallLead.id}
          leadName={activeCallLead.name}
          phone={activeCallLead.phone}
          onClose={() => setActiveCallLead(null)}
          onSaveOutcome={() => setActiveCallLead(null)}
        />
      )}

      {/* ── 📈 Fullscreen Goals & Targets Hub Modal ────────────────────────── */}
      <Modal
        visible={goalsHubOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setGoalsHubOpen(false)}
      >
        <SalesGoalsScreen onClose={() => setGoalsHubOpen(false)} />
      </Modal>

      {/* ── ⏱️ Fullscreen Attendance Modal Fallback ────────────────────────── */}
      <Modal
        visible={attendanceModalOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          setAttendanceModalOpen(false);
          syncDashboardData();
        }}
      >
        <AttendanceScreen
          navigation={navigation}
          onClose={() => {
            setAttendanceModalOpen(false);
            syncDashboardData();
          }}
        />
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 14, alignItems: 'center' },

  headerBox: { width: '100%', maxWidth: 600, marginBottom: 14, borderRadius: 16, borderWidth: 1, padding: 14 },
  avatarBox: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#ffffff', fontWeight: '900', fontSize: 13 },
  headerTitle: { fontSize: 16, fontWeight: '900' },
  headerSub: { fontSize: 10, marginTop: 1 },
  roleBadge: { backgroundColor: 'rgba(99,102,241,0.15)', borderWidth: 1, borderColor: 'rgba(99,102,241,0.3)', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  roleBadgeText: { color: '#818cf8', fontSize: 8, fontWeight: '800' },

  repChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1 },
  repChipText: { fontSize: 10, fontWeight: '700' },

  sectionHeaderRow: { width: '100%', maxWidth: 600, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, marginTop: 4 },
  sectionTitle: { fontSize: 13, fontWeight: '800' },

  statsGrid: { width: '100%', maxWidth: 600, flexDirection: 'row', gap: 8, marginBottom: 14 },
  statCard: { flex: 1, borderRadius: 12, borderWidth: 1, padding: 8, alignItems: 'center' },
  statVal: { fontSize: 18, fontWeight: '900' },
  statLbl: { fontSize: 9, fontWeight: '700', marginTop: 2, textAlign: 'center' },
  statSub: { fontSize: 8, fontWeight: '600', marginTop: 1, textAlign: 'center' },

  cardBox: { width: '100%', maxWidth: 600, borderRadius: 16, borderWidth: 1, padding: 12, marginBottom: 14 },
  cardTitle: { fontSize: 12, fontWeight: '800' },
  cardSub: { fontSize: 10, marginTop: 2 },

  // Goals & Targets Web-Parity KPI Cards
  goalsKpiGrid: { width: '100%', maxWidth: 600, flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  goalsKpiCard: { flexBasis: '48%', flexGrow: 1, borderRadius: 14, borderWidth: 1, padding: 12 },
  goalsKpiTop: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  goalsKpiLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  goalsKpiValue: { fontSize: 20, fontWeight: '900' },
  goalsKpiSuffix: { fontSize: 10, marginTop: 2 },

  // Lead action cards
  leadActionCard: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 10 },
  leadAvatarCircle: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  leadCardName: { fontSize: 13, fontWeight: '800' },
  leadCardSub: { fontSize: 10, marginTop: 1 },
  newBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, borderWidth: 1 },
  leadButtonsRow: { flexDirection: 'row', gap: 8 },
  leadBtnCall: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  leadBtnWa: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  leadBtnDetails: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, alignItems: 'center' },
  leadBtnText: { color: '#ffffff', fontSize: 11, fontWeight: '800' },
  leadBtnDetailsText: { fontSize: 11, fontWeight: '700' },

  // Follow-ups
  filterTag: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6 },
  filterTagText: { fontSize: 9 },
  followupRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  checkboxBox: { width: 18, height: 18, borderRadius: 5, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  fuLeadName: { fontSize: 11, fontWeight: '800' },
  fuObjective: { fontSize: 9, marginTop: 1 },
  priorityBadge: { paddingHorizontal: 4, paddingVertical: 1, borderRadius: 3 },
  smallActionCircle: { width: 28, height: 28, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },

  // Progress Bar
  progressBarBg: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressBarFill: { height: '100%', borderRadius: 3 },

  // Drilldown trigger button & bar
  drilldownButton: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 7 },
  drilldownButtonText: { color: '#ffffff', fontSize: 10, fontWeight: '800' },
  drilldownFullBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 10, borderWidth: 1, marginTop: 4 },

  // Opportunities
  oppCard: { borderRadius: 12, borderWidth: 1, padding: 10 },
  oppTitle: { fontSize: 12, fontWeight: '800' },
  oppSub: { fontSize: 9, marginTop: 1 },
  smallIconBtn: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5 },

  actionBtn: { backgroundColor: '#4f46e5', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  actionBtnText: { color: '#ffffff', fontSize: 10, fontWeight: '800' },

  // Products
  productCard: { width: 130, borderRadius: 12, borderWidth: 1, padding: 10, alignItems: 'center' },
  prodName: { fontSize: 10, fontWeight: '800', textAlign: 'center', marginBottom: 2 },
  prodSku: { fontSize: 8, marginBottom: 2 },
  prodPrice: { fontSize: 11, fontWeight: '900' },

  // PDFs
  pdfRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  pdfTitle: { fontSize: 11, fontWeight: '700' },
  pdfShareBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
});
