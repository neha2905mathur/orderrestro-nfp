"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface TiffinTick {
  id: string;
  date: string;
  meals: number;
}

export interface TiffinSubscription {
  id: string;
  name: string;
  phone: string | null;
  mealRate: string;
  mealsPerDay: number;
  active: boolean;
  ticks: TiffinTick[];
}

export interface TiffinBill {
  month: string;
  name: string;
  mealRate: number;
  days: number;
  meals: number;
  total: number;
  ticks: { date: string; meals: number }[];
}

const key = (branchId: string | null) => ["tiffin", branchId];

export function useTiffinSubscriptions(branchId: string | null) {
  return useQuery({
    queryKey: key(branchId),
    queryFn: () => api.get<TiffinSubscription[]>(`/tiffin?branchId=${branchId}`),
    enabled: !!branchId,
  });
}

export function useCreateSubscription(branchId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: { name: string; phone?: string; mealRate: number; mealsPerDay?: number }) =>
      api.post<TiffinSubscription>(`/tiffin?branchId=${branchId}`, dto),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(branchId) }),
  });
}

export function useUpdateSubscription(branchId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...dto }: { id: string; name?: string; phone?: string; mealRate?: number; mealsPerDay?: number; active?: boolean }) =>
      api.patch<TiffinSubscription>(`/tiffin/${id}`, dto),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(branchId) }),
  });
}

export function useTickMeals(branchId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, meals }: { id: string; meals: number }) =>
      api.post<{ date: string; meals: number }>(`/tiffin/${id}/tick`, { meals }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(branchId) }),
  });
}

export function useTiffinBill(id: string | null, month: string) {
  return useQuery({
    queryKey: ["tiffin-bill", id, month],
    queryFn: () => api.get<TiffinBill>(`/tiffin/${id}/bill?month=${month}`),
    enabled: !!id,
  });
}
