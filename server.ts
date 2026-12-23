import dotenv from 'dotenv';
dotenv.config({ path: '.env', override: false });
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, ne, or } from 'drizzle-orm';
import {
  createOtpForPhone,
  hashPassword,
  normalizePhone,
  requireAuth,
  requireRole,
  safeEqual,
  signSessionToken,
  toSafeUser,
  verifyOtpForPhone,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import { getTodayKey } from './server/db.ts';
import { db } from './src/db/index.ts';
import {
  appointments,
  branches,
  departments,
  notifications,
  organizations,
  queues,
  queueTickets,
  users,
} from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  addAudit,
  addNotification,
  buildAnalytics,
  callNextWaitingToken,
  computeQueueSummary,
  countWaitingAhead,
  generateTimeSlots,
  getBootstrapData,
  getRecentAuditLogs,
  isApprovedOrg,
  makeId,
  mapAppointment,
  mapNotification,
  mapOrg,
  mapService,
  mapToken,
  mapUser,
  reserveNextTokenNumber,
  upsertFirebaseUser,
} from './server/store.ts';
import type { OrganizationCategory, Service } from './server/types.ts';

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  },
});

io.on('connection', (socket) => {
  socket.on('join:org', (orgId: string) => {
    if (typeof orgId === 'string' && orgId.length < 80) {
      socket.join(`org:${orgId}`);
    }
  });
  socket.on('join:service', (serviceId: string) => {
    if (typeof serviceId === 'string' && serviceId.length < 80) {
      socket.join(`service:${serviceId}`);
    }
  });
});

function asyncRoute(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch((err) => {
      console.error('[SmartQ API error]', err instanceof Error ? err.message : err);
      if (!res.headersSent) {
        const message =
          err instanceof Error && err.message.startsWith('Database query failed')
            ? err.message
            : 'Internal server error.';
        res.status(500).json({ error: message });
      }
    });
  };
}

async function broadcastQueueUpdate(service: Service) {
  const summary = await computeQueueSummary(service);
  io.emit('queue:updated', {
    organizationId: service.organizationId,
    branchId: service.branchId,
    serviceId: service.id,
    summary,
  });
}

function broadcastCatalogUpdate(organizationId?: string) {
  io.emit('catalog:updated', { organizationId: organizationId || null, at: new Date().toISOString() });
}

function hasEnvSuperAdmin(): boolean {
  const pass = process.env.SUPER_ADMIN_PASSCODE?.trim();
  return Boolean(pass && pass.length >= 6);
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function getCategoryImage(category: OrganizationCategory): string {
  switch (category) {
    case 'Clinic':
      return '/src/assets/images/venue_clinic_1798025343437.jpg';
    case 'Bank':
      return '/src/assets/images/venue_bank_1798025322142.jpg';
    case 'Salon':
      return '/src/assets/images/venue_salon_1798025322667.jpg';
    case 'Government':
    default:
      return '/src/assets/images/venue_civic_1798025321894.jpg';
  }
}

async function resolveTargetOrgId(
  auth: NonNullable<AuthedRequest['auth']>,
  requestedOrgId?: string
): Promise<string | null> {
  if (auth.role === 'super_admin') {
    if (requestedOrgId) return requestedOrgId;
    const firstApproved = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.status, 'approved'))
      .limit(1);
    if (firstApproved[0]) return firstApproved[0].id;
    const anyOrg = await db.select({ id: organizations.id }).from(organizations).limit(1);
    return anyOrg[0]?.id || null;
  }
  if (!auth.organizationId) return null;
  if (requestedOrgId && requestedOrgId !== auth.organizationId) return null;
  return auth.organizationId;
}

async function notifyApproachingCustomers(service: Service) {
  const today = getTodayKey();
  const waiting = await db
    .select()
    .from(queueTickets)
    .where(
      and(
        eq(queueTickets.serviceId, service.id),
        eq(queueTickets.dateKey, today),
        eq(queueTickets.status, 'waiting')
      )
    )
    .orderBy(asc(queueTickets.sequenceNumber))
    .limit(2);

  for (let idx = 0; idx < waiting.length; idx += 1) {
    const tok = waiting[idx];
    const position = idx + 1;
    const msg =
      position === 1
        ? `Token ${tok.tokenCode} is next for ${service.name}. Please proceed near the counter.`
        : `Token ${tok.tokenCode} is ${position} spots away for ${service.name}.`;
    const note = await addNotification({
      userId: tok.customerId,
      channel: 'sms',
      title: position === 1 ? 'You are next in line' : 'Your turn is approaching',
      message: msg,
      relatedType: 'token',
      relatedId: tok.id,
    });
    io.emit('notification:new', note);
  }
}

// ---------- Health & Public Discovery ----------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'SmartQ', timestamp: new Date().toISOString() });
});

app.get(
  '/api/bootstrap',
  asyncRoute(async (_req, res) => {
    const data = await getBootstrapData();
    const activeTokens = data.todayTickets.filter((t) =>
      ['waiting', 'called', 'serving'].includes(t.status)
    ).length;
    const completedToday = data.todayTickets.filter((t) => t.status === 'completed').length;

    res.json({
      today: data.today,
      hasSuperAdmin: data.hasStoredAdmin || hasEnvSuperAdmin(),
      envSuperAdminConfigured: hasEnvSuperAdmin(),
      organizations: data.organizations,
      branches: data.branches,
      departments: data.departments,
      services: data.services,
      queueSummaries: data.queueSummaries,
      stats: {
        approvedOrganizations: data.organizations.length,
        totalServices: data.services.length,
        activeTokens,
        completedToday,
      },
    });
  })
);

app.get(
  '/api/services/:serviceId/slots',
  asyncRoute(async (req, res) => {
    const serviceId = String(req.params.serviceId);
    const [row] = await db.select().from(queues).where(eq(queues.id, serviceId)).limit(1);
    if (!row || !(await isApprovedOrg(row.organizationId))) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const service = mapService(row);
    const dateParam =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getTodayKey();
    res.json({
      serviceId: service.id,
      date: dateParam,
      slots: await generateTimeSlots(service, dateParam),
    });
  })
);

app.get(
  '/api/services/:serviceId/board',
  asyncRoute(async (req, res) => {
    const serviceId = String(req.params.serviceId);
    const [row] = await db.select().from(queues).where(eq(queues.id, serviceId)).limit(1);
    if (!row || !(await isApprovedOrg(row.organizationId))) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const service = mapService(row);
    const today = getTodayKey();
    const ticketRows = await db
      .select()
      .from(queueTickets)
      .where(and(eq(queueTickets.serviceId, service.id), eq(queueTickets.dateKey, today)));
    const list = ticketRows.map(mapToken);

    res.json({
      service: {
        id: service.id,
        name: service.name,
        prefix: service.prefix,
        counters: service.counters,
        avgDurationMin: service.avgDurationMin,
      },
      summary: await computeQueueSummary(service, list),
      serving: list
        .filter((t) => t.status === 'serving' || t.status === 'called')
        .map((t) => ({ tokenCode: t.tokenCode, status: t.status, counter: t.counter || 'Pending' })),
      waiting: list
        .filter((t) => t.status === 'waiting')
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
        .slice(0, 10)
        .map((t) => ({ tokenCode: t.tokenCode, checkedIn: t.checkedIn })),
      skipped: list
        .filter((t) => t.status === 'skipped')
        .map((t) => ({ tokenCode: t.tokenCode })),
    });
  })
);

