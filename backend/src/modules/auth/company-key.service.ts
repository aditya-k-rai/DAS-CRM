import { Injectable } from '@nestjs/common';
import * as QRCode from 'qrcode';
import { PrismaService } from '../../prisma/prisma.service';
import { KeyStatus, PlanTier } from '@prisma/client';

export interface GenerateCompanyKeyOptions {
  companyName: string;
  gstNumber?: string;
  panNumber?: string;
  superAdminId?: string;
  planTier: PlanTier;
  memberLimit: number;
  validityDays: number;
  whatsAppEnabled?: boolean;
  emailMarketingEnabled?: boolean;
  aiEnabled?: boolean;
}

export interface GenerateUserKeyOptions {
  organizationId: string;
  organizationName: string;
  assignedRole: string;
  validityDays?: number;
}

@Injectable()
export class CompanyKeyService {
  constructor(private readonly prisma: PrismaService) {}

  /** Generate a company registration key using rule-based format: e.g. ADOR-EC-7187 */
  async generateCompanyKey(opts: GenerateCompanyKeyOptions) {
    const key = this.buildCompanyKeyString(opts.companyName, opts.gstNumber, opts.panNumber);
    const qrCodeDataUrl = await QRCode.toDataURL(key, {
      errorCorrectionLevel: 'H',
      margin: 2,
      width: 300,
      color: { dark: '#6366f1', light: '#ffffff' },
    });

    const expiresAt = new Date(
      Date.now() + opts.validityDays * 24 * 60 * 60 * 1000,
    );

    let superAdmin = await this.prisma.superAdmin.findFirst({
      where: { email: 'adtyamighty@gmail.com' },
    });
    if (!superAdmin) {
      superAdmin = await this.prisma.superAdmin.create({
        data: {
          email: 'adtyamighty@gmail.com',
          name: 'Aditya Rai (Super Admin)',
          isActive: true,
        },
      });
    }
    const adminId = opts.superAdminId || superAdmin.id;

    const record = await this.prisma.companyRegistrationKey.create({
      data: {
        key,
        qrCodeDataUrl,
        createdBySuperAdminId: opts.superAdminId || superAdmin?.id || null,
        planTier: opts.planTier,
        memberLimit: opts.memberLimit,
        validityDays: opts.validityDays,
        whatsAppEnabled: opts.whatsAppEnabled ?? false,
        emailMarketingEnabled: opts.emailMarketingEnabled ?? false,
        aiEnabled: opts.aiEnabled ?? false,
        status: KeyStatus.ACTIVE,
        expiresAt,
      },
    });

    return record;
  }

  /** Generate a staff user invite key in format: DAS-RX-4312 */
  async generateUserKey(opts: GenerateUserKeyOptions) {
    const key = this.buildUserKeyString(opts.organizationName);
    const validityDays = opts.validityDays ?? 7;
    const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000);

    const record = await this.prisma.userInviteKey.create({
      data: {
        key,
        organizationId: opts.organizationId,
        assignedRole: opts.assignedRole as any,
        validityDays,
        status: KeyStatus.ACTIVE,
        expiresAt,
      },
    });

