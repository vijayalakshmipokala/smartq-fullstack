import crypto from 'crypto';
import { and, asc, desc, eq, inArray, isNotNull, lt, ne, notInArray, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  appointments,
  auditLogs,
  branches,
  departments,
  notifications,
  organizations,
  queues,
  queueTickets,
  users,
} from '../src/db/schema.ts';
import { getTodayKey } from './db.ts';
import type {
  Appointment,
  AppointmentStatus,
  AuditLog,
  NotificationRecord,
  Organization,
  OrganizationCategory,
  OrganizationStatus,
  QueueToken,
  Service,
  TokenStatus,
  User,
  UserRole,
} from './types.ts';

export { getTodayKey };

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function dbError(label: string, error: unknown): Error {
  console.error(`[SmartQ DB] ${label}:`, error);
  return new Error('Database query failed. Please try again later.', { cause: error });
}

export function mapOrg(row: typeof organizations.$inferSelect): Organization {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    category: row.category as OrganizationCategory,
    description: row.description,
    city: row.city,
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    imageUrl: row.imageUrl,
    status: row.status as OrganizationStatus,
    rejectionReason: row.rejectionReason ?? undefined,
    createdAt: row.createdAt,
    approvedAt: row.approvedAt ?? undefined,
  };
}

export function mapService(row: typeof queues.$inferSelect): Service {
  return {
    id: row.id,
    organizationId: row.organizationId,
    branchId: row.branchId,
    departmentId: row.departmentId,
    name: row.name,
    description: row.description,
    prefix: row.prefix,
    bookingMode: row.bookingMode as Service['bookingMode'],
    avgDurationMin: row.avgDurationMin,
    dailyCapacity: row.dailyCapacity,
    slotDurationMin: row.slotDurationMin,
    slotCapacity: row.slotCapacity,
    openTime: row.openTime,
    closeTime: row.closeTime,
    counters: Array.isArray(row.counters) ? row.counters : ['Counter 1'],
    active: row.active,
    nextTokenNumber: row.nextTokenNumber,
    createdAt: row.createdAt,
  };
}

export function mapToken(row: typeof queueTickets.$inferSelect): QueueToken {
  return {
    id: row.id,
    tokenCode: row.tokenCode,
    sequenceNumber: row.sequenceNumber,
    organizationId: row.organizationId,
    branchId: row.branchId,
    departmentId: row.departmentId,
    serviceId: row.serviceId,
    customerId: row.customerId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    status: row.status as TokenStatus,
    source: row.source as QueueToken['source'],
    counter: row.counter ?? undefined,
    servedByStaffId: row.servedByStaffId ?? undefined,
    servedByStaffName: row.servedByStaffName ?? undefined,
    checkedIn: row.checkedIn,
    qrPayload: row.qrPayload,
    notes: row.notes ?? undefined,
    joinedAt: row.joinedAt,
    calledAt: row.calledAt ?? undefined,
    serviceStartedAt: row.serviceStartedAt ?? undefined,
    completedAt: row.completedAt ?? undefined,
    dateKey: row.dateKey,
  };
}

