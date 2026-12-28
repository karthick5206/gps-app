import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JobCustomerDto, JobDetailDto, JobListDto, JobPlanDto, JobPlanEvery, StaffExpenseDto, JobSettingsDto, JobStaffDto, JobStatus, JobTypeDto } from '@veetracer/shared';
import { api, type QueryParams } from '@/lib/api';

/** Every field-jobs query starts with this key, so one invalidation refreshes the page. */
export const JOBS_KEY = 'field-jobs';

export interface JobFilters {
  from: string;
  to: string;
  status?: string;
  assigneeId?: string | null;
  customerId?: string | null;
  typeId?: string | null;
  q?: string;
}

export function useJobs(f: JobFilters) {
  return useQuery({
    queryKey: [JOBS_KEY, 'list', f],
    queryFn: ({ signal }) => api.get<JobListDto>('/jobs', { ...f, pageSize: 500 } as QueryParams, signal),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });
}

export function useJob(id: string | null) {
  return useQuery({
    queryKey: [JOBS_KEY, 'job', id],
    queryFn: ({ signal }) => api.get<JobDetailDto>(`/jobs/${id}`, undefined, signal),
    enabled: !!id,
    refetchInterval: 30_000,
  });
}

export function useJobTypes() {
  return useQuery({ queryKey: [JOBS_KEY, 'types'], queryFn: ({ signal }) => api.get<JobTypeDto[]>('/jobs/types', undefined, signal), staleTime: 60_000 });
}

export function useJobCustomers(q = '', all = false) {
  return useQuery({ queryKey: [JOBS_KEY, 'customers', q, all], queryFn: ({ signal }) => api.get<JobCustomerDto[]>('/jobs/customers', { q, all: all ? '1' : undefined }, signal), staleTime: 30_000, placeholderData: (prev) => prev });
}

export function useJobStaff(near?: { lat: number; lng: number } | null) {
  return useQuery({
    queryKey: [JOBS_KEY, 'staff', near?.lat ?? null, near?.lng ?? null],
    queryFn: ({ signal }) => api.get<JobStaffDto[]>('/jobs/staff', near ? { lat: near.lat, lng: near.lng } : undefined, signal),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useJobSettings() {
  return useQuery({ queryKey: [JOBS_KEY, 'settings'], queryFn: ({ signal }) => api.get<JobSettingsDto>('/jobs/settings', undefined, signal) });
}

export type JobSummaryRow = { objectId: string | null; name: string; total: number; completed: number; failed: number; open: number; late: number; avgOnSiteMin: number | null; travelKm: number; avgRating: number | null; onTimePct: number | null; donePct: number | null; perDay: number | null; away: number; tooFast: number; collected: number; orders: number };

export function useJobSummary(from: string, to: string) {
  return useQuery({ queryKey: [JOBS_KEY, 'summary', from, to], queryFn: ({ signal }) => api.get<{ rows: JobSummaryRow[] }>('/jobs/summary', { from, to }, signal) });
}

/** Any change: refreshes every field-jobs query. */
export function useJobsMutation<TVars, TResult = unknown>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: [JOBS_KEY] }) });
}

export const jobsApi = {
  create: (b: unknown) => api.post<JobDetailDto>('/jobs', b),
  update: (id: string, b: unknown) => api.put<JobDetailDto>(`/jobs/${id}`, b),
  status: (id: string, status: JobStatus, note?: string) => api.put<JobDetailDto>(`/jobs/${id}/status`, { status, note }),
  remove: (id: string) => api.delete<{ ok: true }>(`/jobs/${id}`),
  repeat: (id: string, days: string[]) => api.post<{ created: number }>(`/jobs/${id}/repeat`, { days }),
  createType: (b: unknown) => api.post<JobTypeDto>('/jobs/types', b),
  updateType: (id: string, b: unknown) => api.put<JobTypeDto>(`/jobs/types/${id}`, b),
  deleteType: (id: string) => api.delete<{ ok: true; archived: boolean }>(`/jobs/types/${id}`),
  createCustomer: (b: unknown) => api.post<JobCustomerDto>('/jobs/customers', b),
  updateCustomer: (id: string, b: unknown) => api.put<JobCustomerDto>(`/jobs/customers/${id}`, b),
  deleteCustomer: (id: string) => api.delete<{ ok: true }>(`/jobs/customers/${id}`),
  importCustomers: (rows: unknown[], commit: boolean) => api.post<{ rows: { row: number; name: string; action: 'NEW' | 'UPDATE' | 'ERROR'; error?: string }[]; created: number; updated: number }>('/jobs/customers/import', { rows, commit }),
  saveSettings: (b: JobSettingsDto) => api.put<JobSettingsDto>('/jobs/settings', b),
  createPlan: (jobId: string, b: { every: JobPlanEvery; startDay: string; endDay?: string | null; name?: string | null }) => api.post<JobPlanDto[]>(`/jobs/${jobId}/plan`, b),
  updatePlan: (id: string, b: { isActive?: boolean; endDay?: string | null; assigneeId?: string | null; name?: string | null }) => api.put<JobPlanDto[]>(`/jobs/plans/${id}`, b),
  deletePlan: (id: string) => api.delete<JobPlanDto[]>(`/jobs/plans/${id}`),
  decideExpense: (id: string, b: { status: 'APPROVED' | 'REJECTED' | 'PAID' | 'PENDING'; note?: string | null; amount?: number | null }) => api.put<StaffExpenseDto>(`/jobs/expenses/${id}/decision`, b),
  bulkExpenses: (b: { ids: string[]; status: 'APPROVED' | 'REJECTED'; note?: string | null }) => api.put<{ done: number; skipped: number }>('/jobs/expenses/bulk', b),
  payExpenses: (b: { objectId: string; from: string; to: string; method: 'CASH' | 'UPI' | 'BANK'; ref?: string | null; ids?: string[] | null }) => api.post<{ done: number; amount: number }>('/jobs/expenses/pay', b),
};

export function useStaffExpenses(from: string, to: string, status: string) {
  return useQuery({
    queryKey: [JOBS_KEY, 'expenses', from, to, status],
    queryFn: ({ signal }) => api.get<StaffExpenseDto[]>('/jobs/expenses', { from, to, status: status === 'all' ? undefined : status }, signal),
    placeholderData: (prev) => prev,
  });
}

export function useJobPlans() {
  return useQuery({ queryKey: [JOBS_KEY, 'plans'], queryFn: ({ signal }) => api.get<JobPlanDto[]>('/jobs/plans', undefined, signal) });
}

export const jobPhotoPath = (jobId: string, photoId: string, size: 'thumb' | 'full' = 'thumb') => `/jobs/${jobId}/photos/${photoId}${size === 'thumb' ? '?size=thumb' : ''}`;