    return record;
  }

  private parseExpiryDate(raw: any): Date | null {
    if (!raw) return null;
    if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
    const s = String(raw).trim();
    if (!s) return null;
    const d = new Date(s.includes('T') ? s : `${s}T23:59:59.999Z`);
    return isNaN(d.getTime()) ? null : d;
  }

  /** Validate a company registration key — resolves linked org/subscription expiry consistently */
  async validateCompanyKey(key: string) {
    const cleanKey = (key || '').trim().toUpperCase();
    if (!cleanKey) return null;

    const record = await this.prisma.companyRegistrationKey.findUnique({
      where: { key: cleanKey },
    });

    if (!record) return null;
    if (record.status === KeyStatus.REVOKED) return null;

    const now = new Date();

    if (record.usedByOrganizationId) {
      const org = await this.prisma.organization.findUnique({
        where: { id: record.usedByOrganizationId },
        include: { subscription: true },
      });
      if (org) {
        if (org.isActive === false) return null;
        const orgSettings = (org.settings as any) || {};
        const effectiveExpiry =
          this.parseExpiryDate(org.subscription?.expiresAt) ||
          this.parseExpiryDate(org.subscription?.trialExpiresAt) ||
          this.parseExpiryDate(orgSettings.expiryDate) ||
          this.parseExpiryDate(record.expiresAt);

        if (effectiveExpiry && effectiveExpiry < now) {
          if (record.status !== KeyStatus.EXPIRED) {
            this.prisma.companyRegistrationKey.update({
              where: { id: record.id },
              data: { status: KeyStatus.EXPIRED, expiresAt: effectiveExpiry },
            }).catch(() => null);
          }
          return null;
        }

        if (
          effectiveExpiry &&
          effectiveExpiry > now &&
          ((record.expiresAt && record.expiresAt < now) || record.status !== KeyStatus.ACTIVE)
        ) {
          const diffDays = Math.max(1, Math.ceil((effectiveExpiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
          return this.prisma.companyRegistrationKey.update({
            where: { id: record.id },
            data: { expiresAt: effectiveExpiry, validityDays: diffDays, status: KeyStatus.ACTIVE },
          });
        }
        return record;
      }
    }

    if (record.expiresAt && record.expiresAt < now) return null;

    return record;
  }

  /** Validate a user invite key — resolves linked org/subscription expiry consistently */
  async validateUserKey(key: string) {
    const cleanKey = (key || '').trim().toUpperCase();
    if (!cleanKey) return null;

    const record = await this.prisma.userInviteKey.findUnique({
      where: { key: cleanKey },
    });

    if (!record) return null;
    if (record.status === KeyStatus.REVOKED) return null;

    const now = new Date();
    if (record.organizationId) {
      const org = await this.prisma.organization.findUnique({
        where: { id: record.organizationId },
        include: { subscription: true },
      });
      if (org) {
        if (org.isActive === false) return null;
        const orgSettings = (org.settings as any) || {};
        const effectiveExpiry =
          this.parseExpiryDate(org.subscription?.expiresAt) ||
          this.parseExpiryDate(org.subscription?.trialExpiresAt) ||
          this.parseExpiryDate(orgSettings.expiryDate) ||
          this.parseExpiryDate(record.expiresAt);

        if (effectiveExpiry && effectiveExpiry < now) return null;
        if (record.status === KeyStatus.USED) return null;
        if (effectiveExpiry && effectiveExpiry > now && (record.expiresAt < now || record.status !== KeyStatus.ACTIVE)) {
          return this.prisma.userInviteKey.update({
            where: { id: record.id },
            data: { expiresAt: effectiveExpiry, status: KeyStatus.ACTIVE },
          });
        }
        return record;
      }
    }

    if (record.status !== KeyStatus.ACTIVE) return null;
    if (record.expiresAt < now) return null;

    return record;
  }

  /** Link a company key permanently to an organization (remains ACTIVE as the permanent company key) */
  async markCompanyKeyUsed(keyId: string, organizationId: string) {
    await this.prisma.companyRegistrationKey.update({
      where: { id: keyId },
      data: {
        status: KeyStatus.ACTIVE,
        usedByOrganizationId: organizationId,
        usedAt: new Date(),
      },
    });
  }

  /** Mark a user invite key as USED */
  async markUserKeyUsed(keyId: string, userId: string) {
    await this.prisma.userInviteKey.update({
      where: { id: keyId },
      data: {
        status: KeyStatus.USED,
        usedByUserId: userId,
        usedAt: new Date(),
      },
    });
  }

  /** Get all company registration keys synchronized with live subscription expiry */
  async getAllCompanyKeys() {
    const [keys, orgs] = await Promise.all([
      this.prisma.companyRegistrationKey.findMany({
        orderBy: { createdAt: 'desc' },
        include: { createdBy: { select: { id: true, name: true, email: true } } },
      }),
      this.prisma.organization.findMany({
        include: { subscription: true },
      }),
    ]);

    const orgById = new Map<string, any>();
    const orgByKey = new Map<string, any>();
    for (const o of orgs) {
      orgById.set(o.id, o);
      if (o.registrationKeyId) orgByKey.set(o.registrationKeyId.toUpperCase(), o);
      const settingsKey = (o.settings as any)?.registrationKey;
      if (settingsKey) orgByKey.set(String(settingsKey).toUpperCase(), o);
    }

    const nowMs = Date.now();
    return keys.map((k) => {
      const org = (k.usedByOrganizationId ? orgById.get(k.usedByOrganizationId) : null) || orgByKey.get(k.key.toUpperCase());
      const orgSettings = (org?.settings as any) || {};
      const effExp =
        this.parseExpiryDate(org?.subscription?.expiresAt) ||
        this.parseExpiryDate(org?.subscription?.trialExpiresAt) ||
        this.parseExpiryDate(orgSettings.expiryDate) ||
        this.parseExpiryDate(k.expiresAt);
      const isExpired = effExp ? effExp.getTime() < nowMs : false;
      const liveDays = effExp ? Math.max(0, Math.ceil((effExp.getTime() - nowMs) / (1000 * 60 * 60 * 24))) : k.validityDays;
      const liveStatus =
        k.status === KeyStatus.REVOKED
          ? KeyStatus.REVOKED
          : isExpired
          ? KeyStatus.EXPIRED
          : KeyStatus.ACTIVE;

      return {
        ...k,
        expiresAt: effExp ? effExp.toISOString() : k.expiresAt,
        validityDays: liveDays,
        status: liveStatus,
        isExpired,
      };
    });
  }

  /** Get all user invite keys */
  async getAllUserKeys() {
    return this.prisma.userInviteKey.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Get basic org info by ID (used for key validation display) */
  async getOrganizationById(orgId: string) {
    return this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { id: true, name: true, isActive: true },
    });
  }

  /** Revoke/Block a company registration key */
  async revokeCompanyKey(keyId: string) {
    return this.prisma.companyRegistrationKey.update({
      where: { id: keyId },
      data: { status: KeyStatus.REVOKED },
    });
  }

  /** Extend validity / expiry date of a Company Registration Key (and its linked org/subscription if bound) */
  async extendCompanyKeyExpiry(keyIdOrKey: string, expiryDate: string) {
    const cleanInput = (keyIdOrKey || '').trim();
    const parsedDate = new Date(expiryDate.includes('T') ? expiryDate : `${expiryDate}T23:59:59.999Z`);
    if (isNaN(parsedDate.getTime())) {
      throw new Error('Invalid expiry date format');
    }

    const now = new Date();
    const isStillActive = parsedDate > now;
    const diffDays = Math.max(0, Math.ceil((parsedDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));

    const keyRecord = await this.prisma.companyRegistrationKey.findFirst({
      where: {
        OR: [{ id: cleanInput }, { key: cleanInput.toUpperCase() }],
      },
    });

    if (!keyRecord) {
      return null;
    }

    const updatedKey = await this.prisma.companyRegistrationKey.update({
      where: { id: keyRecord.id },
      data: {
        expiresAt: parsedDate,
        validityDays: diffDays,
        status: isStillActive ? KeyStatus.ACTIVE : KeyStatus.EXPIRED,
      },
    });

    if (keyRecord.usedByOrganizationId) {
      const org = await this.prisma.organization.findUnique({
        where: { id: keyRecord.usedByOrganizationId },
      });
      if (org) {
        const currentSettings = (org.settings as any) || {};
        await this.prisma.organization.update({
          where: { id: org.id },
          data: {
            isActive: isStillActive,
            settings: {
              ...currentSettings,
              expiryDate: parsedDate.toISOString().split('T')[0],
              requestedValidityDays: diffDays,
            },
          },
        });
        await this.prisma.subscription.updateMany({
          where: { organizationId: org.id },
          data: {
            expiresAt: parsedDate,
            trialExpiresAt: parsedDate,
            isActive: isStillActive,
            isTrialActive: isStillActive,
          },
        });
        await this.prisma.userInviteKey.updateMany({
          where: { organizationId: org.id },
          data: {
            expiresAt: parsedDate,
            validityDays: diffDays,
            status: isStillActive ? KeyStatus.ACTIVE : KeyStatus.EXPIRED,
          },
        });
      }
    }

    return {
      key: updatedKey.key,
      expiryDate: parsedDate.toISOString().split('T')[0],
      validityDays: diffDays,
      isExpired: !isStillActive,
    };
  }

  /** Revoke/Block a user invite key */
  async revokeUserKey(keyId: string) {
    return this.prisma.userInviteKey.update({
      where: { id: keyId },
      data: { status: KeyStatus.REVOKED },
    });
  }

  // ── Private Helpers ───────────────────────────────────────────────────

  /**
   * Rule-based company registration key generation:
   * 1. First 4 letters of Company Name (e.g., "Adorable" -> "ADOR")
   * 2. Next 2 letters from GST (e.g. from "09ECBPS7187H1ZY" -> "EC")
   * 3. Next 4 digits from GST (e.g. from "09ECBPS7187H1ZY" -> "7187")
   * Format: ADOR-EC-7187 (12 characters)
   */
  buildCompanyKeyString(companyName?: string, gstNumber?: string, panNumber?: string): string {
    // 1. First 4 letters from Company Name
    const cleanName = (companyName || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
    const compPrefix = (cleanName.length >= 4 ? cleanName.slice(0, 4) : (cleanName + 'DASC').slice(0, 4));

    // 2. Two letters from GST (or PAN, or random fallback)
    const gstClean = (gstNumber || '').toUpperCase().trim();
    const panClean = (panNumber || '').toUpperCase().trim();

    const gstLetters = gstClean.replace(/[^A-Z]/g, '');
    const panLetters = panClean.replace(/[^A-Z]/g, '');

    let letterPart = '';
    if (gstLetters.length >= 2) {
      letterPart = gstLetters.slice(0, 2);
    } else if (panLetters.length >= 2) {
      letterPart = panLetters.slice(0, 2);
    } else {
      letterPart = this.randomAlpha(2);
    }

    // 3. Next 4 digits from GST (or PAN, or random fallback)
    let digitPart = '';
    const gstMatch4 = gstClean.match(/\d{4}/);
    const panMatch4 = panClean.match(/\d{4}/);

    if (gstMatch4) {
      digitPart = gstMatch4[0];
    } else if (panMatch4) {
      digitPart = panMatch4[0];
    } else {
      const allGstDigits = gstClean.replace(/\D/g, '');
      const allPanDigits = panClean.replace(/\D/g, '');
      if (allGstDigits.length >= 4) {
        digitPart = allGstDigits.slice(-4);
      } else if (allPanDigits.length >= 4) {
        digitPart = allPanDigits.slice(-4);
      } else {
        digitPart = this.randomDigits(4);
      }
    }

    return `${compPrefix}-${letterPart}-${digitPart}`;
  }

  /**
   * Rule-based staff user invite key generation:
   * Format: e.g. ADOR-RX-4312 (12 characters)
   */
  buildUserKeyString(orgName?: string): string {
    const cleanName = (orgName || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
    const compPrefix = (cleanName.length >= 4 ? cleanName.slice(0, 4) : (cleanName + 'DASC').slice(0, 4));
    const alpha = this.randomAlpha(2);
    const digits = this.randomDigits(4);
    return `${compPrefix}-${alpha}-${digits}`;
  }

  private randomAlpha(length: number): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // skip confusing chars O,I
    return Array.from(
      { length },
      () => chars[Math.floor(Math.random() * chars.length)],
    ).join('');
  }

  private randomDigits(length: number): string {
    return Math.floor(
      Math.pow(10, length - 1) + Math.random() * 9 * Math.pow(10, length - 1),
    )
      .toString()
      .padStart(length, '0');
  }
}