export function mapAppointment(row: typeof appointments.$inferSelect): Appointment {
  return {
    id: row.id,
    referenceCode: row.referenceCode,
    organizationId: row.organizationId,
    branchId: row.branchId,
    departmentId: row.departmentId,
    serviceId: row.serviceId,
    customerId: row.customerId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    date: row.date,
    timeSlot: row.timeSlot,
    status: row.status as AppointmentStatus,
    counter: row.counter ?? undefined,
    servedByStaffId: row.servedByStaffId ?? undefined,
    servedByStaffName: row.servedByStaffName ?? undefined,
    qrPayload: row.qrPayload,
    notes: row.notes ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapNotification(row: typeof notifications.$inferSelect): NotificationRecord {
  return {
    id: row.id,
    userId: row.userId,
    channel: row.channel as NotificationRecord['channel'],
    title: row.title,
    message: row.message,
    read: row.read,
    relatedType: (row.relatedType ?? undefined) as NotificationRecord['relatedType'],
    relatedId: row.relatedId ?? undefined,
    createdAt: row.createdAt,
  };
}

export function mapAudit(row: typeof auditLogs.$inferSelect): AuditLog {
  return {
    id: row.id,
    actorId: row.actorId,
    actorName: row.actorName,
    actorRole: row.actorRole as UserRole,
    organizationId: row.organizationId ?? undefined,
    action: row.action,
    entityType: row.entityType as AuditLog['entityType'],
    entityId: row.entityId,
    summary: row.summary,
    createdAt: row.createdAt,
  };
}

export function mapUser(row: typeof users.$inferSelect): User {
  return {
    id: row.id,
    name: row.name,
    role: row.role as UserRole,
    phone: row.phone ?? undefined,
    email: row.email ?? undefined,
    passwordHash: row.passwordHash ?? undefined,
    organizationId: row.organizationId ?? undefined,
    branchId: row.branchId ?? undefined,
    assignedCounter: row.assignedCounter ?? undefined,
    assignedServiceIds: row.assignedServiceIds ?? undefined,
    active: row.active,
    createdAt: row.createdAt,
  };
}

export async function upsertFirebaseUser(
  firebaseUid: string,
  email: string,
  name: string
): Promise<User> {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const existingByEmail = cleanEmail
      ? await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1)
      : [];

    if (existingByEmail[0] && !existingByEmail[0].firebaseUid) {
      const updated = await db
        .update(users)
        .set({ firebaseUid })
        .where(eq(users.id, existingByEmail[0].id))
        .returning();
      return mapUser(updated[0]);
    }

    const result = await db
      .insert(users)
      .values({
        id: makeId('usr_fb'),
        firebaseUid,
        email: cleanEmail || null,
        name: name.trim() || cleanEmail.split('@')[0] || 'SmartQ User',
        role: 'customer',
        active: true,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoUpdate({
        target: users.firebaseUid,
        set: {
          email: cleanEmail || null,
          name: name.trim() || cleanEmail.split('@')[0] || 'SmartQ User',
        },
      })
      .returning();

    return mapUser(result[0]);
  } catch (error) {
    throw dbError('upsertFirebaseUser', error);
  }
}

export async function addAudit(input: {
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  organizationId?: string;
  action: string;
  entityType: AuditLog['entityType'];
  entityId: string;
  summary: string;
}): Promise<AuditLog> {
  try {
    const [row] = await db
      .insert(auditLogs)
      .values({
        id: makeId('aud'),
        actorId: input.actorId,
        actorName: input.actorName,
        actorRole: input.actorRole,
        organizationId: input.organizationId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        summary: input.summary,
        createdAt: new Date().toISOString(),
      })
      .returning();
    return mapAudit(row);
  } catch (error) {
    throw dbError('addAudit', error);
  }
}

export async function addNotification(input: {
  userId: string;
  channel: NotificationRecord['channel'];
  title: string;
  message: string;
  relatedType?: NotificationRecord['relatedType'];
  relatedId?: string;
}): Promise<NotificationRecord> {
  try {
    const [row] = await db
      .insert(notifications)
      .values({
        id: makeId('ntf'),
        userId: input.userId,
        channel: input.channel,
        title: input.title,
        message: input.message,
        read: false,
        relatedType: input.relatedType ?? null,
        relatedId: input.relatedId ?? null,
        createdAt: new Date().toISOString(),
      })
      .returning();
    return mapNotification(row);
  } catch (error) {
    throw dbError('addNotification', error);
  }
}

export async function isApprovedOrg(orgId: string): Promise<boolean> {
  try {
    const rows = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(and(eq(organizations.id, orgId), eq(organizations.status, 'approved')))
      .limit(1);
    return rows.length > 0;
  } catch (error) {
    throw dbError('isApprovedOrg', error);
  }
}

export async function hasStoredSuperAdmin(): Promise<boolean> {
  try {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.role, 'super_admin'),
          isNotNull(users.passwordHash),
          ne(users.passwordHash, '')
        )
      )
      .limit(1);
    return rows.length > 0;
  } catch (error) {
    throw dbError('hasStoredSuperAdmin', error);
  }
}