app.get(
  '/api/venue/:qrVenueCode',
  asyncRoute(async (req, res) => {
    const code = String(req.params.qrVenueCode || '').trim().toUpperCase();
    const [branch] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.qrVenueCode, code), eq(branches.active, true)))
      .limit(1);
    if (!branch || !(await isApprovedOrg(branch.organizationId))) {
      res.status(404).json({ error: 'Venue QR code not recognized.' });
      return;
    }
    const [[orgRow], srvRows] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, branch.organizationId)).limit(1),
      db
        .select()
        .from(queues)
        .where(and(eq(queues.branchId, branch.id), eq(queues.active, true))),
    ]);
    res.json({
      organization: orgRow ? mapOrg(orgRow) : null,
      branch,
      services: srvRows.map(mapService),
    });
  })
);

// ---------- Authentication ----------

// Firebase Auth Google Sign-In verification + atomic upsert into PostgreSQL users table
app.post(
  '/api/auth/firebase',
  asyncRoute(async (req, res) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Firebase ID token.' });
      return;
    }
    const idToken = header.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Empty Firebase ID token.' });
      return;
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
      return;
    }

    const user = await upsertFirebaseUser(
      decoded.uid,
      decoded.email || '',
      decoded.name || decoded.email?.split('@')[0] || 'SmartQ User'
    );
    const safe = toSafeUser(user);
    const token = signSessionToken(safe);
    res.json({ token, user: safe });
  })
);

const otpRequestSchema = z.object({
  phone: z.string().min(7).max(20),
  name: z.string().min(2).max(80).optional(),
});

app.post(
  '/api/auth/otp/request',
  asyncRoute(async (req, res) => {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid phone number (7–20 digits).' });
      return;
    }
    const phone = normalizePhone(parsed.data.phone);
    if (phone.replace(/\D/g, '').length < 7) {
      res.status(400).json({ error: 'Phone number must include at least 7 digits.' });
      return;
    }
    const [existing] = await db
      .select()
      .from(users)
      .where(and(eq(users.role, 'customer'), eq(users.phone, phone)))
      .limit(1);
    const name = parsed.data.name?.trim() || existing?.name || 'SmartQ Guest';
    const { code, expiresAt } = createOtpForPhone(phone, name);

    res.json({
      sent: true,
      phone,
      expiresAt,
      existingCustomer: Boolean(existing),
      previewOtp: code,
      notice: 'SMS gateway is not configured in preview mode. Use the verification code shown above.',
    });
  })
);

const otpVerifySchema = z.object({
  phone: z.string().min(7).max(20),
  code: z.string().length(6),
  name: z.string().min(2).max(80).optional(),
});

app.post(
  '/api/auth/otp/verify',
  asyncRoute(async (req, res) => {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide phone number and 6-digit code.' });
      return;
    }
    const phone = normalizePhone(parsed.data.phone);
    const result = verifyOtpForPhone(phone, parsed.data.code);
    if (!result.valid) {
      res.status(400).json({ error: result.reason || 'Verification failed.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(users)
      .where(and(eq(users.role, 'customer'), eq(users.phone, phone)))
      .limit(1);

    let userRow = existing;
    if (!userRow) {
      const [created] = await db
        .insert(users)
        .values({
          id: makeId('usr'),
          name: parsed.data.name?.trim() || result.name || 'SmartQ Customer',
          role: 'customer',
          phone,
          active: true,
          createdAt: new Date().toISOString(),
        })
        .returning();
      userRow = created;
      await addAudit({
        actorId: userRow.id,
        actorName: userRow.name,
        actorRole: 'customer',
        action: 'customer.registered',
        entityType: 'auth',
        entityId: userRow.id,
        summary: `Customer verified and registered via phone OTP (${phone}).`,
      });
    } else if (parsed.data.name?.trim() && parsed.data.name.trim() !== userRow.name) {
      const [updated] = await db
        .update(users)
        .set({ name: parsed.data.name.trim() })
        .where(eq(users.id, userRow.id))
        .returning();
      userRow = updated;
    }

    const safe = toSafeUser(mapUser(userRow));
    const token = signSessionToken(safe);
    res.json({ token, user: safe });
  })
);

const setupAdminSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(120),
  password: z.string().min(8).max(128),
});

app.post(
  '/api/auth/setup-admin',
  asyncRoute(async (req, res) => {
    const existingSa = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'super_admin'))
      .limit(1);
    if (hasEnvSuperAdmin() || existingSa.length > 0) {
      res.status(409).json({ error: 'Super Admin account is already configured. Please sign in.' });
      return;
    }
    const parsed = setupAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid name, email, and password (minimum 8 characters).' });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const [created] = await db
      .insert(users)
      .values({
        id: makeId('usr_sa'),
        name: parsed.data.name.trim(),
        role: 'super_admin',
        email,
        passwordHash: hashPassword(parsed.data.password),
        active: true,
        createdAt: new Date().toISOString(),
      })
      .returning();

    await addAudit({
      actorId: created.id,
      actorName: created.name,
      actorRole: 'super_admin',
      action: 'super_admin.claimed',
      entityType: 'auth',
      entityId: created.id,
      summary: `Initial Super Admin account claimed by ${email}.`,
    });

    const safe = toSafeUser(mapUser(created));
    const token = signSessionToken(safe);
    res.status(201).json({ token, user: safe });
  })
);

const loginSchema = z.object({
  email: z.string().email().max(120),
  password: z.string().min(1).max(128),
});

app.post(
  '/api/auth/login',
  asyncRoute(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email and password.' });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const password = parsed.data.password;

    const envPass = process.env.SUPER_ADMIN_PASSCODE?.trim();
    const envEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    if (envPass && (!envEmail || email === envEmail) && safeEqual(password, envPass)) {
      const [existingSa] = await db
        .select()
        .from(users)
        .where(and(eq(users.role, 'super_admin'), eq(users.email, email)))
        .limit(1);
      const sa = existingSa
        ? mapUser(existingSa)
        : {
            id: 'usr_super_admin_env',
            name: 'Platform Super Admin',
            role: 'super_admin' as const,
            email,
            active: true,
            createdAt: new Date().toISOString(),
          };
      const safe = toSafeUser(sa);
      const token = signSessionToken(safe);
      res.json({ token, user: safe });
      return;
    }

    const [row] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, email), ne(users.role, 'customer')))
      .limit(1);
    if (!row || !row.passwordHash || !verifyPassword(password, row.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!row.active) {
      res.status(403).json({ error: 'This account has been deactivated.' });
      return;
    }
    if (row.organizationId && row.role !== 'super_admin') {
      const [org] = await db
        .select({ status: organizations.status })
        .from(organizations)
        .where(eq(organizations.id, row.organizationId))
        .limit(1);
      if (org && org.status === 'suspended') {
        res.status(403).json({ error: 'Your organization is currently suspended.' });
        return;
      }
    }

    const safe = toSafeUser(mapUser(row));
    const token = signSessionToken(safe);
    res.json({ token, user: safe });
  })
);

