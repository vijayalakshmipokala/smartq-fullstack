export type UserRole = 'customer' | 'staff' | 'org_admin' | 'super_admin';

export type OrganizationCategory = 'Clinic' | 'Bank' | 'Salon' | 'Government';
export type OrganizationStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type BookingMode = 'queue' | 'appointment';

export type TokenStatus =
  | 'waiting'
  | 'called'
  | 'serving'
  | 'completed'
  | 'skipped'
  | 'no_show'
  | 'cancelled';

export type AppointmentStatus =
  | 'confirmed'
  | 'checked_in'
  | 'serving'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export interface User {
  id: string;
  name: string;
  role: UserRole;
  phone?: string;
  email?: string;
  passwordHash?: string;
  organizationId?: string;
  branchId?: string;
  assignedCounter?: string;
  assignedServiceIds?: string[];
  active: boolean;
  createdAt: string;
}

export interface SafeUser {
  id: string;
  name: string;
  role: UserRole;
  phone?: string;
  email?: string;
  organizationId?: string;
  branchId?: string;
  assignedCounter?: string;
  assignedServiceIds?: string[];
  active: boolean;
  createdAt: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  category: OrganizationCategory;
  description: string;
  city: string;
  contactEmail: string;
  contactPhone: string;
  imageUrl: string;
  status: OrganizationStatus;
  rejectionReason?: string;
  createdAt: string;
  approvedAt?: string;
}

export interface Branch {
  id: string;
  organizationId: string;
  name: string;
  address: string;
  phone: string;
  hours: string;
  qrVenueCode: string;
  active: boolean;
  createdAt: string;
}

export interface Department {
  id: string;
  organizationId: string;
  branchId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface Service {
  id: string;
  organizationId: string;
  branchId: string;
  departmentId: string;
  name: string;
  description: string;
  prefix: string;
  bookingMode: BookingMode;
  avgDurationMin: number;
  dailyCapacity: number;
  slotDurationMin: number;
  slotCapacity: number;
  openTime: string; // HH:MM
  closeTime: string; // HH:MM
  counters: string[];
  active: boolean;
  nextTokenNumber: number;
  createdAt: string;
}

export interface QueueToken {
  id: string;
  tokenCode: string;
  sequenceNumber: number;
  organizationId: string;
  branchId: string;
  departmentId: string;
  serviceId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  status: TokenStatus;
  source: 'remote' | 'qr_venue' | 'walk_in';
  counter?: string;
  servedByStaffId?: string;
  servedByStaffName?: string;
  checkedIn: boolean;
  qrPayload: string;
  notes?: string;
  joinedAt: string;
  calledAt?: string;
  serviceStartedAt?: string;
  completedAt?: string;
  dateKey: string; // YYYY-MM-DD
}

export interface Appointment {
  id: string;
  referenceCode: string;
  organizationId: string;
  branchId: string;
  departmentId: string;
  serviceId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  date: string; // YYYY-MM-DD
  timeSlot: string; // HH:MM
  status: AppointmentStatus;
  counter?: string;
  servedByStaffId?: string;
  servedByStaffName?: string;
  qrPayload: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  channel: 'sms' | 'email' | 'in_app';
  title: string;
  message: string;
  read: boolean;
  relatedType?: 'token' | 'appointment' | 'organization';
  relatedId?: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  organizationId?: string;
  action: string;
  entityType: 'organization' | 'branch' | 'department' | 'service' | 'staff' | 'token' | 'appointment' | 'auth';
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface DatabaseSchema {
  users: User[];
  organizations: Organization[];
  branches: Branch[];
  departments: Department[];
  services: Service[];
  tokens: QueueToken[];
  appointments: Appointment[];
  notifications: NotificationRecord[];
  auditLogs: AuditLog[];
}
