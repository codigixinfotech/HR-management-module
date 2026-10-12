// ============================================================================
// Company payroll settings, loaded from the server and shared by the payroll
// screens and the synchronous helpers (formula engine, salary cycle dates).
// The server is the only source of truth; this module just caches it.
// ============================================================================

import { useEffect, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { payrollSettingsApi, type PayrollSettingsDoc } from '@/api/payroll';

let snapshot: { companyId: string | undefined; doc: PayrollSettingsDoc } | null = null;
const listeners = new Set<() => void>();

export function hydratePayrollSettings(companyId: string | undefined, doc: PayrollSettingsDoc) {
  snapshot = { companyId, doc };
  listeners.forEach((l) => l());
}

export function getPayrollSettingsSnapshot(): PayrollSettingsDoc | null {
  return snapshot?.doc ?? null;
}

export function getPayrollSettingsCompanyId(): string | undefined {
  return snapshot?.companyId;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders the caller whenever settings are loaded or saved. */
export function usePayrollSettingsSnapshot() {
  return useSyncExternalStore(subscribe, getPayrollSettingsSnapshot);
}

/** Loads the company's payroll settings and offers a save that keeps every screen in sync. */
export function usePayrollSettings(companyId?: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['payroll-settings', companyId],
    queryFn: () => payrollSettingsApi.get(companyId),
  });

  useEffect(() => {
    if (query.data) hydratePayrollSettings(companyId, query.data);
  }, [query.data, companyId]);

  const save = async (patch: Partial<PayrollSettingsDoc>) => {
    const doc = await payrollSettingsApi.update(companyId, patch);
    queryClient.setQueryData(['payroll-settings', companyId], doc);
    hydratePayrollSettings(companyId, doc);
    return doc;
  };

  const reset = async (section?: keyof PayrollSettingsDoc) => {
    const doc = await payrollSettingsApi.reset(companyId, section);
    queryClient.setQueryData(['payroll-settings', companyId], doc);
    hydratePayrollSettings(companyId, doc);
    return doc;
  };

  return { ...query, settings: query.data, save, reset };
}
