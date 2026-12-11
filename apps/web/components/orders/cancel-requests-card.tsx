"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { useStaffFormat } from "@/hooks/use-staff-format";

interface CancelRequest {
  id: string;
  orderId: string;
  reason: string | null;
  requestedAt: string;
  order: {
    orderNumber: string;
    status: string;
    totalAmount: string;
    table: { number: string } | null;
    payments: { id: string; amount: string; method: string }[];
  };
}

/**
 * Guests who cannot cancel an order themselves (already paid, or the kitchen
 * has started) ask here. A person answers. Approving an unpaid order cancels
 * it; approving a paid one only flags it, because the money is refunded by a
 * person pressing Refund - never automatically.
 */
export function CancelRequestsCard({ branchId }: { branchId: string }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const queryClient = useQueryClient();
  const [note, setNote] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["cancel-requests", branchId],
    queryFn: () => api.get<CancelRequest[]>(`/orders/cancel-requests?branchId=${branchId}`),
    enabled: !!branchId,
    refetchInterval: 15_000,
  });

  const decide = useMutation({
    mutationFn: (vars: { id: string; action: "APPROVE" | "REJECT" }) =>
      api.post<{ cancelled: boolean; refundRequired: boolean; refundNote: string | null }>(
        `/orders/cancel-requests/${vars.id}/decide?branchId=${branchId}`,
        { action: vars.action, note: note[vars.id] ?? undefined },
      ),
    onSuccess: (res) => {
      setBanner(
        res.refundRequired
          ? (res.refundNote ?? t("Approved. Refund this payment from the order."))
          : res.cancelled
            ? t("Order cancelled.")
            : t("Request approved."),
      );
      void queryClient.invalidateQueries({ queryKey: ["cancel-requests", branchId] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => setBanner(e instanceof ApiError ? e.message : t("Could not answer the request")),
  });

  const rows = data ?? [];
  if (rows.length === 0 && !banner) return null;

  return (
    <Card className="flex flex-col gap-3 border-amber-500/50 bg-amber-500/5 p-4">
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden />
        <p className="text-sm font-semibold text-foreground">
          {t("Guests asking to cancel ({count})", { count: rows.length })}
        </p>
      </div>
      {banner && (
        <p role="status" className="rounded-lg bg-card px-3 py-2 text-sm text-foreground">
          {banner}
        </p>
      )}
      {rows.map((r) => {
        const paid = r.order.payments.reduce((sum, p) => sum + Number(p.amount), 0);
        return (
          <div key={r.id} className="flex flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {r.order.orderNumber}
                  {r.order.table ? ` · ${t("Table {n}", { n: r.order.table.number })}` : ""}
                  {" · "}
                  {fmt.currency(Number(r.order.totalAmount))}
                  {paid > 0 ? ` · ${t("paid online")}` : ""}
                </p>
                {r.reason && <p className="text-xs text-muted-foreground">{r.reason}</p>}
                {paid > 0 && (
                  <p className="text-xs text-amber-700">
                    {t("Money already taken. Approving does not refund it - use Refund on the order.")}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: r.id, action: "APPROVE" })}
                >
                  {t("Approve cancel")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: r.id, action: "REJECT" })}
                >
                  {t("Keep order")}
                </Button>
              </div>
            </div>
            <Input
              aria-label={t("Note for the guest (optional)")}
              placeholder={t("Note for the guest (optional)")}
              className="h-9"
              value={note[r.id] ?? ""}
              onChange={(e) => setNote((prev) => ({ ...prev, [r.id]: e.target.value }))}
            />
          </div>
        );
      })}
    </Card>
  );
}
