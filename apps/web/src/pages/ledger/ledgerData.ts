import { useQuery } from '@tanstack/react-query';
import type {
  FxRateDto,
  JournalTemplateDto,
  LedgerDashboardDto,
  LedgerAccountDto,
  LedgerExceptionsDto,
  LedgerOptionDto,
  LedgerSettingsDto,
} from '@tsm/shared';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { qk } from '@/lib/queryKeys';

/** Data hooks for the Accounting pages. Everything lives under one key so a change refreshes all of it. */
export function useLedgerAccounts() {
  return useQuery({
    queryKey: [...qk.ledger, 'accounts'],
    queryFn: ({ signal }) => api.get<LedgerAccountDto[]>('/ledger/accounts', undefined, signal),
  });
}

export function useLedgerAccountOptions() {
  return useQuery({
    queryKey: [...qk.ledger, 'accounts', 'options'],
    queryFn: ({ signal }) => api.get<LedgerOptionDto[]>('/ledger/accounts/options', undefined, signal),
    staleTime: 60_000,
  });
}

export function useLedgerSettings() {
  return useQuery({
    queryKey: [...qk.ledger, 'settings'],
    queryFn: ({ signal }) => api.get<LedgerSettingsDto>('/ledger/settings', undefined, signal),
  });
}

export function useFxRates() {
  return useQuery({
    queryKey: [...qk.ledger, 'fx-rates'],
    queryFn: ({ signal }) => api.get<FxRateDto[]>('/ledger/fx-rates', undefined, signal),
  });
}

export function useLedgerExceptions() {
  return useQuery({
    queryKey: [...qk.ledger, 'exceptions'],
    queryFn: ({ signal }) => api.get<LedgerExceptionsDto>('/ledger/exceptions', undefined, signal),
  });
}

export function useJournalTemplates() {
  return useQuery({
    queryKey: [...qk.ledger, 'templates'],
    queryFn: ({ signal }) => api.get<JournalTemplateDto[]>('/ledger/templates', undefined, signal),
    staleTime: 60_000,
  });
}

export function useLedgerDashboard() {
  return useQuery({
    queryKey: [...qk.ledger, 'dashboard'],
    queryFn: ({ signal }) => api.get<LedgerDashboardDto>('/ledger/dashboard', undefined, signal),
  });
}

/** Cedis, with brackets for credit (negative) balances as accountants write them. */
export function ghs(value: string | number | null | undefined, { brackets = false } = {}) {
  const n = Number(value ?? 0);
  if (brackets && n < 0) return `(${formatMoney(Math.abs(n), 'GHS')})`;
  return formatMoney(n, 'GHS');
}

/** Blank for zero, so debit and credit columns read cleanly. */
export const amountOrBlank = (value: string) => (Number(value) === 0 ? '' : ghs(value));

export const accountLabel = (a: { code: string; name: string }) => `${a.code} ${a.name}`;
