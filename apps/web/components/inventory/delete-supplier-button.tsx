"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Removes a supplier that never got used. The server refuses while any bill,
 * return, goods receipt, purchase order or allergen evidence points at it and
 * says which one - deactivating is the answer in that case.
 */
export function DeleteSupplierButton({
  branchId,
  supplier,
}: {
  branchId: string | null;
  supplier: { id: string; name: string };
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    setBusy(true);
    try {
      await api.delete(`/inventory/suppliers/${supplier.id}?branchId=${branchId}`);
      toast.success(t("{name} deleted", { name: supplier.name }));
      await queryClient.invalidateQueries({ queryKey: ["inventory", "suppliers", branchId] });
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("Could not delete this supplier"));
    } finally {
      setBusy(false);
      setAsk(false);
    }
  };

  if (!ask) {
    return (
      <Button
        size="sm"
        variant="ghost"
        aria-label={t("Delete supplier {name}", { name: supplier.name })}
        onClick={() => setAsk(true)}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    );
  }

  return (
    <span className="flex items-center gap-1">
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()}>
        {busy ? t("Deleting…") : t("Delete")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setAsk(false)}>
        {t("Cancel")}
      </Button>
    </span>
  );
}
