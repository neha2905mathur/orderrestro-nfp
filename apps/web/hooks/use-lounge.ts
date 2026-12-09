"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface LoungeState {
  enabled: boolean;
  sessions: { id: string; tableLabel: string; nick: string; muted: boolean; at: string }[];
  messages: { id: string; tableLabel: string; nick: string; text: string; at: string }[];
}

const key = (branchId: string | null) => ["lounge", branchId];

export function useLoungeState(branchId: string | null) {
  return useQuery({
    queryKey: key(branchId),
    queryFn: () => api.get<LoungeState>(`/lounge?branchId=${branchId}`),
    enabled: !!branchId,
    refetchInterval: 10_000,
  });
}

export function useLoungeToggle(branchId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => api.post<{ enabled: boolean }>(`/lounge/toggle?branchId=${branchId}`, { enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(branchId) }),
  });
}

export function useLoungeMute(branchId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, muted }: { sessionId: string; muted: boolean }) =>
      api.post<{ muted: boolean }>(`/lounge/${sessionId}/mute`, { muted }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(branchId) }),
  });
}