app.get(
  '/api/auth/me',
  requireAuth,
  asyncRoute(async (req, res) => {
    const [row] = await db.select().from(users).where(eq(users.id, req.auth!.sub)).limit(1);
    if (row) {
      res.json({ user: toSafeUser(mapUser(row)) });
      return;
    }
    if (req.auth!.sub === 'usr_super_admin_env' && req.auth!.role === 'super_admin') {
      res.json({
        user: {
          id: 'usr_super_admin_env',
          name: req.auth!.name,
          role: 'super_admin',
          active: true,
          createdAt: new Date().toISOString(),
        },
      });
      return;
    }
    res.status(401).json({ error: 'User no longer exists.' });
  })
);

// ---------- Organization Registration ----------

const registerOrgSchema = z.object({
  organizationName: z.string().min(2).max(100),
  category: z.enum(['Clinic', 'Bank', 'Salon', 'Government']),
  city: z.string().min(2).max(80),
  description: z.string().min(10).max(400),
  contactPhone: z.string().min(7).max(20),
  adminName: z.string().min(2).max(80),
  adminEmail: z.string().email().max(120),
  password: z.string().min(8).max(128),
});

app.post(
  '/api/organizations/register',
  asyncRoute(async (req, res) => {
    const parsed = registerOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete all organization and admin fields (password min 8 chars).' });
      return;
    }
    const email = parsed.data.adminEmail.trim().toLowerCase();
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const orgId = makeId('org');
    const nowIso = new Date().toISOString();
    const [orgRow] = await db
      .insert(organizations)
      .values({
        id: orgId,
        name: parsed.data.organizationName.trim(),
        slug: `${slugify(parsed.data.organizationName)}-${crypto.randomBytes(2).toString('hex')}`,
        category: parsed.data.category,
        description: parsed.data.description.trim(),
        city: parsed.data.city.trim(),
        contactEmail: email,
        contactPhone: normalizePhone(parsed.data.contactPhone),
        imageUrl: getCategoryImage(parsed.data.category),
        status: 'pending',
        createdAt: nowIso,
      })
      .returning();

    const [adminRow] = await db
      .insert(users)
      .values({
        id: makeId('usr_oa'),
        name: parsed.data.adminName.trim(),
        role: 'org_admin',
        email,
        passwordHash: hashPassword(parsed.data.password),
        organizationId: orgId,
        active: true,
        createdAt: nowIso,
      })
      .returning();

    await addAudit({
      actorId: adminRow.id,
      actorName: adminRow.name,
      actorRole: 'org_admin',
      organizationId: orgId,
      action: 'organization.registered',
      entityType: 'organization',
      entityId: orgId,
      summary: `Registered ${orgRow.name} (${orgRow.category}) awaiting Super Admin approval.`,
    });

    io.emit('org:updated', { organizationId: orgId, status: orgRow.status });
    const safe = toSafeUser(mapUser(adminRow));
    const token = signSessionToken(safe);
    res.status(201).json({ organization: mapOrg(orgRow), user: safe, token });
  })
);

// ---------- Customer Routes ----------

app.get(
  '/api/my/passes',
  requireAuth,
  asyncRoute(async (req, res) => {
    const userId = req.auth!.sub;
    const [rawTokens, rawAppointments, rawNotifications] = await Promise.all([
      db
        .select()
        .from(queueTickets)
        .where(eq(queueTickets.customerId, userId))
        .orderBy(desc(queueTickets.joinedAt)),
      db
        .select()
        .from(appointments)
        .where(eq(appointments.customerId, userId))
        .orderBy(desc(appointments.date), desc(appointments.timeSlot)),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(desc(notifications.createdAt))
        .limit(40),
    ]);

    const serviceIds = Array.from(new Set(rawTokens.map((t) => t.serviceId)));
    const srvRows = serviceIds.length
      ? await db.select().from(queues).where(inArray(queues.id, serviceIds))
      : [];
    const serviceMap = new Map(srvRows.map((s) => [s.id, mapService(s)]));

    const tokens = await Promise.all(
      rawTokens.map(async (row) => {
        const t = mapToken(row);
        const srv = serviceMap.get(t.serviceId);
        const summary = srv ? await computeQueueSummary(srv) : null;
        const ahead =
          t.status === 'waiting' && srv
            ? await countWaitingAhead(t.serviceId, t.dateKey, t.sequenceNumber)
            : 0;
        const estWaitMin =
          srv && t.status === 'waiting'
            ? Math.round(((ahead + 1) * srv.avgDurationMin) / Math.max(1, srv.counters.length))
            : 0;
        return { ...t, aheadCount: ahead, estimatedWaitMin: estWaitMin, queueSummary: summary };
      })
    );

    res.json({
      tokens,
      appointments: rawAppointments.map(mapAppointment),
      notifications: rawNotifications.map(mapNotification),
    });
  })
);

app.post(
  '/api/my/notifications/read-all',
  requireAuth,
  asyncRoute(async (req, res) => {
    await db
      .update(notifications)
      .set({ read: true })
      .where(and(eq(notifications.userId, req.auth!.sub), eq(notifications.read, false)));
    res.json({ ok: true });
  })
);

const joinQueueSchema = z.object({
  serviceId: z.string().min(1),
  source: z.enum(['remote', 'qr_venue']).default('remote'),
  notes: z.string().max(240).optional(),
});

