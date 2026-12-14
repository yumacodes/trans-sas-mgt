import { useQuery } from '@tanstack/react-query';
import type { AppOrderDto, AppOrderSummaryDto, AppProductDto, AppShopInfoDto } from '@tsm/shared';
import { api } from './api';
import { useAuth } from './auth';

export const useShop = () => useQuery({ queryKey: ['shop'], queryFn: () => api<AppShopInfoDto>('/shop'), staleTime: 5 * 60_000 });

export const useProducts = () =>
  useQuery({ queryKey: ['products'], queryFn: () => api<AppProductDto[]>('/products'), staleTime: 2 * 60_000 });

export function useProduct(sku: string) {
  const all = useProducts();
  return useQuery({
    queryKey: ['product', sku],
    queryFn: () => api<AppProductDto>(`/products/${encodeURIComponent(sku)}`),
    initialData: () => all.data?.find((p) => p.sku === sku),
    staleTime: 60_000,
  });
}

export function useOrders() {
  const { account } = useAuth();
  return useQuery({ queryKey: ['orders'], queryFn: () => api<AppOrderSummaryDto[]>('/orders'), enabled: Boolean(account) });
}

export function useOrder(id: string) {
  const { account } = useAuth();
  return useQuery({ queryKey: ['orders', id], queryFn: () => api<AppOrderDto>(`/orders/${id}`), enabled: Boolean(account) });
}