export async function reserveNextTokenNumber(serviceId: string): Promise<number | null> {
  try {
    const [updated] = await db
      .update(queues)
      .set({ nextTokenNumber: sql`${queues.nextTokenNumber} + 1` })
      .where(eq(queues.id, serviceId))
      .returning({ nextTokenNumber: queues.nextTokenNumber });
    return updated ? updated.nextTokenNumber - 1 : null;
  } catch (error) {
    throw dbError('reserveNextTokenNumber', error);
  }
}

export async function computeQueueSummary(service: Service, preloadedTickets?: QueueToken[]) {
  const today = getTodayKey();
  let todayTokens: QueueToken[];

  if (preloadedTickets) {
    todayTokens = preloadedTickets.filter((t) => t.serviceId === service.id && t.dateKey === today);
  } else {
    try {
      const rows = await db
        .select()
        .from(queueTickets)
        .where(and(eq(queueTickets.serviceId, service.id), eq(queueTickets.dateKey, today)));
      todayTokens = rows.map(mapToken);
    } catch (error) {
      throw dbError('computeQueueSummary', error);
    }
  }

  const waiting = todayTokens
    .filter((t) => t.status === 'waiting')
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const called = todayTokens
    .filter((t) => t.status === 'called')
    .sort((a, b) => (a.calledAt || '').localeCompare(b.calledAt || ''));
  const serving = todayTokens
    .filter((t) => t.status === 'serving')
    .sort((a, b) => (b.serviceStartedAt || '').localeCompare(a.serviceStartedAt || ''));
  const skipped = todayTokens
    .filter((t) => t.status === 'skipped')
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const completed = todayTokens.filter((t) => t.status === 'completed');

  const activeCounters = Math.max(1, service.counters.length);
  const nowServing = serving[0] || called[0] || null;
  const estWaitMin = Math.round(((waiting.length + called.length) * service.avgDurationMin) / activeCounters);
  const todayIssued = todayTokens.filter((t) => t.status !== 'cancelled').length;

  return {
    serviceId: service.id,
    nowServingToken: nowServing?.tokenCode ?? null,
    nowServingCounter: nowServing?.counter ?? null,
    nowServingStatus: nowServing?.status ?? null,
    waitingCount: waiting.length,
    calledCount: called.length,
    servingCount: serving.length,
    skippedCount: skipped.length,
    completedCount: completed.length,
    todayIssued,
    dailyCapacity: service.dailyCapacity,
    remainingCapacity: Math.max(0, service.dailyCapacity - todayIssued),
    estimatedWaitMin: estWaitMin,
    nextTokens: waiting.slice(0, 5).map((t) => ({
      tokenCode: t.tokenCode,
      status: t.status,
      checkedIn: t.checkedIn,
    })),
  };
}

export async function generateTimeSlots(service: Service, date: string) {
  try {
    const parseMins = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    const start = parseMins(service.openTime);
    const end = parseMins(service.closeTime);
    const step = Math.max(10, service.slotDurationMin || 30);

    const activeAppts = await db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.serviceId, service.id),
          eq(appointments.date, date),
          notInArray(appointments.status, ['cancelled', 'no_show'])
        )
      );

    const slots: Array<{ timeSlot: string; booked: number; capacity: number; available: number }> = [];
    for (let t = start; t + step <= end; t += step) {
      const hh = String(Math.floor(t / 60)).padStart(2, '0');
      const mm = String(t % 60).padStart(2, '0');
      const label = `${hh}:${mm}`;
      const booked = activeAppts.filter((a) => a.timeSlot === label).length;
      slots.push({
        timeSlot: label,
        booked,
        capacity: service.slotCapacity,
        available: Math.max(0, service.slotCapacity - booked),
      });
    }
    return slots;
  } catch (error) {
    throw dbError('generateTimeSlots', error);
  }
}