app.post(
  '/api/queues/join',
  requireAuth,
  asyncRoute(async (req, res) => {
    const parsed = joinQueueSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid queue join request.' });
      return;
    }
    const [user] = await db.select().from(users).where(eq(users.id, req.auth!.sub)).limit(1);
    if (!user) {
      res.status(401).json({ error: 'Please sign in as a customer to join queues.' });
      return;
    }
    const [srvRow] = await db
      .select()
      .from(queues)
      .where(and(eq(queues.id, parsed.data.serviceId), eq(queues.active, true)))
      .limit(1);
    if (!srvRow || !(await isApprovedOrg(srvRow.organizationId))) {
      res.status(404).json({ error: 'Service is unavailable.' });
      return;
    }
    const service = mapService(srvRow);
    if (service.bookingMode !== 'queue') {
      res.status(400).json({ error: 'This service uses time-slot appointments instead of a live queue.' });
      return;
    }

    const today = getTodayKey();
    const [existingActive] = await db
      .select()
      .from(queueTickets)
      .where(
        and(
          eq(queueTickets.serviceId, service.id),
          eq(queueTickets.customerId, user.id),
          eq(queueTickets.dateKey, today),
          inArray(queueTickets.status, ['waiting', 'called', 'serving'])
        )
      )
      .limit(1);
    if (existingActive) {
      res.status(409).json({
        error: `You already hold active token ${existingActive.tokenCode} for this service.`,
      });
      return;
    }

    const preSummary = await computeQueueSummary(service);
    if (preSummary.remainingCapacity <= 0) {
      res.status(409).json({ error: 'Daily queue capacity has been reached for this service.' });
      return;
    }

    const seq = await reserveNextTokenNumber(service.id);
    if (seq === null) {
      res.status(404).json({ error: 'Service queue not found.' });
      return;
    }

    const tokId = makeId('tok');
    const tokenCode = `${service.prefix}-${String(seq).padStart(3, '0')}`;
    const [created] = await db
      .insert(queueTickets)
      .values({
        id: tokId,
        tokenCode,
        sequenceNumber: seq,
        organizationId: service.organizationId,
        branchId: service.branchId,
        departmentId: service.departmentId,
        serviceId: service.id,
        customerId: user.id,
        customerName: user.name,
        customerPhone: user.phone || 'On file',
        status: 'waiting',
        source: parsed.data.source,
        checkedIn: parsed.data.source === 'qr_venue',
        qrPayload: `SMARTQ:TOK:${tokId}`,
        notes: parsed.data.notes?.trim() || null,
        joinedAt: new Date().toISOString(),
        dateKey: today,
      })
      .returning();

    const token = mapToken(created);
    const note = await addNotification({
      userId: user.id,
      channel: 'sms',
      title: `Token ${tokenCode} confirmed`,
      message: `You joined ${service.name}. Track live status in My Passes.`,
      relatedType: 'token',
      relatedId: token.id,
    });

    await addAudit({
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role as 'customer' | 'staff' | 'org_admin' | 'super_admin',
      organizationId: service.organizationId,
      action: 'token.joined',
      entityType: 'token',
      entityId: token.id,
      summary: `Issued token ${tokenCode} for ${service.name} (${token.source}).`,
    });

    await broadcastQueueUpdate(service);
    io.emit('notification:new', note);
    res.status(201).json({ token, summary: await computeQueueSummary(service) });
  })
);

app.post(
  '/api/tokens/:id/cancel',
  requireAuth,
  asyncRoute(async (req, res) => {
    const id = String(req.params.id);
    const [existing] = await db.select().from(queueTickets).where(eq(queueTickets.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Token not found.' });
      return;
    }
    if (existing.customerId !== req.auth!.sub && req.auth!.role !== 'super_admin') {
      res.status(403).json({ error: 'You can only cancel your own queue token.' });
      return;
    }
    if (!['waiting', 'skipped'].includes(existing.status)) {
      res.status(400).json({ error: 'Only waiting or skipped tokens can be cancelled.' });
      return;
    }
    const [updated] = await db
      .update(queueTickets)
      .set({ status: 'cancelled' })
      .where(eq(queueTickets.id, id))
      .returning();

    const [srvRow] = await db.select().from(queues).where(eq(queues.id, existing.serviceId)).limit(1);
    if (srvRow) await broadcastQueueUpdate(mapService(srvRow));

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: existing.organizationId,
      action: 'token.cancelled',
      entityType: 'token',
      entityId: existing.id,
      summary: `Token ${existing.tokenCode} was cancelled.`,
    });
    res.json({ token: mapToken(updated) });
  })
);

const bookApptSchema = z.object({
  serviceId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeSlot: z.string().regex(/^\d{2}:\d{2}$/),
  notes: z.string().max(240).optional(),
});

app.post(
  '/api/appointments',
  requireAuth,
  asyncRoute(async (req, res) => {
    const parsed = bookApptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide service, date (YYYY-MM-DD), and time slot (HH:MM).' });
      return;
    }
    const [user] = await db.select().from(users).where(eq(users.id, req.auth!.sub)).limit(1);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to book an appointment.' });
      return;
    }
    const [srvRow] = await db
      .select()
      .from(queues)
      .where(and(eq(queues.id, parsed.data.serviceId), eq(queues.active, true)))
      .limit(1);
    if (!srvRow || !(await isApprovedOrg(srvRow.organizationId))) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const service = mapService(srvRow);
    if (service.bookingMode !== 'appointment') {
      res.status(400).json({ error: 'This service operates as a Live Queue.' });
      return;
    }

    const slots = await generateTimeSlots(service, parsed.data.date);
    const slot = slots.find((s) => s.timeSlot === parsed.data.timeSlot);
    if (!slot || slot.available <= 0) {
      res.status(409).json({ error: 'Selected time slot is full or unavailable. Choose another slot.' });
      return;
    }

    const aptId = makeId('apt');
    const referenceCode = `SQ-${service.prefix}${crypto.randomInt(100, 999)}`;
    const nowIso = new Date().toISOString();
    const [created] = await db
      .insert(appointments)
      .values({
        id: aptId,
        referenceCode,
        organizationId: service.organizationId,
        branchId: service.branchId,
        departmentId: service.departmentId,
        serviceId: service.id,
        customerId: user.id,
        customerName: user.name,
        customerPhone: user.phone || 'On file',
        date: parsed.data.date,
        timeSlot: parsed.data.timeSlot,
        status: 'confirmed',
        qrPayload: `SMARTQ:APT:${aptId}`,
        notes: parsed.data.notes?.trim() || null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();

    const appointment = mapAppointment(created);
    const note = await addNotification({
      userId: user.id,
      channel: 'email',
      title: `Appointment ${referenceCode} booked`,
      message: `${service.name} on ${appointment.date} at ${appointment.timeSlot}. Present your QR pass at check-in.`,
      relatedType: 'appointment',
      relatedId: appointment.id,
    });

    await addAudit({
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role as 'customer' | 'staff' | 'org_admin' | 'super_admin',
      organizationId: service.organizationId,
      action: 'appointment.booked',
      entityType: 'appointment',
      entityId: appointment.id,
      summary: `Booked ${referenceCode} for ${service.name} (${appointment.date} ${appointment.timeSlot}).`,
    });

    io.emit('appointment:updated', appointment);
    io.emit('notification:new', note);
    res.status(201).json({ appointment });
  })
);

const rescheduleSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeSlot: z.string().regex(/^\d{2}:\d{2}$/),
});

