import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    firebaseUid: text('firebase_uid').unique(),
    name: text('name').notNull(),
    role: text('role').notNull(), // 'customer' | 'staff' | 'org_admin' | 'super_admin'
    phone: text('phone'),
    email: text('email'),
    passwordHash: text('password_hash'),
    organizationId: text('organization_id'),
    branchId: text('branch_id'),
    assignedCounter: text('assigned_counter'),
    assignedServiceIds: jsonb('assigned_service_ids').$type<string[]>(),
    active: boolean('active').notNull().default(true),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('users_role_idx').on(table.role),
    index('users_email_idx').on(table.email),
    index('users_phone_idx').on(table.phone),
    index('users_org_idx').on(table.organizationId),
  ]
);

export const organizations = pgTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    category: text('category').notNull(), // 'Clinic' | 'Bank' | 'Salon' | 'Government'
    description: text('description').notNull(),
    city: text('city').notNull(),
    contactEmail: text('contact_email').notNull(),
    contactPhone: text('contact_phone').notNull(),
    imageUrl: text('image_url').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected' | 'suspended'
    rejectionReason: text('rejection_reason'),
    createdAt: text('created_at').notNull(),
    approvedAt: text('approved_at'),
  },
  (table) => [
    index('organizations_status_idx').on(table.status),
    index('organizations_category_idx').on(table.category),
  ]
);

export const branches = pgTable(
  'branches',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    address: text('address').notNull(),
    phone: text('phone').notNull(),
    hours: text('hours').notNull(),
    qrVenueCode: text('qr_venue_code').notNull().unique(),
    active: boolean('active').notNull().default(true),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('branches_org_idx').on(table.organizationId)]
);

export const departments = pgTable(
  'departments',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: text('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('departments_org_idx').on(table.organizationId),
    index('departments_branch_idx').on(table.branchId),
  ]
);

export const queues = pgTable(
  'queues',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: text('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    prefix: text('prefix').notNull(),
    bookingMode: text('booking_mode').notNull(), // 'queue' | 'appointment'
    avgDurationMin: integer('avg_duration_min').notNull(),
    dailyCapacity: integer('daily_capacity').notNull(),
    slotDurationMin: integer('slot_duration_min').notNull().default(30),
    slotCapacity: integer('slot_capacity').notNull().default(2),
    openTime: text('open_time').notNull().default('09:00'),
    closeTime: text('close_time').notNull().default('17:00'),
    counters: jsonb('counters').$type<string[]>().notNull().default(['Counter 1']),
    active: boolean('active').notNull().default(true),
    nextTokenNumber: integer('next_token_number').notNull().default(1),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('queues_org_idx').on(table.organizationId),
    index('queues_branch_idx').on(table.branchId),
    index('queues_mode_idx').on(table.bookingMode),
  ]
);

export const queueTickets = pgTable(
  'queue_tickets',
  {
    id: text('id').primaryKey(),
    tokenCode: text('token_code').notNull(),
    sequenceNumber: integer('sequence_number').notNull(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: text('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'cascade' }),
    serviceId: text('service_id')
      .notNull()
      .references(() => queues.id, { onDelete: 'cascade' }),
    customerId: text('customer_id').notNull(),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull(),
    status: text('status').notNull(), // 'waiting' | 'called' | 'serving' | 'completed' | 'skipped' | 'no_show' | 'cancelled'
    source: text('source').notNull(), // 'remote' | 'qr_venue' | 'walk_in'
    counter: text('counter'),
    servedByStaffId: text('served_by_staff_id'),
    servedByStaffName: text('served_by_staff_name'),
    checkedIn: boolean('checked_in').notNull().default(false),
    qrPayload: text('qr_payload').notNull().unique(),
    notes: text('notes'),
    joinedAt: text('joined_at').notNull(),
    calledAt: text('called_at'),
    serviceStartedAt: text('service_started_at'),
    completedAt: text('completed_at'),
    dateKey: text('date_key').notNull(),
  },
  (table) => [
    index('tickets_service_date_status_idx').on(
      table.serviceId,
      table.dateKey,
      table.status,
      table.sequenceNumber
    ),
    index('tickets_org_date_idx').on(table.organizationId, table.dateKey),
    index('tickets_customer_idx').on(table.customerId),
    index('tickets_code_idx').on(table.tokenCode),
  ]
);

export const appointments = pgTable(
  'appointments',
  {
    id: text('id').primaryKey(),
    referenceCode: text('reference_code').notNull(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: text('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'cascade' }),
    serviceId: text('service_id')
      .notNull()
      .references(() => queues.id, { onDelete: 'cascade' }),
    customerId: text('customer_id').notNull(),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull(),
    date: text('date').notNull(),
    timeSlot: text('time_slot').notNull(),
    status: text('status').notNull(), // 'confirmed' | 'checked_in' | 'serving' | 'completed' | 'cancelled' | 'no_show'
    counter: text('counter'),
    servedByStaffId: text('served_by_staff_id'),
    servedByStaffName: text('served_by_staff_name'),
    qrPayload: text('qr_payload').notNull().unique(),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('appointments_service_date_slot_idx').on(
      table.serviceId,
      table.date,
      table.timeSlot
    ),
    index('appointments_org_idx').on(table.organizationId),
    index('appointments_customer_idx').on(table.customerId),
    index('appointments_ref_idx').on(table.referenceCode),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    channel: text('channel').notNull(), // 'sms' | 'email' | 'in_app'
    title: text('title').notNull(),
    message: text('message').notNull(),
    read: boolean('read').notNull().default(false),
    relatedType: text('related_type'),
    relatedId: text('related_id'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('notifications_user_idx').on(table.userId)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id').notNull(),
    actorName: text('actor_name').notNull(),
    actorRole: text('actor_role').notNull(),
    organizationId: text('organization_id'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    summary: text('summary').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('audit_logs_org_idx').on(table.organizationId),
    index('audit_logs_created_idx').on(table.createdAt),
  ]
);

export const organizationsRelations = relations(organizations, ({ many }) => ({
  branches: many(branches),
  departments: many(departments),
  queues: many(queues),
}));

export const branchesRelations = relations(branches, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [branches.organizationId],
    references: [organizations.id],
  }),
  departments: many(departments),
  queues: many(queues),
}));
