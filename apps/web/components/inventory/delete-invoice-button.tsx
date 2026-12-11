"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDeleteSupplierInvoice } from "@/hooks/use-inventory";
import { useI18n } from "@/lib/i18n/context";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";

/**
 * Removes a bill that should never have existed (typed twice, wrong supplier).
 * The server refuses once any money or return credit is on it - that bill is
 * cancelled instead, so the money trail is never erased.
 */
export function DeleteInvoiceButton({
  branchId,
  invoiceId,
  invoiceNumber,
}: {
  branchId: string | null;
  invoiceId: string;
  invoiceNumber: string;
}) {
  const { t } = useI18n();
  const [ask, setAsk] = useState(false);
  const del = useDeleteSupplierInvoice(branchId);

  if (!ask) {
    return (
      <Button
        size="sm"
        variant="ghost"
        aria-label={t("Delete bill {number}", { number: invoiceNumber })}
        onClick={() => setAsk(true)}
      >
        <Trash2 className="h-4 w-4" aria-hidden />
      </Button>
    );
  }

  return (
    <span className="flex items-center gap-1">
      <Button
        size="sm"
        variant="destructive"
        disabled={del.isPending}
        onClick={() =>
          del.mutate(invoiceId, {
            onSuccess: () => {
              setAsk(false);
              toast.success(t("Bill {number} deleted", { number: invoiceNumber }));
            },
            onError: (e) => {
              setAsk(false);
              toast.error(e instanceof ApiError ? e.message : t("Could not delete this bill"));
            },
          })
        }
      >
        {del.isPending ? t("Deleting…") : t("Delete")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setAsk(false)}>
        {t("Cancel")}
      </Button>
    </span>
  );
}