app.patch(
  '/api/appointments/:id/reschedule',
  requireAuth,
  asyncRoute(async (req, res) => {
    const parsed = rescheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid date and time slot.' });
      return;
    }
    const id = String(req.params.id);
    const [apt] = await db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
    if (!apt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    if (apt.customerId !== req.auth!.sub && req.auth!.role !== 'super_admin') {
      res.status(403).json({ error: 'You can only reschedule your own appointment.' });
      return;
    }
    if (!['confirmed', 'checked_in'].includes(apt.status)) {
      res.status(400).json({ error: 'This appointment cannot be rescheduled.' });
      return;
    }
    const [srvRow] = await db.select().from(queues).where(eq(queues.id, apt.serviceId)).limit(1);
    if (!srvRow) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const service = mapService(srvRow);
    if (parsed.data.date !== apt.date || parsed.data.timeSlot !== apt.timeSlot) {
      const slots = await generateTimeSlots(service, parsed.data.date);
      const target = slots.find((s) => s.timeSlot === parsed.data.timeSlot);
      if (!target || target.available <= 0) {
        res.status(409).json({ error: 'Target time slot is full or unavailable.' });
        return;
      }
    }

    const [updated] = await db
      .update(appointments)
      .set({
        date: parsed.data.date,
        timeSlot: parsed.data.timeSlot,
        status: 'confirmed',
        updatedAt: new Date().toISOString(),
      })
      .where(eq(appointments.id, id))
      .returning();

    const appointment = mapAppointment(updated);
    const note = await addNotification({
      userId: apt.customerId,
      channel: 'sms',
      title: `Appointment ${apt.referenceCode} rescheduled`,
      message: `Moved to ${appointment.date} at ${appointment.timeSlot} for ${service.name}.`,
      relatedType: 'appointment',
      relatedId: appointment.id,
    });

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: apt.organizationId,
      action: 'appointment.rescheduled',
      entityType: 'appointment',
      entityId: apt.id,
      summary: `Rescheduled ${apt.referenceCode} to ${appointment.date} ${appointment.timeSlot}.`,
    });

    io.emit('appointment:updated', appointment);
    io.emit('notification:new', note);
    res.json({ appointment });
  })
);

app.post(
  '/api/appointments/:id/cancel',
  requireAuth,
  asyncRoute(async (req, res) => {
    const id = String(req.params.id);
    const [apt] = await db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
    if (!apt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    if (apt.customerId !== req.auth!.sub && req.auth!.role !== 'super_admin') {
      res.status(403).json({ error: 'You can only cancel your own appointment.' });
      return;
    }
    if (apt.status === 'completed' || apt.status === 'cancelled') {
      res.status(400).json({ error: 'Appointment is already finalized.' });
      return;
    }
    const [updated] = await db
      .update(appointments)
      .set({ status: 'cancelled', updatedAt: new Date().toISOString() })
      .where(eq(appointments.id, id))
      .returning();
    const appointment = mapAppointment(updated);
    io.emit('appointment:updated', appointment);

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: apt.organizationId,
      action: 'appointment.cancelled',
      entityType: 'appointment',
      entityId: apt.id,
      summary: `Cancelled appointment ${apt.referenceCode}.`,
    });
    res.json({ appointment });
  })
);

// ---------- Staff Counter Console Routes ----------

app.get(
  '/api/staff/workspace',
  requireAuth,
  requireRole('staff', 'org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const requestedOrg = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined;
    const orgId = await resolveTargetOrgId(req.auth!, requestedOrg);
    if (!orgId) {
      res.status(403).json({ error: 'No organization assigned to this account.' });
      return;
    }
    const today = getTodayKey();
    const [[orgRow], approvedOrgRows, brRows, srvRows, tokRows, aptRows] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1),
      req.auth!.role === 'super_admin'
        ? db.select().from(organizations).where(eq(organizations.status, 'approved'))
        : db.select().from(organizations).where(eq(organizations.id, orgId)),
      db.select().from(branches).where(eq(branches.organizationId, orgId)),
      db.select().from(queues).where(eq(queues.organizationId, orgId)),
      db
        .select()
        .from(queueTickets)
        .where(and(eq(queueTickets.organizationId, orgId), eq(queueTickets.dateKey, today)))
        .orderBy(asc(queueTickets.sequenceNumber)),
      db
        .select()
        .from(appointments)
        .where(eq(appointments.organizationId, orgId))
        .orderBy(asc(appointments.date), asc(appointments.timeSlot)),
    ]);

    const services = srvRows.map(mapService);
    const tokens = tokRows.map(mapToken);
    const queueSummaries: Record<string, Awaited<ReturnType<typeof computeQueueSummary>>> = {};
    for (const s of services) {
      queueSummaries[s.id] = await computeQueueSummary(s, tokens);
    }

    res.json({
      organization: orgRow ? mapOrg(orgRow) : null,
      organizations: approvedOrgRows.map(mapOrg),
      branches: brRows,
      services,
      tokens,
      appointments: aptRows.map(mapAppointment),
      queueSummaries,
      today,
    });
  })
);

app.post(
  '/api/staff/services/:serviceId/call-next',
  requireAuth,
  requireRole('staff', 'org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const serviceId = String(req.params.serviceId);
    const [srvRow] = await db.select().from(queues).where(eq(queues.id, serviceId)).limit(1);
    if (!srvRow) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const service = mapService(srvRow);
    if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== service.organizationId) {
      res.status(403).json({ error: 'Forbidden for another organization.' });
      return;
    }
    const counter =
      typeof req.body?.counter === 'string' && req.body.counter.trim()
        ? req.body.counter.trim().slice(0, 40)
        : service.counters[0] || 'Counter 1';

    const next = await callNextWaitingToken(
      service.id,
      getTodayKey(),
      counter,
      req.auth!.sub,
      req.auth!.name
    );

    if (!next) {
      res.status(404).json({ error: 'No waiting tokens left in this queue.' });
      return;
    }

    const note = await addNotification({
      userId: next.customerId,
      channel: 'sms',
      title: `Now Calling ${next.tokenCode}`,
      message: `Please proceed to ${counter} for ${service.name}.`,
      relatedType: 'token',
      relatedId: next.id,
    });

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: service.organizationId,
      action: 'token.called',
      entityType: 'token',
      entityId: next.id,
      summary: `Called token ${next.tokenCode} to ${counter}.`,
    });

    await notifyApproachingCustomers(service);
    await broadcastQueueUpdate(service);
    io.emit('token:called', { token: next, serviceName: service.name });
    io.emit('notification:new', note);
    res.json({ token: next, summary: await computeQueueSummary(service) });
  })
);

const tokenActionSchema = z.object({
  action: z.enum(['recall', 'start', 'complete', 'skip', 'no_show', 'check_in']),
  counter: z.string().max(40).optional(),
});