export async function buildAnalytics(organizationId?: string) {
  try {
    const [rawTokens, rawAppts, rawServices, rawOrgs] = await Promise.all([
      organizationId
        ? db.select().from(queueTickets).where(eq(queueTickets.organizationId, organizationId))
        : db.select().from(queueTickets),
      organizationId
        ? db.select().from(appointments).where(eq(appointments.organizationId, organizationId))
        : db.select().from(appointments),
      organizationId
        ? db.select().from(queues).where(eq(queues.organizationId, organizationId))
        : db.select().from(queues),
      organizationId ? Promise.resolve([]) : db.select().from(organizations),
    ]);

    const orgTokens = rawTokens.map(mapToken);
    const orgAppts = rawAppts.map(mapAppointment);
    const orgServices = rawServices.map(mapService);
    const allOrgs = rawOrgs.map(mapOrg);

    const statusCounts: Record<TokenStatus, number> = {
      waiting: 0,
      called: 0,
      serving: 0,
      completed: 0,
      skipped: 0,
      no_show: 0,
      cancelled: 0,
    };

    let waitSum = 0;
    let waitSamples = 0;
    let serviceSum = 0;
    let serviceSamples = 0;

    for (const tok of orgTokens) {
      statusCounts[tok.status] += 1;
      if (tok.calledAt) {
        const w = (new Date(tok.calledAt).getTime() - new Date(tok.joinedAt).getTime()) / 60_000;
        if (w >= 0 && w < 300) {
          waitSum += w;
          waitSamples += 1;
        }
      }
      if (tok.serviceStartedAt && tok.completedAt) {
        const s = (new Date(tok.completedAt).getTime() - new Date(tok.serviceStartedAt).getTime()) / 60_000;
        if (s >= 0 && s < 180) {
          serviceSum += s;
          serviceSamples += 1;
        }
      }
    }

    const serviceBreakdown = orgServices.map((srv) => {
      const sTokens = orgTokens.filter((t) => t.serviceId === srv.id);
      const sAppts = orgAppts.filter((a) => a.serviceId === srv.id);
      return {
        serviceId: srv.id,
        name: srv.name,
        mode: srv.bookingMode,
        totalVolume: srv.bookingMode === 'queue' ? sTokens.length : sAppts.length,
        completed:
          srv.bookingMode === 'queue'
            ? sTokens.filter((t) => t.status === 'completed').length
            : sAppts.filter((a) => a.status === 'completed').length,
        active:
          srv.bookingMode === 'queue'
            ? sTokens.filter((t) => ['waiting', 'called', 'serving'].includes(t.status)).length
            : sAppts.filter((a) => ['confirmed', 'checked_in', 'serving'].includes(a.status)).length,
        noShows:
          srv.bookingMode === 'queue'
            ? sTokens.filter((t) => t.status === 'no_show').length
            : sAppts.filter((a) => a.status === 'no_show').length,
      };
    });

    const orgBreakdown = organizationId
      ? undefined
      : allOrgs.map((org) => {
          const t = orgTokens.filter((x) => x.organizationId === org.id);
          const a = orgAppts.filter((x) => x.organizationId === org.id);
          return {
            organizationId: org.id,
            name: org.name,
            category: org.category,
            status: org.status,
            tokens: t.length,
            appointments: a.length,
            activeQueues: t.filter((x) => ['waiting', 'called', 'serving'].includes(x.status)).length,
          };
        });

    const appointmentStatusCounts = {
      confirmed: orgAppts.filter((a) => a.status === 'confirmed').length,
      checked_in: orgAppts.filter((a) => a.status === 'checked_in').length,
      serving: orgAppts.filter((a) => a.status === 'serving').length,
      completed: orgAppts.filter((a) => a.status === 'completed').length,
      cancelled: orgAppts.filter((a) => a.status === 'cancelled').length,
      no_show: orgAppts.filter((a) => a.status === 'no_show').length,
    };

    const sourceBreakdown = [
      { source: 'Remote Web', count: orgTokens.filter((t) => t.source === 'remote').length },
      { source: 'Venue QR Scan', count: orgTokens.filter((t) => t.source === 'qr_venue').length },
      { source: 'Walk-In Desk', count: orgTokens.filter((t) => t.source === 'walk_in').length },
    ];

    return {
      totalTokens: orgTokens.length,
      totalAppointments: orgAppts.length,
      avgWaitMin: waitSamples > 0 ? Math.round((waitSum / waitSamples) * 10) / 10 : 0,
      avgServiceMin: serviceSamples > 0 ? Math.round((serviceSum / serviceSamples) * 10) / 10 : 0,
      tokenStatusCounts: statusCounts,
      appointmentStatusCounts,
      sourceBreakdown,
      serviceBreakdown,
      orgBreakdown,
    };
  } catch (error) {
    throw dbError('buildAnalytics', error);
  }
}

