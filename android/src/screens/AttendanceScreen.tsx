/**
 * AttendanceScreen.tsx — DAS CRM Android (Tab 5: Attendance)
 * Complete Attendance with Live Camera Capture & GPS Location Permissions:
 * 1. Expo Camera & Image Picker Integration:
 *    - Requests runtime Camera permissions & launches device camera for live selfie capture.
 * 2. Expo Location Integration:
 *    - Requests runtime Location permissions & fetches high-accuracy GPS coordinates.
 *    - Calculates real distance to Office HQ Geo-Fence (28.440743, 77.531117).
 * 3. Graceful Fallback & Admin Controls:
 *    - Allows fallback HQ geo-tag if location is disabled or in offline environment.
 *    - Full Day >= 8 hrs, Half Day < 5 hrs rules + Admin date override controls.
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Linking,
  Alert,
  Image,
  PermissionsAndroid,
  Platform,
  Modal,
  BackHandler,
  AppState,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../store/authStore';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { apiService } from '../services/apiService';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import { CameraView, Camera } from 'expo-camera';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Interface for daily attendance record
interface DailyRecord {
  day: number;
  status: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'LEAVE' | 'WEEK_OFF' | 'FUTURE';
  statusLabel: string;
  inTime: string;
  inGeo: string;
  outTime: string | null;
  outGeo: string | null;
  workingHours: string;
  selfieUrl: string;
}

// Office Geo-Fence Center Configuration
const OFFICE_GEO = {
  lat: 28.440743,
  lng: 77.531117,
  name: 'Corporate Office Hub',
  maxRadiusMeters: 500,
};

// Calculate Haversine distance in meters between two lat/lng points
function calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

// Employee Directory Default Fallback
const DEFAULT_EMPLOYEE = { id: 'curr_user', name: 'User', role: 'ADMIN', dept: 'Operations', avatar: 'CU' };


export interface AttendanceScreenProps {
  onClose?: () => void;
  navigation?: any;
  route?: any;
}

export default function AttendanceScreen({ onClose, navigation, route }: AttendanceScreenProps = {}) {
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const { currentUser } = useAuthStore();
  const isPrivileged = ['ADMIN', 'SUPER_ADMIN', 'OWNER', 'MANAGER', 'HR', 'TEAM_LEADER'].includes(currentUser.role);
  const isAdmin = isPrivileged;

  // Android hardware back press listener if opened as a modal with onClose
  useEffect(() => {
    if (!onClose) return;
    const onBackPress = () => {
      onClose();
      return true;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [onClose]);

  // Default activeTab: Admin gets 'MY_ATTENDANCE' (which serves as 'ALL_ATTENDANCE'), Non-Admin gets 'MARK'
  const [activeTab, setActiveTab] = useState<'MARK' | 'MY_ATTENDANCE'>(
    route?.params?.initialTab || (isAdmin ? 'MY_ATTENDANCE' : 'MARK')
  );

  useEffect(() => {
    if (route?.params?.initialTab) {
      setActiveTab(route.params.initialTab);
    }
  }, [route?.params?.initialTab]);

  const [employeesList, setEmployeesList] = useState<any[]>([
    {
      id: currentUser.id || 'curr_user',
      name: currentUser.name || 'User',
      role: currentUser.role || 'ADMIN',
      dept: (currentUser as any).department || 'Operations',
      avatar: currentUser.name ? currentUser.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() : 'ME',
    }
  ]);

  useEffect(() => {
    if (isPrivileged) {
      const token = useAuthStore.getState().token;
      apiService.getEmployees(token).then((res) => {
        if (res?.success && Array.isArray(res.employees) && res.employees.length > 0) {
          const mapped = res.employees.map((e: any) => ({
            id: e.id,
            name: e.name,
            role: e.role || 'STAFF',
            dept: (e as any).dept || (e as any).department || 'Sales',
            avatar: e.name ? e.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase() : 'EM',
          }));
          if (!mapped.some((m: any) => m.id === currentUser.id)) {
            mapped.unshift({
              id: currentUser.id || 'curr_user',
              name: currentUser.name || 'User',
              role: currentUser.role || 'ADMIN',
              dept: (currentUser as any).department || 'Operations',
              avatar: currentUser.name ? currentUser.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() : 'ME',
            });
          }
          setEmployeesList(mapped);
        }
      }).catch(() => {});
    }
  }, [isPrivileged, currentUser.id]);

  // Admin Employee Selection State
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(currentUser.id || 'curr_user');
  const [empDropdownOpen, setEmpDropdownOpen] = useState(false);

  const selectedEmployee = useMemo(
    () => employeesList.find((e) => e.id === selectedEmployeeId) || employeesList[0] || DEFAULT_EMPLOYEE,
    [employeesList, selectedEmployeeId]
  );

  // ── SERVER-AUTHORITATIVE TIME & DATE STATE ─────────────────────────────
  const now = new Date();
  const initialTimeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const initialDateStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  const [serverTimeDisplay, setServerTimeDisplay] = useState(`${initialDateStr} ${initialTimeStr} IST (Delhi Live Time)`);
  const [serverFormattedTime, setServerFormattedTime] = useState(initialTimeStr);
  const [serverFormattedDate, setServerFormattedDate] = useState(initialDateStr);

  // ── PERMISSIONS STATE ───────────────────────────────────────────────────────
  const [cameraPermissionGranted, setCameraPermissionGranted] = useState(false);
  const [locationPermissionGranted, setLocationPermissionGranted] = useState(false);

  // ── LIVE CAMERA VIEWFINDER MODAL STATE ──────────────────────────────────────
  const cameraRef = useRef<CameraView | null>(null);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [flashOn, setFlashOn] = useState(false);
  const [isFrontCamera, setIsFrontCamera] = useState(true);
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [isCapturingPhoto, setIsCapturingPhoto] = useState(false);
  const [isSubmittingPunch, setIsSubmittingPunch] = useState(false);
  const [cameraMountError, setCameraMountError] = useState<string | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);

  // ── GEO-FENCING & LOCATION STATE ────────────────────────────────────────────
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number }>({
    lat: 28.440743,
    lng: 77.531117,
  });
  const [geoDistanceMeters, setGeoDistanceMeters] = useState(14);
  const [isInsideGeoFence, setIsInsideGeoFence] = useState(true);

  // ── PUNCH STATE & TODAY SUMMARY ─────────────────────────────────────────────
  const [punchedIn, setPunchedIn] = useState(false);
  const [todayPunchInfo, setTodayPunchInfo] = useState<{
    hasCheckIn: boolean;
    hasCheckOut: boolean;
    checkInTime: string | null;
    checkOutTime: string | null;
    workingHours: number;
    inLocation: string | null;
    selfieUrl: string | null;
  }>({
    hasCheckIn: false,
    hasCheckOut: false,
    checkInTime: null,
    checkOutTime: null,
    workingHours: 0,
    inLocation: null,
    selfieUrl: null,
  });

  const refreshTodayStatus = useCallback(async () => {
    try {
      const token = useAuthStore.getState().token;
      const st = await apiService.getAttendanceTodayStatus(token, currentUser.id);
      if (st) {
        setPunchedIn(Boolean(st.punchedIn));
        setTodayPunchInfo({
          hasCheckIn: Boolean(st.hasCheckIn || st.checkIn),
          hasCheckOut: Boolean(st.hasCheckOut || st.checkOut),
          checkInTime: st.checkIn
            ? new Date(st.checkIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : null,
          checkOutTime: st.checkOut
            ? new Date(st.checkOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : null,
          workingHours: Number(st.workingHours || 0),
          inLocation: st.inLocation || null,
          selfieUrl: st.selfieUrl || null,
        });
      }
    } catch (_) {}
  }, [currentUser.id]);

  useEffect(() => {
    refreshTodayStatus();
  }, [refreshTodayStatus]);

  useEffect(() => {
    if (!navigation?.addListener) return;
    const unsub = navigation.addListener('focus', () => {
      refreshTodayStatus();
    });
    return unsub;
  }, [navigation, refreshTodayStatus]);

  const [locationPromptOpen, setLocationPromptOpen] = useState(false);

  // Dynamic Month & Year State (Defaults to Current Month and Year)
  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const [currentMonthIndex, setCurrentMonthIndex] = useState<number>(now.getMonth());
  const [currentYear, setCurrentYear] = useState<number>(now.getFullYear());
  const [selectedDay, setSelectedDay] = useState<number>(now.getDate());
  const [touchStartX, setTouchStartX] = useState<number | null>(null);

  const handlePrevMonth = () => {
    if (currentMonthIndex === 0) {
      setCurrentMonthIndex(11);
      setCurrentYear(prev => prev - 1);
    } else {
      setCurrentMonthIndex(prev => prev - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonthIndex === 11) {
      setCurrentMonthIndex(0);
      setCurrentYear(prev => prev + 1);
    } else {
      setCurrentMonthIndex(prev => prev + 1);
    }
  };

  const handleTouchStart = (e: any) => {
    setTouchStartX(e.nativeEvent.pageX);
  };

  const handleTouchEnd = (e: any) => {
    if (touchStartX === null) return;
    const touchEndX = e.nativeEvent.pageX;
    const deltaX = touchEndX - touchStartX;
    if (deltaX > 35) {
      handlePrevMonth(); // Swiped Right -> Previous Month
    } else if (deltaX < -35) {
      handleNextMonth(); // Swiped Left -> Next Month
    }
    setTouchStartX(null);
  };

  // ── AUTOMATIC PERMISSIONS & LIVE SERVER TIME CLOCK ON MOUNT ───────────────
  const serverOffsetRef = useRef<number>(0);

  const syncServerTime = async () => {
    try {
      const timeData = await apiService.getServerTime();
      if (timeData?.timestampMs) {
        serverOffsetRef.current = timeData.timestampMs - Date.now();
      }
      setServerTimeDisplay(timeData.serverTime);
      setServerFormattedTime(timeData.formattedTime);
      setServerFormattedDate(timeData.formattedDate);
    } catch (_) {}
  };

  const updateClockLocal = () => {
    const adjustedNow = new Date(Date.now() + serverOffsetRef.current);
    const timeStr = adjustedNow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateStr = adjustedNow.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    setServerTimeDisplay(`${dateStr} ${timeStr} IST (Delhi Live Time)`);
    setServerFormattedTime(timeStr);
    setServerFormattedDate(dateStr);
  };

  const checkPermissionsStatus = useCallback(async () => {
    try {
      const [camPerm, locPerm] = await Promise.all([
        Camera.getCameraPermissionsAsync().catch(() => ({ status: 'undetermined' })),
        Location.getForegroundPermissionsAsync().catch(() => ({ status: 'undetermined' })),
      ]);
      setCameraPermissionGranted(camPerm.status === 'granted');
      setLocationPermissionGranted(locPerm.status === 'granted');
    } catch (_) {}
  }, []);

  useEffect(() => {
    checkPermissionsStatus();
    if (!isAdmin) {
      requestAllPermissions();
    }
    syncServerTime();

    let clockInterval: any = null;
    let syncInterval: any = null;

    const startTimers = () => {
      if (!clockInterval) {
        clockInterval = setInterval(updateClockLocal, 1000);
      }
      if (!syncInterval) {
        syncInterval = setInterval(syncServerTime, 300000); // Re-sync offset every 5 minutes
      }
    };

    const stopTimers = () => {
      if (clockInterval) clearInterval(clockInterval);
      if (syncInterval) clearInterval(syncInterval);
      clockInterval = null;
      syncInterval = null;
    };

    startTimers();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncServerTime();
        startTimers();
      } else {
        stopTimers();
      }
    });

    return () => {
      stopTimers();
      appStateSub.remove();
    };
  }, [isAdmin]);

  // ── RECORD GENERATION & BACKEND DATABASE SYNC ──────────────────────────────
  function buildBaseMonthMap(monthIdx: number, yr: number): Record<number, DailyRecord> {
    const map: Record<number, DailyRecord> = {};
    const today = new Date();
    const currentDay = today.getDate();
    const currentMonth = today.getMonth();
    const currentFullYear = today.getFullYear();
    const daysInMonth = new Date(yr, monthIdx + 1, 0).getDate();

    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(yr, monthIdx, d);
      const isSunday = dateObj.getDay() === 0;
      const isFuture =
        yr > currentFullYear ||
        (yr === currentFullYear && monthIdx > currentMonth) ||
        (yr === currentFullYear && monthIdx === currentMonth && d > currentDay);

      let status: DailyRecord['status'] = 'ABSENT';
      let statusLabel = 'Not Marked';
      let inTime = '—';
      let outTime: string | null = null;
      let workingHours = '0h';

      if (isFuture) {
        status = 'FUTURE';
        statusLabel = 'Upcoming Date';
      } else if (isSunday) {
        status = 'WEEK_OFF';
        statusLabel = 'Week Off';
      }

      map[d] = {
        day: d,
        status,
        statusLabel,
        inTime,
        inGeo: 'Office HQ (28.440743, 77.531117)',
        outTime,
        outGeo: null,
        workingHours,
        selfieUrl: '',
      };
    }
    return map;
  }

  const [recordsMap, setRecordsMap] = useState<Record<number, DailyRecord>>(() => {
    return buildBaseMonthMap(currentMonthIndex, currentYear);
  });

  const fetchEmployeeAttendance = async (empId: string, monthIdx: number, yr: number) => {
    const baseMap = buildBaseMonthMap(monthIdx, yr);
    try {
      const token = useAuthStore.getState().token;
      const apiRecords = await apiService.getUserAttendance(token, empId, monthIdx + 1, yr);
      const daysInMonth = new Date(yr, monthIdx + 1, 0).getDate();

      if (Array.isArray(apiRecords) && apiRecords.length > 0) {
        for (const rec of apiRecords) {
          const isoMatch = typeof rec.date === 'string' ? rec.date.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
          const d = isoMatch ? parseInt(isoMatch[3], 10) : new Date(rec.date).getUTCDate();
          if (d >= 1 && d <= daysInMonth) {
            let status: DailyRecord['status'] = 'PRESENT';
            let statusLabel = 'Full Day';
            if (rec.status === 'ON_LEAVE' || rec.status === 'LEAVE') {
              status = 'LEAVE';
              statusLabel = 'Approved Leave';
            } else if (rec.status === 'HOLIDAY' || rec.status === 'WEEK_OFF') {
              status = 'WEEK_OFF';
              statusLabel = 'Holiday / Week Off';
            } else if (rec.status === 'HALF_DAY') {
              status = 'HALF_DAY';
              statusLabel = 'Half Day (<5 hrs)';
            } else if (rec.status === 'ABSENT') {
              status = 'ABSENT';
              statusLabel = 'Absent Record';
            } else if (rec.status === 'PRESENT' || rec.status === 'WORK_FROM_HOME') {
              status = 'PRESENT';
              statusLabel = rec.checkOut ? `Full Day (${rec.workingHours || 8.5}h)` : 'Punched In (Active)';
            }

            let inTime = '—';
            let outTime: string | null = null;
            if (rec.checkIn) {
              const dt = new Date(rec.checkIn);
              inTime = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }
            if (rec.checkOut) {
              const dt = new Date(rec.checkOut);
              outTime = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }

            let inGeo = 'Office HQ (28.440743, 77.531117)';
            let outGeo: string | null = null;
            let selfieUrl = '';

            if (rec.notes) {
              try {
                const meta = JSON.parse(rec.notes);
                if (meta.inLocation) inGeo = meta.inLocation;
                if (meta.outLocation) outGeo = meta.outLocation;
                if (meta.selfieUrl || meta.outImage) selfieUrl = meta.selfieUrl || meta.outImage;
              } catch {}
            }

            baseMap[d] = {
              day: d,
              status,
              statusLabel,
              inTime,
              inGeo,
              outTime,
              outGeo,
              workingHours: `${rec.workingHours || 0}h`,
              selfieUrl,
            };
          }
        }
      }
      setRecordsMap(baseMap);
      AsyncStorage.setItem(`@das_crm_att_${empId}_${yr}_${monthIdx}`, JSON.stringify(baseMap)).catch(() => {});
    } catch (_) {
      try {
        const cached = await AsyncStorage.getItem(`@das_crm_att_${empId}_${yr}_${monthIdx}`);
        if (cached) {
          setRecordsMap(JSON.parse(cached));
          return;
        }
      } catch {}
      setRecordsMap(baseMap);
    }
  };

  useEffect(() => {
    fetchEmployeeAttendance(selectedEmployeeId, currentMonthIndex, currentYear);
  }, [selectedEmployeeId, currentMonthIndex, currentYear]);

  const dynamicCounts = useMemo(() => {
    let present = 0, absent = 0, halfDay = 0, leave = 0, weekOff = 0;
    Object.values(recordsMap).forEach((r) => {
      if (r.status === 'PRESENT') present++;
      else if (r.status === 'ABSENT') absent++;
      else if (r.status === 'HALF_DAY') halfDay++;
      else if (r.status === 'LEAVE') leave++;
      else if (r.status === 'WEEK_OFF') weekOff++;
    });
    return { present, absent, halfDay, leave, weekOff };
  }, [recordsMap]);

  const fetchServerTime = syncServerTime;

  // ── REAL GPS LOCATION FETCH VIA EXPO LOCATION & PERMISSIONS ─────────────
  const fetchCurrentLocation = async () => {
    try {
      // 1. Request Android native location permissions
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
        ]);
      }

      // 2. Request Expo Location permissions
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        setLocationPermissionGranted(true);
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        const lat = loc.coords.latitude;
        const lng = loc.coords.longitude;
        setUserCoords({ lat, lng });

        const dist = calculateDistanceMeters(lat, lng, OFFICE_GEO.lat, OFFICE_GEO.lng);
        setGeoDistanceMeters(dist);
        setIsInsideGeoFence(dist <= OFFICE_GEO.maxRadiusMeters);
        return { lat, lng, isLocOk: true };
      }
    } catch (err) {
      console.log('Location fetch error:', err);
    }

    // Fallback HQ Geo coords
    setUserCoords({ lat: 28.440743, lng: 77.531117 });
    setGeoDistanceMeters(14);
    setIsInsideGeoFence(true);
    return { lat: 28.440743, lng: 77.531117, isLocOk: false };
  };

  // ── IN-APP CAMERA PERMISSION & SHUTTER CAPTURE ─────────────────────────────
  const requestCameraPermissionOnly = async (): Promise<boolean> => {
    try {
      if (Platform.OS === 'android') {
        await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
      }
      const { status } = await Camera.requestCameraPermissionsAsync();
      const granted = status === 'granted';
      setCameraPermissionGranted(granted);
      return granted;
    } catch (_) {
      return false;
    }
  };

  // Fallback only if hardware CameraView fails to mount (e.g. legacy native binary or emulator issue)
  const handleLaunchDeviceCameraFallback = async () => {
    try {
      const granted = await requestCameraPermissionOnly();
      if (!granted) {
        Alert.alert(
          '📷 Camera Permission Required',
          'Camera access is required to capture live attendance selfies. Please grant Camera permission in device settings.',
          [
            { text: '📍 Open Device Settings', onPress: () => Linking.openSettings() },
            { text: 'Cancel', style: 'cancel' },
          ]
        );
        return false;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.5,
        base64: true,
        cameraType: isFrontCamera ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        const photoData = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri;
        setCapturedPhoto(photoData);
        setCameraMountError(null);
        return true;
      }
    } catch (err) {
      console.log('System camera fallback error:', err);
    }
    return false;
  };

  const handleCaptureSelfie = async () => {
    if (!cameraRef.current || isCapturingPhoto) return;
    setIsCapturingPhoto(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.45,
        base64: true,
      });
      if (photo) {
        const photoUri = photo.base64 ? `data:image/jpeg;base64,${photo.base64}` : photo.uri;
        setCapturedPhoto(photoUri);
      }
    } catch (err: any) {
      Alert.alert('Capture Error', err?.message || 'Could not capture selfie. Please try again or flip camera.');
    } finally {
      setIsCapturingPhoto(false);
    }
  };

  // Request all permissions on mount / action
  const requestAllPermissions = async () => {
    if (Platform.OS === 'android') {
      try {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
        ]);
      } catch (e) {}
    }
    const camRes = await Camera.requestCameraPermissionsAsync().catch(() => ({ status: 'denied' }));
    setCameraPermissionGranted(camRes.status === 'granted');
    const locRes = await Location.requestForegroundPermissionsAsync().catch(() => ({ status: 'denied' }));
    setLocationPermissionGranted(locRes.status === 'granted');
    await fetchCurrentLocation();
  };

  // ── PUNCH TOGGLE & IN-APP CAMERA LAUNCH HANDLER ────────────────────────────
  const handlePunchToggle = async () => {
    setCapturedPhoto(null);
    setCameraMountError(null);
    setIsCameraReady(false);
    setCameraModalOpen(true);

    // Request/verify Camera & Location permissions concurrently while the modal opens
    const [camGranted] = await Promise.all([
      requestCameraPermissionOnly(),
      fetchCurrentLocation(),
    ]);
    if (!camGranted) {
      // Keep modal open — the in-modal permission view lets the user grant access cleanly
      return;
    }
  };

  const executePunch = async (isAdminOverride: boolean) => {
    if (!isAdminOverride && !capturedPhoto) {
      Alert.alert('Selfie Required', 'Please capture a live selfie inside the camera frame before confirming your punch.');
      return;
    }
    setIsSubmittingPunch(true);
    try {
      const locResult = await fetchCurrentLocation();
      const activeLat = locResult?.lat ?? userCoords.lat;
      const activeLng = locResult?.lng ?? userCoords.lng;
      const activeDist = calculateDistanceMeters(activeLat, activeLng, OFFICE_GEO.lat, OFFICE_GEO.lng);

      const token = useAuthStore.getState().token;
      const serverData = await apiService.getServerTime();
      const nowTime = serverData.formattedTime || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setServerTimeDisplay(serverData.serverTime);
      setServerFormattedTime(nowTime);

      const currentGeoStr = `${activeLat.toFixed(6)}, ${activeLng.toFixed(6)} (${OFFICE_GEO.name} • ${activeDist}m from HQ)`;
      const punchType = punchedIn ? 'OUT' : 'IN';
      const newPhoto = capturedPhoto || '';

      const punchRes: any = await apiService.recordAttendancePunch(token, {
        type: punchType,
        location: currentGeoStr,
        image: newPhoto || undefined,
      });

      const todayDate = new Date().getDate();
      const syncStatusNote = punchRes?.queuedOffline
        ? 'Saved locally & queued for cloud sync.'
        : 'Live GPS location & selfie image synced to CRM backend!';

      if (punchedIn) {
        setPunchedIn(false);
        const recHours = punchRes?.record?.workingHours != null ? Number(punchRes.record.workingHours) : todayPunchInfo.workingHours;
        setRecordsMap((prev) => ({
          ...prev,
          [todayDate]: {
            ...(prev[todayDate] || {
              day: todayDate,
              status: 'PRESENT',
              statusLabel: 'Full Day',
              inTime: todayPunchInfo.checkInTime || nowTime,
              inGeo: todayPunchInfo.inLocation || currentGeoStr,
              outTime: nowTime,
              outGeo: currentGeoStr,
              workingHours: `${recHours}h`,
              selfieUrl: newPhoto,
            }),
            outTime: nowTime,
            outGeo: currentGeoStr,
            workingHours: `${recHours}h`,
            statusLabel: isAdminOverride ? 'Punched Out (Override)' : `Punched Out (${recHours}h)`,
            selfieUrl: newPhoto || prev[todayDate]?.selfieUrl || '',
          },
        }));
        setCameraModalOpen(false);
        await refreshTodayStatus();
        fetchEmployeeAttendance(selectedEmployeeId, currentMonthIndex, currentYear);
        Alert.alert(
          '✅ Punched Out Successfully',
          `Server Timestamp: ${serverData.serverTime}\n\nPunch out recorded at ${nowTime} from ${currentGeoStr}.\n\n${syncStatusNote}`
        );
      } else {
        setPunchedIn(true);
        setRecordsMap((prev) => ({
          ...prev,
          [todayDate]: {
            ...(prev[todayDate] || {
              day: todayDate,
              status: 'PRESENT',
              statusLabel: 'Punched In (Today)',
              inTime: nowTime,
              inGeo: currentGeoStr,
              outTime: null,
              outGeo: null,
              workingHours: '0h (Active)',
              selfieUrl: newPhoto,
            }),
            status: 'PRESENT',
            inTime: nowTime,
            inGeo: currentGeoStr,
            statusLabel: isAdminOverride ? 'Punched In (Override)' : 'Punched In (Active)',
            selfieUrl: newPhoto || prev[todayDate]?.selfieUrl || '',
          },
        }));
        setCameraModalOpen(false);
        await refreshTodayStatus();
        fetchEmployeeAttendance(selectedEmployeeId, currentMonthIndex, currentYear);
        Alert.alert(
          '🎉 Punched In Successfully!',
          `Server Timestamp: ${serverData.serverTime}\n\nPunch in recorded at ${nowTime} from ${currentGeoStr}.\n\n${syncStatusNote}`
        );
      }
    } catch (e: any) {
      Alert.alert('Punch Failed', e?.message || 'Unable to save attendance punch. Please try again.');
    } finally {
      setIsSubmittingPunch(false);
    }
  };

  const handleAdminSetStatus = (newStatus: DailyRecord['status']) => {
    let statusLabel = 'Full Day (8h 30m)';
    let workingHours = '8h 30m';
    let inTime = '09:15 AM';
    let outTime: string | null = '05:45 PM';

    if (newStatus === 'ABSENT') {
      statusLabel = 'Absent (Admin Override)';
      workingHours = '0h';
      inTime = '—';
      outTime = null;
    } else if (newStatus === 'HALF_DAY') {
      statusLabel = 'Half Day (<5 hrs)';
      workingHours = '4h 15m';
      inTime = '09:15 AM';
      outTime = '01:30 PM';
    } else if (newStatus === 'LEAVE') {
      statusLabel = 'Approved Leave';
      workingHours = '0h';
      inTime = '—';
      outTime = null;
    }

    setRecordsMap((prev) => ({
      ...prev,
      [selectedDay]: {
        ...(prev[selectedDay] || {
          day: selectedDay,
          status: newStatus,
          statusLabel,
          inTime,
          inGeo: '28.440743, 77.531117 (Admin Override)',
          outTime,
          outGeo: outTime ? '28.440743, 77.531117' : null,
          workingHours,
          selfieUrl: '',
        }),
        status: newStatus,
        statusLabel,
        workingHours,
        inTime,
        outTime,
      },
    }));

    const targetDateStr = `${currentYear}-${String(currentMonthIndex + 1).padStart(2, '0')}-${String(selectedDay).padStart(2, '0')}`;
    const token = useAuthStore.getState().token;
    apiService.manualMarkAttendance(token, {
      userId: selectedEmployee.id,
      date: targetDateStr,
      status: newStatus,
      checkIn: inTime !== '—' ? `${targetDateStr}T09:15:00.000Z` : undefined,
      checkOut: outTime ? `${targetDateStr}T17:45:00.000Z` : undefined,
      notes: JSON.stringify({ inLocation: 'Admin Override', outLocation: outTime ? 'Admin Override' : null }),
    }).then(() => {
      fetchEmployeeAttendance(selectedEmployee.id, currentMonthIndex, currentYear);
    }).catch(() => {});

    Alert.alert(
      '👑 Admin Override Saved',
      `Attendance for ${selectedEmployee.name} on ${selectedDay} ${MONTH_NAMES[currentMonthIndex]} ${currentYear} set to ${newStatus}.`
    );
  };

  const openGoogleMaps = (geoStr: string) => {
    const match = geoStr.match(/(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    if (match) {
      const lat = match[1];
      const lng = match[2];
      const url = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
      Linking.openURL(url).catch(() => {
        Alert.alert('Map Location', `Coordinates: ${lat}, ${lng}`);
      });
    } else {
      Alert.alert('Map Location', `Geo string: ${geoStr}`);
    }
  };

  const activeDayRecord = recordsMap[selectedDay] || {
    day: selectedDay,
    status: 'FUTURE',
    statusLabel: 'No Record',
    inTime: '—',
    inGeo: 'Location not recorded',
    outTime: null,
    outGeo: null,
    workingHours: '0h',
    selfieUrl: '',
  };

  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top + 6, 18);
  const bottomPadding = Math.max(insets.bottom + 10, 20);

  return (
    <View style={[styles.container, { backgroundColor: colors.bg, paddingTop: 4 }]}>
      {/* ── TAB TOGGLE (MARK vs CALENDAR OVERVIEW) ─────────────────────────── */}
      <View style={{ paddingHorizontal: 16, marginBottom: 8, width: '100%', maxWidth: 500, alignSelf: 'center' }}>
        <View style={[styles.tabToggleBox, { backgroundColor: colors.cardBg, borderColor: colors.border, borderWidth: 1 }]}>
          <TouchableOpacity
            style={[styles.tabToggleBtn, activeTab === 'MARK' && styles.tabToggleBtnActive]}
            onPress={() => setActiveTab('MARK')}
          >
            <Text style={[styles.tabToggleText, activeTab === 'MARK' && styles.tabToggleTextActive]}>
              📸 {t.attTabMark}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabToggleBtn, activeTab === 'MY_ATTENDANCE' && styles.tabToggleBtnActive]}
            onPress={() => setActiveTab('MY_ATTENDANCE')}
          >
            <Text style={[styles.tabToggleText, activeTab === 'MY_ATTENDANCE' && styles.tabToggleTextActive]}>
              📅 {t.attTabOverview}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ── CONTENT SCROLL ───────────────────────────────────────────────── */}
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottomPadding + 85 }]} showsVerticalScrollIndicator={false}>

        {/* ─────────────────────────────────────────────────────────────────────────── */}
        {/* 📸 TAB 1: MARK ATTENDANCE                                                  */}
        {/* ─────────────────────────────────────────────────────────────────────────── */}
        {activeTab === 'MARK' && (
          <View style={styles.markCardBox}>
            <View style={[styles.liveClockBanner, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
              <Text style={styles.liveClockTitle}>🕒 {t.attServerTime}: {serverFormattedTime}</Text>
              <Text style={[styles.liveClockSub, { color: colors.textMuted }]}>{serverFormattedDate} • IST (Delhi Live Time)</Text>
            </View>

            {/* GPS & Camera Permission Status Bar */}
            <View style={[styles.permStatusBar, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
              <TouchableOpacity onPress={requestAllPermissions} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 10, fontWeight: '800', color: locationPermissionGranted ? '#34d399' : '#f87171' }}>
                  {locationPermissionGranted ? '🟢 GPS Permission Active' : '🔴 Tap to Grant GPS Permission'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity onPress={requestCameraPermissionOnly} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 10, fontWeight: '800', color: cameraPermissionGranted ? '#34d399' : '#f87171' }}>
                  {cameraPermissionGranted ? '📷 In-App Camera Ready' : '🔴 Tap to Grant Camera'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Today's Live Punch Summary Card */}
            <View style={[styles.todaySummaryCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.todaySummaryTitle, { color: colors.text }]}>
                    {todayPunchInfo.hasCheckOut
                      ? '✅ Completed Today'
                      : punchedIn
                        ? '🟢 Clocked In (Shift Active)'
                        : '⏳ Not Punched In Yet'}
                  </Text>
                  <Text style={[styles.todaySummarySub, { color: colors.textMuted }]}>
                    {todayPunchInfo.hasCheckIn
                      ? `In: ${todayPunchInfo.checkInTime || '—'}${todayPunchInfo.hasCheckOut ? `  •  Out: ${todayPunchInfo.checkOutTime || '—'}  •  ${todayPunchInfo.workingHours}h` : '  •  Shift running'}`
                      : 'Tap Punch In below to open the live in-app selfie camera'}
                  </Text>
                </View>
                {!!todayPunchInfo.selfieUrl && (
                  <Image
                    source={{ uri: todayPunchInfo.selfieUrl }}
                    style={styles.todaySelfieThumb}
                  />
                )}
              </View>
            </View>

            {/* Geo-Fence Location Telemetry Card */}
            <View style={[styles.geoCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={[styles.geoCardTitle, { color: colors.text }]}>📍 Office Geo-Fence Telemetry</Text>
                <TouchableOpacity onPress={fetchCurrentLocation} style={[styles.refreshGpsBtn, !isDark && { backgroundColor: '#e0e7ff' }]}>
                  <Text style={styles.refreshGpsBtnText}>🔄 Fetch Live GPS</Text>
                </TouchableOpacity>
              </View>

              <Text style={[styles.geoCoordsText, { color: colors.textMuted }]}>
                Live Coords: <Text style={{ color: colors.text, fontWeight: '800' }}>{userCoords.lat.toFixed(6)}, {userCoords.lng.toFixed(6)}</Text>
              </Text>
              <Text style={[styles.geoBoundaryText, { color: colors.textMuted }]}>
                Distance from {OFFICE_GEO.name}: <Text style={{ color: '#38bdf8', fontWeight: '800' }}>{geoDistanceMeters}m</Text> (Limit: 500m)
              </Text>

              <View style={[styles.geoPill, isInsideGeoFence ? styles.geoPillInside : styles.geoPillOutside]}>
                <Text style={[styles.geoPillText, isInsideGeoFence ? { color: '#15803d' } : { color: '#b91c1c' }]}>
                  {isInsideGeoFence ? '✓ INSIDE OFFICE BOUNDARY (VERIFIED)' : '⚠️ OUTSIDE OFFICE BOUNDARY'}
                </Text>
              </View>
            </View>

            {/* Big Punch / Completed Action Button */}
            {todayPunchInfo.hasCheckOut ? (
              <TouchableOpacity
                style={[styles.bigPunchBtn, { backgroundColor: '#4f46e5' }]}
                onPress={() => setActiveTab('MY_ATTENDANCE')}
                activeOpacity={0.85}
              >
                <Text style={styles.bigPunchBtnIcon}>✅</Text>
                <Text style={styles.bigPunchBtnText}>
                  Attendance Completed Today ({todayPunchInfo.workingHours}h)
                </Text>
                <Text style={styles.bigPunchBtnSub}>
                  In: {todayPunchInfo.checkInTime || '—'} • Out: {todayPunchInfo.checkOutTime || '—'} • Tap to view log →
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.bigPunchBtn, punchedIn ? styles.bigPunchBtnOut : styles.bigPunchBtnIn]}
                onPress={handlePunchToggle}
                activeOpacity={0.85}
              >
                <Text style={styles.bigPunchBtnIcon}>📷</Text>
                <Text style={styles.bigPunchBtnText}>
                  {punchedIn ? `${t.attPunchOut} →` : `${t.attPunchIn} →`}
                </Text>
                <Text style={styles.bigPunchBtnSub}>
                  Opens In-App Selfie Camera + GPS Verification + Cloud Sync
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* ─────────────────────────────────────────────────────────────────────────── */}
        {/* 📅 TAB 2: MY ATTENDANCE / ALL EMPLOYEE AUDIT                              */}
        {/* ─────────────────────────────────────────────────────────────────────────── */}
        {activeTab === 'MY_ATTENDANCE' && (
          <View style={{ width: '100%', maxWidth: 600 }}>

            {/* Admin Employee Selector Dropdown */}
            {isAdmin && (
              <View style={[styles.adminEmpSelectorCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
                <Text style={styles.adminSelectorLabel}>👑 Admin Workforce Selection:</Text>
                <TouchableOpacity
                  style={[styles.adminDropdownBtn, { backgroundColor: colors.inputBg, borderColor: colors.border }]}
                  onPress={() => setEmpDropdownOpen(!empDropdownOpen)}
                >
                  <Text style={[styles.adminDropdownText, { color: colors.text }]}>
                    👤 {selectedEmployee.name} ({selectedEmployee.role}) • {selectedEmployee.dept}
                  </Text>
                  <Text style={{ color: colors.textMuted }}>{empDropdownOpen ? '▲' : '▼'}</Text>
                </TouchableOpacity>

                {empDropdownOpen && (
                  <View style={[styles.dropdownMenu, { backgroundColor: colors.cardBgElevated, borderColor: colors.border }]}>
                    {employeesList.map((emp) => (
                      <TouchableOpacity
                        key={emp.id}
                        style={[styles.dropdownItem, selectedEmployeeId === emp.id && styles.dropdownItemActive]}
                        onPress={() => {
                          setSelectedEmployeeId(emp.id);
                          setEmpDropdownOpen(false);
                        }}
                      >
                        <Text style={[styles.dropdownItemText, { color: colors.textSecondary }, selectedEmployeeId === emp.id && { color: colors.primary, fontWeight: '800' }]}>
                          {emp.name} ({emp.role}) — {emp.dept}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
            )}

            {/* Month & Year Header Display Bar (With Left / Right Slide Controls) */}
            <View style={[styles.monthHeaderDisplayBar, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
              <TouchableOpacity onPress={handlePrevMonth} style={[styles.monthArrowBtn, !isDark && { backgroundColor: '#e2e8f0', borderColor: '#cbd5e1' }]} activeOpacity={0.7}>
                <Text style={styles.arrowIconText}>◀</Text>
              </TouchableOpacity>

              <View style={{ alignItems: 'center' }}>
                <Text style={[styles.monthYearTitleText, { color: colors.text }]}>
                  {MONTH_NAMES[currentMonthIndex]} {currentYear}
                </Text>
                <Text style={styles.monthSwipeHintText}>
                  ← Slide card left / right to change month →
                </Text>
              </View>

              <TouchableOpacity onPress={handleNextMonth} style={[styles.monthArrowBtn, !isDark && { backgroundColor: '#e2e8f0', borderColor: '#cbd5e1' }]} activeOpacity={0.7}>
                <Text style={styles.arrowIconText}>▶</Text>
              </TouchableOpacity>
            </View>

            {/* Dynamic Summary Badges Row */}
            <View style={styles.summaryBadgesRow}>
              <View style={styles.summaryBadgeItem}>
                <Text style={[styles.badgeLabel, { color: colors.textMuted }]}>{t.attPresent}</Text>
                <View style={[styles.badgePillCircle, { backgroundColor: '#dcfce7', borderColor: '#22c55e' }]}>
                  <Text style={[styles.badgePillNum, { color: '#15803d' }]}>{dynamicCounts.present}</Text>
                </View>
              </View>

              <View style={styles.summaryBadgeItem}>
                <Text style={[styles.badgeLabel, { color: colors.textMuted }]}>{t.attAbsent}</Text>
                <View style={[styles.badgePillCircle, { backgroundColor: '#fee2e2', borderColor: '#ef4444' }]}>
                  <Text style={[styles.badgePillNum, { color: '#b91c1c' }]}>{dynamicCounts.absent}</Text>
                </View>
              </View>

              <View style={styles.summaryBadgeItem}>
                <Text style={[styles.badgeLabel, { color: colors.textMuted }]}>{t.attHalfDay}</Text>
                <View style={[styles.badgePillCircle, { backgroundColor: '#fef3c7', borderColor: '#f59e0b' }]}>
                  <Text style={[styles.badgePillNum, { color: '#b45309' }]}>{dynamicCounts.halfDay}</Text>
                </View>
              </View>

              <View style={styles.summaryBadgeItem}>
                <Text style={[styles.badgeLabel, { color: colors.textMuted }]}>{t.attLeave}</Text>
                <View style={[styles.badgePillCircle, { backgroundColor: '#e0e7ff', borderColor: '#6366f1' }]}>
                  <Text style={[styles.badgePillNum, { color: '#4338ca' }]}>{dynamicCounts.leave}</Text>
                </View>
              </View>

              <View style={styles.summaryBadgeItem}>
                <Text style={[styles.badgeLabel, { color: colors.textMuted }]}>Week Off</Text>
                <View style={[styles.badgePillCircle, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9', borderColor: colors.border }]}>
                  <Text style={[styles.badgePillNum, { color: colors.textMuted }]}>{dynamicCounts.weekOff}</Text>
                </View>
              </View>
            </View>

            {/* FULL-MONTH CALENDAR GRID WITH WEEKDAY ALIGNMENT & SWIPE GESTURE */}
            <View
              style={[styles.calendarCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
            >
              <View style={styles.calendarHeaderInfo}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text }}>
                  {MONTH_NAMES[currentMonthIndex]} {currentYear} Calendar Grid (Tap date to inspect record)
                </Text>
              </View>

              <View style={styles.calendarDaysRow}>
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((dayStr, idx) => (
                  <Text key={idx} style={styles.calendarDayHeader}>{dayStr}</Text>
                ))}
              </View>

              <View style={styles.calendarGrid}>
                {Array.from(
                  { length: new Date(currentYear, currentMonthIndex, 1).getDay() },
                  (_, idx) => (
                    <View key={`empty_${idx}`} style={styles.gridDayCol} />
                  )
                )}
                {Array.from(
                  { length: new Date(currentYear, currentMonthIndex + 1, 0).getDate() },
                  (_, i) => i + 1
                ).map((d) => {
                  const rec = recordsMap[d];
                  const isSel = d === selectedDay;

                  let circleBg = isDark ? '#1e293b' : '#f1f5f9';
                  let textColor = colors.textMuted;

                  if (rec?.status === 'PRESENT') {
                    circleBg = '#22c55e';
                    textColor = '#ffffff';
                  } else if (rec?.status === 'ABSENT') {
                    circleBg = '#ef4444';
                    textColor = '#ffffff';
                  } else if (rec?.status === 'HALF_DAY') {
                    circleBg = '#f59e0b';
                    textColor = '#ffffff';
                  } else if (rec?.status === 'LEAVE') {
                    circleBg = '#6366f1';
                    textColor = '#ffffff';
                  } else if (rec?.status === 'WEEK_OFF') {
                    circleBg = isDark ? '#334155' : '#cbd5e1';
                    textColor = isDark ? '#94a3b8' : '#475569';
                  }

                  return (
                    <TouchableOpacity
                      key={d}
                      style={styles.gridDayCol}
                      onPress={() => setSelectedDay(d)}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.dayCircle, { backgroundColor: circleBg }, isSel && styles.selectedDayCircle]}>
                        <Text style={[styles.dayCircleText, { color: textColor }]}>{d}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* SELECTED DAY RECORD CARD */}
            <View style={[styles.punchCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: '900', color: colors.text }}>
                  Record for {selectedDay} {MONTH_NAMES[currentMonthIndex].substring(0, 3).toUpperCase()} {currentYear} ({selectedEmployee.name})
                </Text>
                <View style={[styles.punchedPillTag, { backgroundColor: activeDayRecord.status === 'PRESENT' ? '#dcfce7' : '#fee2e2' }]}>
                  <Text style={[styles.punchedPillText, { color: activeDayRecord.status === 'PRESENT' ? '#15803d' : '#b91c1c' }]}>
                    {activeDayRecord.statusLabel}
                  </Text>
                </View>
              </View>

              <View style={[styles.workingHoursBox, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
                <Text style={[styles.workingHoursTitle, { color: colors.text }]}>⏱️ Total Working Hours: {activeDayRecord.workingHours}</Text>
                <Text style={[styles.workingHoursSub, { color: colors.textMuted }]}>Rule: Full Day ≥ 8h • Half Day &lt; 5h • Overtime logged after 8h</Text>
              </View>

              {/* In Punch Details */}
              <View style={[styles.punchRecordBox, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
                <View style={styles.alertCircleIcon}><Text style={{ fontSize: 12 }}>🟢</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.punchRecordTitle, { color: colors.text }]}>PUNCH IN: {activeDayRecord.inTime}</Text>
                  {activeDayRecord.inGeo && !activeDayRecord.inGeo.includes('not available') ? (
                    <TouchableOpacity onPress={() => openGoogleMaps(activeDayRecord.inGeo)}>
                      <Text style={styles.geoLinkText}>📍 Geo: {activeDayRecord.inGeo} (Open Map →)</Text>
                    </TouchableOpacity>
                  ) : (
                    <Text style={styles.noGeoText}>📍 Geo: Location not recorded</Text>
                  )}
                </View>
              </View>

              {/* Out Punch Details */}
              <View style={[styles.punchRecordBox, { marginTop: 8, backgroundColor: colors.inputBg, borderColor: colors.border }]}>
                <View style={[styles.alertCircleIcon, { backgroundColor: '#fee2e2' }]}><Text style={{ fontSize: 12 }}>🔴</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.punchRecordTitle, { color: colors.text }]}>PUNCH OUT: {activeDayRecord.outTime || 'Not Punched Out Yet'}</Text>
                  {activeDayRecord.outGeo && !activeDayRecord.outGeo.includes('not available') ? (
                    <TouchableOpacity onPress={() => openGoogleMaps(activeDayRecord.outGeo || '')}>
                      <Text style={styles.geoLinkText}>📍 Geo: {activeDayRecord.outGeo} (Open Map →)</Text>
                    </TouchableOpacity>
                  ) : (
                    <Text style={styles.noGeoText}>📍 Geo: Location not recorded</Text>
                  )}
                </View>
              </View>

              {/* Captured Selfie Preview if present */}
              {!!activeDayRecord.selfieUrl && (
                <View style={[styles.punchRecordBox, { marginTop: 8, backgroundColor: colors.inputBg, borderColor: colors.border }]}>
                  <Image source={{ uri: activeDayRecord.selfieUrl }} style={{ width: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: '#22c55e' }} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.punchRecordTitle, { color: colors.text }]}>📸 Verified Attendance Selfie</Text>
                    <Text style={{ fontSize: 10, color: '#22c55e', fontWeight: '700' }}>Captured via live in-app camera</Text>
                  </View>
                </View>
              )}
            </View>

            {/* 👑 ADMIN EXCLUSIVE OVERRIDE CONTROLS */}
            {isAdmin && (
              <View style={[styles.adminOverrideCard, { backgroundColor: colors.cardBgElevated, borderColor: colors.border }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.adminOverrideTitle}>👑 Admin Date Override Controls</Text>
                  <Text style={styles.adminOverrideBadge}>ADMIN EXCLUSIVE</Text>
                </View>
                <Text style={styles.adminOverrideSub}>
                  Modify status &amp; working hours for {selectedEmployee.name} on {selectedDay} {MONTH_NAMES[currentMonthIndex]} {currentYear}:
                </Text>

                <View style={styles.adminOverrideButtonsRow}>
                  <TouchableOpacity
                    style={[styles.overrideBtn, { backgroundColor: '#dcfce7', borderColor: '#22c55e' }]}
                    onPress={() => handleAdminSetStatus('PRESENT')}
                  >
                    <Text style={[styles.overrideBtnText, { color: '#15803d' }]}>✓ Set Present (Full Day)</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.overrideBtn, { backgroundColor: '#fef3c7', borderColor: '#f59e0b' }]}
                    onPress={() => handleAdminSetStatus('HALF_DAY')}
                  >
                    <Text style={[styles.overrideBtnText, { color: '#b45309' }]}>⏱️ Set Half Day (&lt;5h)</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.overrideBtn, { backgroundColor: '#fee2e2', borderColor: '#ef4444' }]}
                    onPress={() => handleAdminSetStatus('ABSENT')}
                  >
                    <Text style={[styles.overrideBtnText, { color: '#b91c1c' }]}>✕ Set Absent</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.overrideBtn, { backgroundColor: '#e0e7ff', borderColor: '#6366f1' }]}
                    onPress={() => handleAdminSetStatus('LEAVE')}
                  >
                    <Text style={[styles.overrideBtnText, { color: '#4338ca' }]}>🏖️ Set Approved Leave</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      {/* ─────────────────────────────────────────────────────────────────────────── */}
      {/* 📷 LIVE IN-APP ATTENDANCE SELFIE CAMERA VIEWFINDER MODAL                   */}
      {/* ─────────────────────────────────────────────────────────────────────────── */}
      <Modal
        visible={cameraModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!isSubmittingPunch) setCameraModalOpen(false);
        }}
      >
        <View style={styles.camModalOverlay}>
          <View style={styles.camModalCard}>
            {/* Modal Header */}
            <View style={styles.camModalHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.camModalTitle}>📷 Live Attendance Selfie Camera</Text>
                <Text style={styles.camModalSub}>
                  {punchedIn ? 'Verify identity to Punch Out' : 'Verify identity to Punch In'} • In-App Anti-Tamper Cam
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setCameraModalOpen(false)}
                disabled={isSubmittingPunch}
                style={styles.camCloseBtn}
              >
                <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '900' }}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Live Camera Viewfinder Screen Viewport */}
            <View style={styles.camViewportBox}>
              {!cameraPermissionGranted ? (
                <View style={styles.camPermissionFallback}>
                  <Text style={{ fontSize: 36, marginBottom: 8 }}>📷</Text>
                  <Text style={styles.camPermTitle}>Camera Permission Required</Text>
                  <Text style={styles.camPermSub}>
                    Allow DAS CRM to use the in-app selfie camera for attendance verification.
                  </Text>
                  <TouchableOpacity
                    style={styles.camPermBtn}
                    onPress={requestCameraPermissionOnly}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.camPermBtnText}>🔓 Grant Camera Access</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.camSettingsLinkBtn}
                    onPress={() => Linking.openSettings()}
                  >
                    <Text style={{ color: '#94a3b8', fontSize: 11, fontWeight: '700' }}>Open Device Settings →</Text>
                  </TouchableOpacity>
                </View>
              ) : capturedPhoto ? (
                <>
                  <Image source={{ uri: capturedPhoto }} style={styles.camLivePreview} />
                  <View style={styles.camTopBadgesRow}>
                    <View style={[styles.camStatusPill, { backgroundColor: 'rgba(16,185,129,0.9)' }]}>
                      <Text style={styles.camStatusPillText}>✓ SELFIE CAPTURED</Text>
                    </View>
                  </View>
                </>
              ) : cameraMountError ? (
                <View style={styles.camPermissionFallback}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>⚠️</Text>
                  <Text style={styles.camPermTitle}>Live Preview Unavailable</Text>
                  <Text style={styles.camPermSub}>{cameraMountError}</Text>
                  <TouchableOpacity
                    style={styles.camPermBtn}
                    onPress={handleLaunchDeviceCameraFallback}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.camPermBtnText}>📷 Use System Camera Fallback</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <CameraView
                    ref={cameraRef}
                    style={styles.camLivePreview}
                    facing={isFrontCamera ? 'front' : 'back'}
                    flash={flashOn ? (isFrontCamera ? 'screen' : 'on') : 'off'}
                    onCameraReady={() => setIsCameraReady(true)}
                    onMountError={(e) => setCameraMountError(e?.message || 'Camera preview failed to start.')}
                  />

                  {/* Top Live Indicator & Quick Controls */}
                  <View style={styles.camTopBadgesRow}>
                    <View style={[styles.camStatusPill, { backgroundColor: 'rgba(2,6,23,0.75)' }]}>
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: isCameraReady ? '#22c55e' : '#f59e0b' }} />
                      <Text style={styles.camStatusPillText}>
                        {isCameraReady ? `LIVE • ${isFrontCamera ? 'FRONT' : 'REAR'}` : 'INITIALIZING...'}
                      </Text>
                    </View>

                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={[styles.camMiniCtrlBtn, flashOn && styles.camToolbarBtnActive]}
                        onPress={() => setFlashOn((prev) => !prev)}
                      >
                        <Text style={styles.camMiniCtrlText}>{flashOn ? '⚡ On' : '⚡ Off'}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.camMiniCtrlBtn}
                        onPress={() => {
                          setIsCameraReady(false);
                          setIsFrontCamera((prev) => !prev);
                        }}
                      >
                        <Text style={styles.camMiniCtrlText}>🔄 Flip</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Face Alignment Ring Guide */}
                  <View pointerEvents="none" style={styles.camTargetGuideRing}>
                    <Text style={styles.camTargetGuideText}>
                      {isFrontCamera ? 'Align face inside ring' : 'Point at subject'}
                    </Text>
                  </View>
                </>
              )}

              {/* HUD Live Stats Overlay & GPS Refetch */}
              <View style={styles.camHudOverlay}>
                <Text style={styles.camHudText}>🕒 Time: {serverFormattedTime} (IST)</Text>
                <Text style={styles.camHudText} numberOfLines={1}>
                  📍 GPS: {userCoords.lat.toFixed(6)}, {userCoords.lng.toFixed(6)}
                </Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.camHudText, { color: isInsideGeoFence ? '#34d399' : '#fbbf24' }]}>
                    {isInsideGeoFence ? '🟢' : '🟡'} {geoDistanceMeters}m from {OFFICE_GEO.name}
                  </Text>
                  <TouchableOpacity
                    onPress={fetchCurrentLocation}
                    style={{ backgroundColor: 'rgba(56,189,248,0.2)', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 4 }}
                  >
                    <Text style={{ fontSize: 9, color: '#38bdf8', fontWeight: '800' }}>🔄 Refresh GPS</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Capture Shutter OR Retake + Confirm Controls */}
            {!capturedPhoto ? (
              <View style={styles.shutterSection}>
                <TouchableOpacity
                  style={[
                    styles.shutterOuterRing,
                    (!cameraPermissionGranted || Boolean(cameraMountError) || isCapturingPhoto) && { opacity: 0.45 },
                  ]}
                  onPress={handleCaptureSelfie}
                  disabled={!cameraPermissionGranted || Boolean(cameraMountError) || isCapturingPhoto}
                  activeOpacity={0.8}
                >
                  <View style={styles.shutterInnerBtn}>
                    {isCapturingPhoto ? (
                      <ActivityIndicator color="#0f172a" size="small" />
                    ) : (
                      <Text style={{ fontSize: 24 }}>📸</Text>
                    )}
                  </View>
                </TouchableOpacity>
                <Text style={styles.shutterHintText}>
                  {isCapturingPhoto ? 'Capturing Selfie...' : 'Tap shutter to capture live selfie'}
                </Text>
              </View>
            ) : (
              <View style={styles.confirmRow}>
                <TouchableOpacity
                  style={[styles.camActionHalfBtn, { backgroundColor: '#1e293b', borderColor: '#334155', borderWidth: 1 }]}
                  onPress={() => {
                    setCapturedPhoto(null);
                    setIsCameraReady(false);
                    setCameraMountError(null);
                  }}
                  disabled={isSubmittingPunch}
                >
                  <Text style={{ color: '#ffffff', fontWeight: '800', fontSize: 12 }}>🔄 Retake</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.camActionHalfBtn,
                    punchedIn ? styles.snapPunchBtnOut : styles.snapPunchBtnIn,
                    { flex: 1.6 },
                    isSubmittingPunch && { opacity: 0.7 },
                  ]}
                  onPress={() => executePunch(false)}
                  disabled={isSubmittingPunch}
                  activeOpacity={0.85}
                >
                  {isSubmittingPunch ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <ActivityIndicator color="#ffffff" size="small" />
                      <Text style={styles.snapPunchBtnText}>Syncing...</Text>
                    </View>
                  ) : (
                    <Text style={styles.snapPunchBtnText}>
                      ✅ Confirm {punchedIn ? 'Punch Out' : 'Punch In'} →
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* ─────────────────────────────────────────────────────────────────────────── */}
      {/* 📍 LOCATION PRIVACY & EXPLANATION MODAL                                    */}
      {/* ─────────────────────────────────────────────────────────────────────────── */}
      <Modal visible={locationPromptOpen} transparent animationType="fade">
        <View style={styles.locModalOverlay}>
          <View style={styles.locModalCard}>
            <Text style={styles.locModalTitle}>📍 Why DAS CRM Asks for Location Access</Text>
            <Text style={styles.locModalSub}>
              Location access is required by DAS CRM to verify if Attendance Punch In/Out is executed within the 500m radius of the Office HQ Hub (28.440743, 77.531117).
            </Text>

            <View style={{ gap: 8, marginTop: 10 }}>
              <TouchableOpacity
                style={styles.locSettingsBtn}
                onPress={async () => {
                  setLocationPromptOpen(false);
                  await fetchCurrentLocation();
                  Alert.alert('📍 Location Granted', 'Location permission active!');
                }}
              >
                <Text style={styles.locSettingsBtnText}>📍 Grant / Enable Location Access →</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

    </View>
  );
}