app.post(
  '/api/staff/tokens/:id/action',
  requireAuth,
  requireRole('staff', 'org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = tokenActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid token action.' });
      return;
    }
    const id = String(req.params.id);
    const [existing] = await db.select().from(queueTickets).where(eq(queueTickets.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Token not found.' });
      return;
    }
    if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== existing.organizationId) {
      res.status(403).json({ error: 'Forbidden for another organization.' });
      return;
    }
    const [srvRow] = await db.select().from(queues).where(eq(queues.id, existing.serviceId)).limit(1);
    const service = srvRow ? mapService(srvRow) : null;
    const counter = parsed.data.counter?.trim() || existing.counter || service?.counters[0] || 'Counter 1';
    const nowIso = new Date().toISOString();

    const patch: Partial<typeof queueTickets.$inferInsert> = {
      servedByStaffId: req.auth!.sub,
      servedByStaffName: req.auth!.name,
    };

    switch (parsed.data.action) {
      case 'recall':
        patch.status = 'called';
        patch.counter = counter;
        patch.calledAt = nowIso;
        break;
      case 'start':
        patch.status = 'serving';
        patch.checkedIn = true;
        patch.counter = counter;
        patch.serviceStartedAt = nowIso;
        break;
      case 'complete':
        patch.status = 'completed';
        patch.completedAt = nowIso;
        if (!existing.serviceStartedAt) patch.serviceStartedAt = nowIso;
        break;
      case 'skip':
        patch.status = 'skipped';
        break;
      case 'no_show':
        patch.status = 'no_show';
        break;
      case 'check_in':
        patch.checkedIn = true;
        break;
    }

    const [updated] = await db
      .update(queueTickets)
      .set(patch)
      .where(eq(queueTickets.id, id))
      .returning();

    const plainToken = mapToken(updated);
    if (parsed.data.action === 'recall') {
      const note = await addNotification({
        userId: plainToken.customerId,
        channel: 'sms',
        title: `Recall: Token ${plainToken.tokenCode}`,
        message: `Please proceed immediately to ${counter}.`,
        relatedType: 'token',
        relatedId: plainToken.id,
      });
      io.emit('notification:new', note);
      io.emit('token:called', { token: plainToken, serviceName: service?.name || '' });
    }

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: plainToken.organizationId,
      action: `token.${parsed.data.action}`,
      entityType: 'token',
      entityId: plainToken.id,
      summary: `Token ${plainToken.tokenCode} marked ${parsed.data.action.replace('_', ' ')} at ${counter}.`,
    });

    if (service) await broadcastQueueUpdate(service);
    res.json({ token: plainToken, summary: service ? await computeQueueSummary(service) : null });
  })
);

const walkInSchema = z.object({
  serviceId: z.string().min(1),
  customerName: z.string().min(2).max(80),
  customerPhone: z.string().min(7).max(20).optional(),
});

app.post(
  '/api/staff/walk-in',
  requireAuth,
  requireRole('staff', 'org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = walkInSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide service and customer name.' });
      return;
    }
    const [srvRow] = await db.select().from(queues).where(eq(queues.id, parsed.data.serviceId)).limit(1);
    if (!srvRow) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const service = mapService(srvRow);
    if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== service.organizationId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const seq = await reserveNextTokenNumber(service.id);
    if (seq === null) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const tokId = makeId('tok');
    const tokenCode = `${service.prefix}-${String(seq).padStart(3, '0')}`;
    const [created] = await db
      .insert(queueTickets)
      .values({
        id: tokId,
        tokenCode,
        sequenceNumber: seq,
        organizationId: service.organizationId,
        branchId: service.branchId,
        departmentId: service.departmentId,
        serviceId: service.id,
        customerId: 'walk_in_guest',
        customerName: parsed.data.customerName.trim(),
        customerPhone: parsed.data.customerPhone ? normalizePhone(parsed.data.customerPhone) : 'Walk-in',
        status: 'waiting',
        source: 'walk_in',
        checkedIn: true,
        qrPayload: `SMARTQ:TOK:${tokId}`,
        joinedAt: new Date().toISOString(),
        dateKey: getTodayKey(),
      })
      .returning();

    const token = mapToken(created);
    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: service.organizationId,
      action: 'token.walk_in',
      entityType: 'token',
      entityId: token.id,
      summary: `Issued walk-in token ${tokenCode} for ${token.customerName}.`,
    });
    await broadcastQueueUpdate(service);
    res.status(201).json({ token, summary: await computeQueueSummary(service) });
  })
);

const apptActionSchema = z.object({
  action: z.enum(['check_in', 'start', 'complete', 'no_show', 'cancel']),
  counter: z.string().max(40).optional(),
});

app.post(
  '/api/staff/appointments/:id/action',
  requireAuth,
  requireRole('staff', 'org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = apptActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid appointment action.' });
      return;
    }
    const id = String(req.params.id);
    const [apt] = await db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
    if (!apt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== apt.organizationId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const map: Record<string, string> = {
      check_in: 'checked_in',
      start: 'serving',
      complete: 'completed',
      no_show: 'no_show',
      cancel: 'cancelled',
    };
    const [updated] = await db
      .update(appointments)
      .set({
        status: map[parsed.data.action],
        counter: parsed.data.counter?.trim() || apt.counter,
        servedByStaffId: req.auth!.sub,
        servedByStaffName: req.auth!.name,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(appointments.id, id))
      .returning();

    const appointment = mapAppointment(updated);
    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: apt.organizationId,
      action: `appointment.${parsed.data.action}`,
      entityType: 'appointment',
      entityId: apt.id,
      summary: `Appointment ${apt.referenceCode} marked ${appointment.status.replace('_', ' ')}.`,
    });

    io.emit('appointment:updated', appointment);
    res.json({ appointment });
  })
);

app.post(
  '/api/staff/qr-checkin',
  requireAuth,
  requireRole('staff', 'org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const code = String(req.body?.code || '').trim();
    if (!code) {
      res.status(400).json({ error: 'Enter or scan a SmartQ QR payload, token code, or appointment reference.' });
      return;
    }
    const upper = code.toUpperCase();

    const [token] = await db
      .select()
      .from(queueTickets)
      .where(
        or(
          eq(queueTickets.qrPayload, code),
          eq(queueTickets.qrPayload, upper),
          eq(queueTickets.tokenCode, upper),
          eq(queueTickets.id, code)
        )
      )
      .limit(1);

    if (token) {
      if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== token.organizationId) {
        res.status(403).json({ error: 'This pass belongs to a different organization.' });
        return;
      }
      const [updated] = await db
        .update(queueTickets)
        .set({ checkedIn: true })
        .where(eq(queueTickets.id, token.id))
        .returning();
      const [srvRow] = await db.select().from(queues).where(eq(queues.id, token.serviceId)).limit(1);
      if (srvRow) await broadcastQueueUpdate(mapService(srvRow));
      await addAudit({
        actorId: req.auth!.sub,
        actorName: req.auth!.name,
        actorRole: req.auth!.role,
        organizationId: token.organizationId,
        action: 'qr.checked_in',
        entityType: 'token',
        entityId: token.id,
        summary: `QR checked in token ${token.tokenCode} (${token.customerName}).`,
      });
      res.json({ type: 'token', record: mapToken(updated) });
      return;
    }

    const [apt] = await db
      .select()
      .from(appointments)
      .where(
        or(
          eq(appointments.qrPayload, code),
          eq(appointments.qrPayload, upper),
          eq(appointments.referenceCode, upper),
          eq(appointments.id, code)
        )
      )
      .limit(1);

    if (apt) {
      if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== apt.organizationId) {
        res.status(403).json({ error: 'This appointment belongs to a different organization.' });
        return;
      }
      const [updated] = await db
        .update(appointments)
        .set({ status: 'checked_in', updatedAt: new Date().toISOString() })
        .where(eq(appointments.id, apt.id))
        .returning();
      const appointment = mapAppointment(updated);
      io.emit('appointment:updated', appointment);
      await addAudit({
        actorId: req.auth!.sub,
        actorName: req.auth!.name,
        actorRole: req.auth!.role,
        organizationId: apt.organizationId,
        action: 'qr.checked_in',
        entityType: 'appointment',
        entityId: apt.id,
        summary: `QR checked in appointment ${apt.referenceCode} (${apt.customerName}).`,
      });
      res.json({ type: 'appointment', record: appointment });
      return;
    }

    res.status(404).json({ error: 'No matching queue token or appointment found for that QR code.' });
  })
);

