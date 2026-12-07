import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type {
  BranchRef,
  PasswordResetRequestDto,
  RoleDto,
  StockCategoryDto,
  TransferQueueCountsDto,
  UserOptionDto,
} from '@tsm/shared';
import { useAuth } from '@/auth/AuthProvider';
import { api, request, type QueryValue } from './api';
import { qk } from './queryKeys';

/** Paginated list query; keeps the previous page visible while the next one loads. */
export function useListQuery<T>(
  key: readonly unknown[],
  path: string,
  query: Record<string, QueryValue>,
  enabled = true,
) {
  return useQuery({
    queryKey: [...key, 'list', query],
    queryFn: ({ signal }) => request<T[]>('GET', path, { query, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useBranchOptions() {
  return useQuery({
    queryKey: qk.branchOptions,
    queryFn: ({ signal }) => api.get<BranchRef[]>('/branches/options', undefined, signal),
    staleTime: 5 * 60_000,
  });
}

export function useStockCategories() {
  const { can } = useAuth();
  return useQuery({
    queryKey: qk.stockCategories,
    queryFn: ({ signal }) => api.get<StockCategoryDto[]>('/stock-categories', undefined, signal),
    enabled: can('stock_items.read'),
    staleTime: 60_000,
  });
}

export function useRoles() {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: qk.roles,
    queryFn: ({ signal }) => api.get<RoleDto[]>('/roles', undefined, signal),
    enabled: canAny('roles.manage', 'users.manage'),
  });
}

/** Names for user pickers: client owner, branch manager, message audience filters. */
export function useUserOptions() {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: qk.userOptions,
    queryFn: ({ signal }) => api.get<UserOptionDto[]>('/users/options', undefined, signal),
    enabled: canAny('clients.read', 'branches.manage', 'users.manage', 'messages.send'),
    staleTime: 5 * 60_000,
  });
}

/** Transfers waiting on the signed-in user: to approve, dispatch or receive. */
export function useTransferQueueCounts() {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: [...qk.transfers, 'queue-counts'],
    queryFn: ({ signal }) => api.get<TransferQueueCountsDto>('/transfers/queue-counts', undefined, signal),
    enabled: canAny('transfers.approve', 'transfers.dispatch', 'transfers.receive'),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

/** Website requests still waiting for staff (draft proformas sent from the public site). */
export function useWebsiteRequestCount() {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...qk.proformas, 'website-pending'],
    queryFn: async ({ signal }) => {
      const res = await request<unknown[]>('GET', '/proformas', {
        query: { source: 'website', status: 'draft', page: 1, pageSize: 1 },
        signal,
      });
      return res.meta?.total ?? res.data.length;
    },
    enabled: can('proformas.read'),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useResetRequests() {
  const { can } = useAuth();
  const allowed = can('users.manage');
  return useQuery({
    queryKey: qk.resetRequests,
    queryFn: ({ signal }) => api.get<PasswordResetRequestDto[]>('/users/reset-requests', undefined, signal),
    enabled: allowed,
    refetchInterval: 60_000,
  });
}
