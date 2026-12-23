let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (memoryToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }

  const res = await fetch(path, { ...options, headers });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status);
  }
  return data as T;
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'waiting': return 'Waiting';
    case 'called': return 'Called';
    case 'serving': return 'Serving';
    case 'completed': return 'Completed';
    case 'skipped': return 'Skipped';
    case 'no_show': return 'No-Show';
    case 'cancelled': return 'Cancelled';
    case 'confirmed': return 'Confirmed';
    case 'checked_in': return 'Checked In';
    case 'pending': return 'Pending Review';
    case 'approved': return 'Approved';
    case 'rejected': return 'Rejected';
    case 'suspended': return 'Suspended';
    default: return status;
  }
}

export function statusColorClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'completed':
    case 'serving':
    case 'confirmed':
    case 'checked_in':
      return 'text-emerald-700';
    case 'waiting':
    case 'called':
    case 'pending':
    case 'skipped':
      return 'text-amber-700';
    case 'rejected':
    case 'suspended':
    case 'no_show':
    case 'cancelled':
      return 'text-red-700';
    default:
      return 'text-slate-600';
  }
}
