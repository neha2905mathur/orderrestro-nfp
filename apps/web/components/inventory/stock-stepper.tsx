"use client";

import { useI18n } from "@/lib/i18n/context";
import { Minus, Plus } from "lucide-react";
import { useAdjustStock } from "@/hooks/use-inventory";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";

/**
 * One tap up or down on a stock item. Every tap goes through the stock
 * adjustment endpoint, so the journal keeps who changed what and when.
 */
export function StockStepper({
  branchId,
  id,
  name,
  unit,
}: {
  branchId: string | null;
  id: string;
  name: string;
  unit: string;
}) {
  const { t } = useI18n();
  const adjust = useAdjustStock(branchId);

  const step = (delta: number) =>
    adjust.mutate(
      {
        id,
        dto: { quantity: delta, note: delta > 0 ? t("Added 1 from the stock list") : t("Removed 1 from the stock list") },
      },
      {
        onSuccess: () =>
          toast.success(
            delta > 0
              ? t("1 {unit} added to {name}", { unit, name })
              : t("1 {unit} taken off {name}", { unit, name }),
          ),
        onError: (e) => toast.error(e instanceof ApiError ? e.message : t("Could not change the stock")),
      },
    );

  return (
    <span className="inline-flex items-center">
      <button
        type="button"
        title={t("Take 1 {unit} off {name}", { unit, name })}
        aria-label={t("Take 1 {unit} off {name}", { unit, name })}
        disabled={adjust.isPending}
        onClick={() => step(-1)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Minus className="h-4 w-4" />
      </button>
      <button
        type="button"
        title={t("Add 1 {unit} to {name}", { unit, name })}
        aria-label={t("Add 1 {unit} to {name}", { unit, name })}
        disabled={adjust.isPending}
        onClick={() => step(1)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Plus className="h-4 w-4" />
      </button>
    </span>
  );
}