export async function getBootstrapData() {
  try {
    const approvedRows = await db
      .select()
      .from(organizations)
      .where(eq(organizations.status, 'approved'));
    const approvedOrgs = approvedRows.map(mapOrg);
    const approvedOrgIds = approvedOrgs.map((o) => o.id);
    const today = getTodayKey();

    if (approvedOrgIds.length === 0) {
      return {
        today,
        hasStoredAdmin: await hasStoredSuperAdmin(),
        organizations: [],
        branches: [],
        departments: [],
        services: [],
        todayTickets: [] as QueueToken[],
        queueSummaries: {} as Record<string, Awaited<ReturnType<typeof computeQueueSummary>>>,
      };
    }

    const [brRows, depRows, srvRows, tokRows, hasStoredAdmin] = await Promise.all([
      db
        .select()
        .from(branches)
        .where(and(inArray(branches.organizationId, approvedOrgIds), eq(branches.active, true))),
      db
        .select()
        .from(departments)
        .where(inArray(departments.organizationId, approvedOrgIds)),
      db
        .select()
        .from(queues)
        .where(and(inArray(queues.organizationId, approvedOrgIds), eq(queues.active, true))),
      db
        .select()
        .from(queueTickets)
        .where(and(inArray(queueTickets.organizationId, approvedOrgIds), eq(queueTickets.dateKey, today))),
      hasStoredSuperAdmin(),
    ]);

    const services = srvRows.map(mapService);
    const todayTickets = tokRows.map(mapToken);
    const queueSummaries: Record<string, Awaited<ReturnType<typeof computeQueueSummary>>> = {};
    for (const srv of services) {
      queueSummaries[srv.id] = await computeQueueSummary(srv, todayTickets);
    }

    return {
      today,
      hasStoredAdmin,
      organizations: approvedOrgs,
      branches: brRows,
      departments: depRows,
      services,
      todayTickets,
      queueSummaries,
    };
  } catch (error) {
    throw dbError('getBootstrapData', error);
  }
}

export async function countWaitingAhead(serviceId: string, dateKey: string, sequenceNumber: number) {
  try {
    const rows = await db
      .select({ id: queueTickets.id })
      .from(queueTickets)
      .where(
        and(
          eq(queueTickets.serviceId, serviceId),
          eq(queueTickets.dateKey, dateKey),
          eq(queueTickets.status, 'waiting'),
          lt(queueTickets.sequenceNumber, sequenceNumber)
        )
      );
    return rows.length;
  } catch (error) {
    throw dbError('countWaitingAhead', error);
  }
}

export async function callNextWaitingToken(
  serviceId: string,
  today: string,
  counter: string,
  staffId: string,
  staffName: string
): Promise<QueueToken | null> {
  try {
    const [nextCandidate] = await db
      .select({ id: queueTickets.id })
      .from(queueTickets)
      .where(
        and(
          eq(queueTickets.serviceId, serviceId),
          eq(queueTickets.dateKey, today),
          eq(queueTickets.status, 'waiting')
        )
      )
      .orderBy(asc(queueTickets.sequenceNumber))
      .limit(1);

    if (!nextCandidate) return null;

    const [updated] = await db
      .update(queueTickets)
      .set({
        status: 'called',
        counter,
        calledAt: new Date().toISOString(),
        servedByStaffId: staffId,
        servedByStaffName: staffName,
      })
      .where(and(eq(queueTickets.id, nextCandidate.id), eq(queueTickets.status, 'waiting')))
      .returning();

    return updated ? mapToken(updated) : null;
  } catch (error) {
    throw dbError('callNextWaitingToken', error);
  }
}

export async function getRecentAuditLogs(organizationId?: string, limit = 60): Promise<AuditLog[]> {
  try {
    const rows = organizationId
      ? await db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.organizationId, organizationId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(limit)
      : await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit);
    return rows.map(mapAudit);
  } catch (error) {
    throw dbError('getRecentAuditLogs', error);
  }
}