// ---------- Organization Admin Routes ----------

app.get(
  '/api/org-admin/overview',
  requireAuth,
  requireRole('org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const requestedOrg = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined;
    const orgId = await resolveTargetOrgId(req.auth!, requestedOrg);
    if (!orgId) {
      res.status(403).json({ error: 'No organization assigned.' });
      return;
    }
    const [[orgRow], allOrgRows, brRows, depRows, srvRows, staffRows, analytics, auditList] =
      await Promise.all([
        db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1),
        req.auth!.role === 'super_admin'
          ? db.select().from(organizations)
          : db.select().from(organizations).where(eq(organizations.id, orgId)),
        db.select().from(branches).where(eq(branches.organizationId, orgId)),
        db.select().from(departments).where(eq(departments.organizationId, orgId)),
        db.select().from(queues).where(eq(queues.organizationId, orgId)),
        db
          .select()
          .from(users)
          .where(and(eq(users.organizationId, orgId), inArray(users.role, ['staff', 'org_admin']))),
        buildAnalytics(orgId),
        getRecentAuditLogs(orgId, 60),
      ]);

    res.json({
      organization: orgRow ? mapOrg(orgRow) : null,
      organizations: allOrgRows.map(mapOrg),
      branches: brRows,
      departments: depRows,
      services: srvRows.map(mapService),
      staff: staffRows.map((r) => toSafeUser(mapUser(r))),
      analytics,
      auditLogs: auditList,
    });
  })
);

const branchSchema = z.object({
  organizationId: z.string().optional(),
  name: z.string().min(2).max(80),
  address: z.string().min(4).max(160),
  phone: z.string().min(7).max(20),
  hours: z.string().min(3).max(40),
});

app.post(
  '/api/org-admin/branches',
  requireAuth,
  requireRole('org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = branchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Fill in branch name, address, phone, and hours.' });
      return;
    }
    const orgId = await resolveTargetOrgId(req.auth!, parsed.data.organizationId);
    if (!orgId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const codeSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const [branch] = await db
      .insert(branches)
      .values({
        id: makeId('br'),
        organizationId: orgId,
        name: parsed.data.name.trim(),
        address: parsed.data.address.trim(),
        phone: normalizePhone(parsed.data.phone),
        hours: parsed.data.hours.trim(),
        qrVenueCode: `SQ-${slugify(parsed.data.name).slice(0, 6).toUpperCase() || 'LOC'}-${codeSuffix}`,
        active: true,
        createdAt: new Date().toISOString(),
      })
      .returning();

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: orgId,
      action: 'branch.created',
      entityType: 'branch',
      entityId: branch.id,
      summary: `Created branch ${branch.name} (${branch.qrVenueCode}).`,
    });
    broadcastCatalogUpdate(orgId);
    res.status(201).json({ branch });
  })
);

const departmentSchema = z.object({
  organizationId: z.string().optional(),
  branchId: z.string().min(1),
  name: z.string().min(2).max(80),
  description: z.string().max(200).default(''),
});

app.post(
  '/api/org-admin/departments',
  requireAuth,
  requireRole('org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = departmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide branch and department name.' });
      return;
    }
    const orgId = await resolveTargetOrgId(req.auth!, parsed.data.organizationId);
    if (!orgId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const [branch] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, parsed.data.branchId), eq(branches.organizationId, orgId)))
      .limit(1);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found in this organization.' });
      return;
    }
    const [department] = await db
      .insert(departments)
      .values({
        id: makeId('dep'),
        organizationId: orgId,
        branchId: branch.id,
        name: parsed.data.name.trim(),
        description: parsed.data.description.trim(),
        createdAt: new Date().toISOString(),
      })
      .returning();

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: orgId,
      action: 'department.created',
      entityType: 'department',
      entityId: department.id,
      summary: `Created department ${department.name} at ${branch.name}.`,
    });
    broadcastCatalogUpdate(orgId);
    res.status(201).json({ department });
  })
);

const serviceSchema = z.object({
  organizationId: z.string().optional(),
  branchId: z.string().min(1),
  departmentId: z.string().min(1),
  name: z.string().min(2).max(80),
  description: z.string().max(240).default(''),
  prefix: z.string().min(1).max(3).transform((v) => v.toUpperCase()),
  bookingMode: z.enum(['queue', 'appointment']),
  avgDurationMin: z.coerce.number().int().min(1).max(240),
  dailyCapacity: z.coerce.number().int().min(1).max(1000),
  slotDurationMin: z.coerce.number().int().min(10).max(180).default(30),
  slotCapacity: z.coerce.number().int().min(1).max(50).default(2),
  openTime: z.string().regex(/^\d{2}:\d{2}$/).default('09:00'),
  closeTime: z.string().regex(/^\d{2}:\d{2}$/).default('17:00'),
  counters: z.array(z.string().min(1).max(30)).min(1).max(12),
});

app.post(
  '/api/org-admin/services',
  requireAuth,
  requireRole('org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = serviceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check service fields, prefix, booking mode, and counters.' });
      return;
    }
    const orgId = await resolveTargetOrgId(req.auth!, parsed.data.organizationId);
    if (!orgId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const [[branch], [dep]] = await Promise.all([
      db
        .select()
        .from(branches)
        .where(and(eq(branches.id, parsed.data.branchId), eq(branches.organizationId, orgId)))
        .limit(1),
      db
        .select()
        .from(departments)
        .where(and(eq(departments.id, parsed.data.departmentId), eq(departments.organizationId, orgId)))
        .limit(1),
    ]);
    if (!branch || !dep) {
      res.status(404).json({ error: 'Branch or department not found.' });
      return;
    }
    const [created] = await db
      .insert(queues)
      .values({
        id: makeId('srv'),
        organizationId: orgId,
        branchId: branch.id,
        departmentId: dep.id,
        name: parsed.data.name.trim(),
        description: parsed.data.description.trim(),
        prefix: parsed.data.prefix,
        bookingMode: parsed.data.bookingMode,
        avgDurationMin: parsed.data.avgDurationMin,
        dailyCapacity: parsed.data.dailyCapacity,
        slotDurationMin: parsed.data.slotDurationMin,
        slotCapacity: parsed.data.slotCapacity,
        openTime: parsed.data.openTime,
        closeTime: parsed.data.closeTime,
        counters: parsed.data.counters,
        active: true,
        nextTokenNumber: 1,
        createdAt: new Date().toISOString(),
      })
      .returning();

    const service = mapService(created);
    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: orgId,
      action: 'service.created',
      entityType: 'service',
      entityId: service.id,
      summary: `Added ${service.bookingMode === 'queue' ? 'Live Queue' : 'Appointment'} service "${service.name}".`,
    });
    broadcastCatalogUpdate(orgId);
    res.status(201).json({ service });
  })
);