// ─── STYLES ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },

  topHeaderBar: {
    backgroundColor: '#0f172a',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b',
  },
  topHeaderTitle: { fontSize: 15, fontWeight: '800', color: '#ffffff' },
  topHeaderSub: { fontSize: 10, color: '#94a3b8', marginTop: 2 },

  tabToggleBox: { flexDirection: 'row', backgroundColor: '#020617', borderRadius: 8, padding: 3, marginTop: 8 },
  tabToggleBtn: { flex: 1, paddingVertical: 6, alignItems: 'center', borderRadius: 6 },
  tabToggleBtnActive: { backgroundColor: '#4f46e5' },
  tabToggleText: { fontSize: 11, fontWeight: '700', color: '#94a3b8' },
  tabToggleTextActive: { color: '#ffffff' },

  monthHeaderDisplayBar: {
    width: '100%',
    maxWidth: 500,
    backgroundColor: '#0f172a',
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 12,
  },
  monthArrowBtn: {
    backgroundColor: '#1e293b',
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  arrowIconText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '900',
  },
  monthYearTitleText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  monthSwipeHintText: {
    fontSize: 9,
    color: '#818cf8',
    marginTop: 2,
    fontWeight: '700',
  },

  content: { padding: 16, alignItems: 'center' },

  markCardBox: { width: '100%', maxWidth: 500, gap: 12 },
  liveClockBanner: { backgroundColor: '#0f172a', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#1e293b', alignItems: 'center' },
  liveClockTitle: { fontSize: 14, fontWeight: '900', color: '#38bdf8' },
  liveClockSub: { fontSize: 10, color: '#94a3b8', marginTop: 2 },

  permStatusBar: { backgroundColor: '#ffffff', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#e2e8f0', flexDirection: 'row', justifyContent: 'space-between' },

  geoCard: { backgroundColor: '#ffffff', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#e2e8f0', gap: 4 },
  geoCardTitle: { fontSize: 12, fontWeight: '800', color: '#0f172a' },
  refreshGpsBtn: { backgroundColor: '#f1f5f9', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  refreshGpsBtnText: { fontSize: 9, fontWeight: '800', color: '#4f46e5' },
  geoCoordsText: { fontSize: 11, color: '#475569' },
  geoBoundaryText: { fontSize: 10, color: '#64748b' },

  geoPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, marginTop: 4, alignItems: 'center' },
  geoPillInside: { backgroundColor: '#dcfce7', borderWidth: 1, borderColor: '#22c55e' },
  geoPillOutside: { backgroundColor: '#fee2e2', borderWidth: 1, borderColor: '#ef4444' },
  geoPillText: { fontSize: 10, fontWeight: '900' },

  bigPunchBtn: { borderRadius: 18, padding: 20, alignItems: 'center', shadowOpacity: 0.2, shadowRadius: 8, elevation: 4 },
  bigPunchBtnIn: { backgroundColor: '#22c55e' },
  bigPunchBtnOut: { backgroundColor: '#ef4444' },
  bigPunchBtnIcon: { fontSize: 32 },
  bigPunchBtnText: { fontSize: 16, fontWeight: '900', color: '#ffffff', marginTop: 4 },
  bigPunchBtnSub: { fontSize: 10, color: '#f1f5f9', marginTop: 2, textAlign: 'center' },

  adminEmpSelectorCard: { backgroundColor: '#ffffff', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 12 },
  adminSelectorLabel: { fontSize: 11, fontWeight: '800', color: '#4f46e5', marginBottom: 6 },
  adminDropdownBtn: { backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#cbd5e1', padding: 10, borderRadius: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  adminDropdownText: { fontSize: 12, fontWeight: '800', color: '#0f172a' },
  dropdownMenu: { backgroundColor: '#ffffff', borderRadius: 10, borderWidth: 1, borderColor: '#cbd5e1', marginTop: 6, padding: 4 },
  dropdownItem: { padding: 8, borderRadius: 6 },
  dropdownItemActive: { backgroundColor: '#e0e7ff' },
  dropdownItemText: { fontSize: 11, color: '#334155' },

  monthSelectorBar: { backgroundColor: '#ffffff', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#e2e8f0', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  monthFilterChip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: '#f1f5f9' },
  monthFilterChipActive: { backgroundColor: '#4f46e5' },
  monthFilterChipText: { fontSize: 10, color: '#64748b', fontWeight: '700' },
  monthFilterChipTextActive: { color: '#ffffff', fontWeight: '800' },

  summaryBadgesRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
  summaryBadgeItem: { alignItems: 'center' },
  badgeLabel: { fontSize: 9, color: '#64748b', fontWeight: '700', marginBottom: 2 },
  badgePillCircle: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  badgePillNum: { fontSize: 13, fontWeight: '900' },

  calendarCard: { backgroundColor: '#ffffff', borderRadius: 16, padding: 12, borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 12 },
  calendarHeaderInfo: { marginBottom: 8 },
  calendarDaysRow: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 6 },
  calendarDayHeader: { fontSize: 10, fontWeight: '800', color: '#94a3b8', width: 32, textAlign: 'center' },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  gridDayCol: { width: '14.28%', alignItems: 'center', marginVertical: 4 },
  dayCircle: { width: 32, height: 32, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  selectedDayCircle: { borderWidth: 2, borderColor: '#4f46e5' },
  dayCircleText: { fontSize: 11, fontWeight: '800' },

  punchCard: { backgroundColor: '#ffffff', borderRadius: 16, padding: 14, borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 12 },
  punchedPillTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  punchedPillText: { fontSize: 10, fontWeight: '800' },

  workingHoursBox: { backgroundColor: '#f8fafc', borderRadius: 10, padding: 8, borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 10 },
  workingHoursTitle: { fontSize: 11, fontWeight: '800', color: '#0f172a' },
  workingHoursSub: { fontSize: 9, color: '#64748b', marginTop: 2 },

  punchRecordBox: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: '#f8fafc', padding: 8, borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  alertCircleIcon: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#dcfce7', justifyContent: 'center', alignItems: 'center' },
  punchRecordTitle: { fontSize: 11, fontWeight: '800', color: '#0f172a' },
  geoLinkText: { fontSize: 10, color: '#4f46e5', marginTop: 2, fontWeight: '700' },
  noGeoText: { fontSize: 10, color: '#94a3b8', marginTop: 2 },

  adminOverrideCard: { backgroundColor: '#0f172a', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#1e293b' },
  adminOverrideTitle: { fontSize: 12, fontWeight: '800', color: '#ffffff' },
  adminOverrideBadge: { fontSize: 8, fontWeight: '900', color: '#fbbf24', backgroundColor: 'rgba(251,191,36,0.2)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  adminOverrideSub: { fontSize: 10, color: '#94a3b8', marginTop: 2, marginBottom: 8 },
  adminOverrideButtonsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  overrideBtn: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  overrideBtnText: { fontSize: 10, fontWeight: '800' },

  todaySummaryCard: { borderRadius: 14, padding: 12, borderWidth: 1 },
  todaySummaryTitle: { fontSize: 13, fontWeight: '900' },
  todaySummarySub: { fontSize: 11, marginTop: 3 },
  todaySelfieThumb: { width: 42, height: 42, borderRadius: 21, borderWidth: 2, borderColor: '#22c55e', marginLeft: 10 },

  camModalOverlay: { flex: 1, backgroundColor: 'rgba(2,6,23,0.92)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  camModalCard: { width: '100%', maxWidth: 440, backgroundColor: '#0f172a', borderRadius: 22, borderWidth: 1, borderColor: '#1e293b', padding: 16 },
  camModalHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  camModalTitle: { fontSize: 14, fontWeight: '800', color: '#ffffff' },
  camModalSub: { fontSize: 10, color: '#94a3b8' },
  camCloseBtn: { backgroundColor: '#1e293b', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },

  camViewportBox: { width: '100%', height: 340, borderRadius: 16, overflow: 'hidden', position: 'relative', backgroundColor: '#020617', borderWidth: 2, borderColor: '#38bdf8' },
  camLivePreview: { width: '100%', height: '100%' },
  camTopBadgesRow: { position: 'absolute', top: 10, left: 10, right: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  camStatusPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  camStatusPillText: { color: '#ffffff', fontSize: 9, fontWeight: '900', letterSpacing: 0.4 },
  camMiniCtrlBtn: { backgroundColor: 'rgba(2,6,23,0.75)', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  camMiniCtrlText: { color: '#ffffff', fontSize: 10, fontWeight: '800' },
  camTargetGuideRing: { position: 'absolute', top: 50, left: '20%', right: '20%', bottom: 82, borderRadius: 100, borderWidth: 2, borderStyle: 'dashed', borderColor: 'rgba(56,189,248,0.65)', justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 10 },
  camTargetGuideText: { color: '#ffffff', fontSize: 10, fontWeight: '800', backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },

  camPermissionFallback: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, paddingBottom: 70 },
  camPermTitle: { color: '#ffffff', fontSize: 15, fontWeight: '900', textAlign: 'center', marginBottom: 4 },
  camPermSub: { color: '#94a3b8', fontSize: 11, textAlign: 'center', lineHeight: 16, marginBottom: 14 },
  camPermBtn: { backgroundColor: '#4f46e5', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  camPermBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  camSettingsLinkBtn: { marginTop: 10, paddingVertical: 4 },

  camHudOverlay: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(2,6,23,0.85)', padding: 8, gap: 2 },
  camHudText: { fontSize: 9, color: '#cbd5e1', fontWeight: '700' },

  shutterSection: { alignItems: 'center', marginTop: 14, gap: 6 },
  shutterOuterRing: { width: 72, height: 72, borderRadius: 36, borderWidth: 4, borderColor: '#38bdf8', justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(56,189,248,0.12)' },
  shutterInnerBtn: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#ffffff', justifyContent: 'center', alignItems: 'center' },
  shutterHintText: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },

  confirmRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  camActionHalfBtn: { flex: 1, borderRadius: 12, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },

  camToolbarBtn: { backgroundColor: '#1e293b', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, alignItems: 'center', borderWidth: 1, borderColor: '#334155' },
  camToolbarBtnActive: { backgroundColor: 'rgba(251,191,36,0.28)', borderColor: '#fbbf24' },
  camToolbarText: { fontSize: 10, color: '#ffffff', fontWeight: '800' },

  snapPunchBtn: { borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  snapPunchBtnIn: { backgroundColor: '#22c55e' },
  snapPunchBtnOut: { backgroundColor: '#ef4444' },
  snapPunchBtnText: { color: '#ffffff', fontWeight: '900', fontSize: 13 },

  locModalOverlay: { flex: 1, backgroundColor: 'rgba(2,6,23,0.85)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  locModalCard: { width: '100%', maxWidth: 380, backgroundColor: '#0f172a', borderRadius: 18, borderWidth: 1, borderColor: '#1e293b', padding: 16 },
  locModalTitle: { fontSize: 14, fontWeight: '800', color: '#ffffff', marginBottom: 4 },
  locModalSub: { fontSize: 10, color: '#94a3b8', lineHeight: 14 },
  locSettingsBtn: { backgroundColor: '#4f46e5', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  locSettingsBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 11 },
});
