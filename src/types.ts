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

export interface SafeUser {
  id: string;
  name: string;
  role: UserRole;
  phone?: string;
  email?: string;
  organizationId?: string;
  branchId?: string;
  assignedCounter?: string;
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
  branchCount?: number;
  serviceCount?: number;
  staffCount?: number;
  activeTokens?: number;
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
  openTime: string;
  closeTime: string;
  counters: string[];
  active: boolean;
  nextTokenNumber: number;
  createdAt: string;
}

export interface QueueSummary {
  serviceId: string;
  nowServingToken: string | null;
  nowServingCounter: string | null;
  nowServingStatus: TokenStatus | null;
  waitingCount: number;
  calledCount: number;
  servingCount: number;
  skippedCount: number;
  completedCount: number;
  todayIssued: number;
  dailyCapacity: number;
  remainingCapacity: number;
  estimatedWaitMin: number;
  nextTokens: Array<{ tokenCode: string; status: TokenStatus; checkedIn: boolean }>;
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
  dateKey: string;
  aheadCount?: number;
  estimatedWaitMin?: number;
  queueSummary?: QueueSummary | null;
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
  date: string;
  timeSlot: string;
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
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface TimeSlot {
  timeSlot: string;
  booked: number;
  capacity: number;
  available: number;
}

export interface BootstrapPayload {
  today: string;
  hasSuperAdmin: boolean;
  envSuperAdminConfigured: boolean;
  organizations: Organization[];
  branches: Branch[];
  departments: Department[];
  services: Service[];
  queueSummaries: Record<string, QueueSummary>;
  stats: {
    approvedOrganizations: number;
    totalServices: number;
    activeTokens: number;
    completedToday: number;
  };
}

export interface AnalyticsPayload {
  totalTokens: number;
  totalAppointments: number;
  avgWaitMin: number;
  avgServiceMin: number;
  tokenStatusCounts: Record<TokenStatus, number>;
  appointmentStatusCounts: Record<AppointmentStatus, number>;
  sourceBreakdown: Array<{ source: string; count: number }>;
  serviceBreakdown: Array<{
    serviceId: string;
    name: string;
    mode: BookingMode;
    totalVolume: number;
    completed: number;
    active: number;
    noShows: number;
  }>;
  orgBreakdown?: Array<{
    organizationId: string;
    name: string;
    category: OrganizationCategory;
    status: OrganizationStatus;
    tokens: number;
    appointments: number;
    activeQueues: number;
  }>;
}