app.patch(
  '/api/org-admin/services/:id',
  requireAuth,
  requireRole('org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const id = String(req.params.id);
    const [existing] = await db.select().from(queues).where(eq(queues.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== existing.organizationId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const patch: Partial<typeof queues.$inferInsert> = {};
    if (typeof req.body?.active === 'boolean') patch.active = req.body.active;
    if (
      typeof req.body?.dailyCapacity === 'number' &&
      req.body.dailyCapacity >= 1 &&
      req.body.dailyCapacity <= 1000
    ) {
      patch.dailyCapacity = req.body.dailyCapacity;
    }
    if (
      typeof req.body?.avgDurationMin === 'number' &&
      req.body.avgDurationMin >= 1 &&
      req.body.avgDurationMin <= 240
    ) {
      patch.avgDurationMin = req.body.avgDurationMin;
    }
    const [updated] =
      Object.keys(patch).length > 0
        ? await db.update(queues).set(patch).where(eq(queues.id, id)).returning()
        : [existing];
    broadcastCatalogUpdate(existing.organizationId);
    res.json({ service: mapService(updated) });
  })
);

const createStaffSchema = z.object({
  organizationId: z.string().optional(),
  branchId: z.string().optional(),
  name: z.string().min(2).max(80),
  email: z.string().email().max(120),
  password: z.string().min(8).max(128),
  role: z.enum(['staff', 'org_admin']).default('staff'),
  assignedCounter: z.string().max(40).optional(),
});

app.post(
  '/api/org-admin/staff',
  requireAuth,
  requireRole('org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = createStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide staff name, email, and password (min 8 characters).' });
      return;
    }
    const orgId = await resolveTargetOrgId(req.auth!, parsed.data.organizationId);
    if (!orgId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }
    const [created] = await db
      .insert(users)
      .values({
        id: makeId('usr_st'),
        name: parsed.data.name.trim(),
        role: parsed.data.role,
        email,
        passwordHash: hashPassword(parsed.data.password),
        organizationId: orgId,
        branchId: parsed.data.branchId || null,
        assignedCounter: parsed.data.assignedCounter?.trim() || 'Counter 1',
        active: true,
        createdAt: new Date().toISOString(),
      })
      .returning();

    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: req.auth!.role,
      organizationId: orgId,
      action: 'staff.created',
      entityType: 'staff',
      entityId: created.id,
      summary: `Added ${created.role} account for ${created.name} (${email}).`,
    });
    res.status(201).json({ staff: toSafeUser(mapUser(created)) });
  })
);

app.patch(
  '/api/org-admin/staff/:id',
  requireAuth,
  requireRole('org_admin', 'super_admin'),
  asyncRoute(async (req, res) => {
    const id = String(req.params.id);
    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, id), inArray(users.role, ['staff', 'org_admin'])))
      .limit(1);
    if (!user) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    if (req.auth!.role !== 'super_admin' && req.auth!.organizationId !== user.organizationId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const [updated] =
      typeof req.body?.active === 'boolean'
        ? await db
            .update(users)
            .set({ active: req.body.active })
            .where(eq(users.id, id))
            .returning()
        : [user];
    res.json({ staff: toSafeUser(mapUser(updated)) });
  })
);

// ---------- Super Admin Platform Oversight ----------

app.get(
  '/api/super-admin/overview',
  requireAuth,
  requireRole('super_admin'),
  asyncRoute(async (_req, res) => {
    const [rawOrgs, brRows, srvRows, staffRows, activeTokRows, analytics, auditList] = await Promise.all([
      db.select().from(organizations).orderBy(desc(organizations.createdAt)),
      db.select({ organizationId: branches.organizationId }).from(branches),
      db.select({ organizationId: queues.organizationId }).from(queues),
      db
        .select({ organizationId: users.organizationId })
        .from(users)
        .where(inArray(users.role, ['staff', 'org_admin'])),
      db
        .select({ organizationId: queueTickets.organizationId })
        .from(queueTickets)
        .where(inArray(queueTickets.status, ['waiting', 'called', 'serving'])),
      buildAnalytics(),
      getRecentAuditLogs(undefined, 100),
    ]);

    const orgList = rawOrgs.map((r) => {
      const org = mapOrg(r);
      return {
        ...org,
        branchCount: brRows.filter((b) => b.organizationId === org.id).length,
        serviceCount: srvRows.filter((s) => s.organizationId === org.id).length,
        staffCount: staffRows.filter((u) => u.organizationId === org.id).length,
        activeTokens: activeTokRows.filter((t) => t.organizationId === org.id).length,
      };
    });

    res.json({ organizations: orgList, analytics, auditLogs: auditList });
  })
);

const orgStatusSchema = z.object({
  status: z.enum(['approved', 'rejected', 'suspended', 'pending']),
  rejectionReason: z.string().max(240).optional(),
});

app.post(
  '/api/super-admin/organizations/:id/status',
  requireAuth,
  requireRole('super_admin'),
  asyncRoute(async (req, res) => {
    const parsed = orgStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status update.' });
      return;
    }
    const id = String(req.params.id);
    const [existing] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    const patch: Partial<typeof organizations.$inferInsert> = {
      status: parsed.data.status,
    };
    if (parsed.data.status === 'approved') {
      patch.approvedAt = new Date().toISOString();
      patch.rejectionReason = null;
    } else if (parsed.data.rejectionReason) {
      patch.rejectionReason = parsed.data.rejectionReason.trim();
    }
    const [updated] = await db
      .update(organizations)
      .set(patch)
      .where(eq(organizations.id, id))
      .returning();

    const org = mapOrg(updated);
    await addAudit({
      actorId: req.auth!.sub,
      actorName: req.auth!.name,
      actorRole: 'super_admin',
      organizationId: org.id,
      action: `organization.${org.status}`,
      entityType: 'organization',
      entityId: org.id,
      summary: `Set ${org.name} status to ${org.status}.`,
    });

    io.emit('org:updated', { organizationId: org.id, status: org.status });
    broadcastCatalogUpdate(org.id);
    res.json({ organization: org });
  })
);

// Unknown /api route handler
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function start() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SmartQ server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start SmartQ server:', err);
  process.exit(1);
});
