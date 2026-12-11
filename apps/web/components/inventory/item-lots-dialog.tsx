"use client";

import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useStockLots, type Ingredient } from "@/hooks/use-inventory";

/**
 * Every delivery of one stock item, soonest expiry first, so whoever picks the
 * item knows which batch to use up first.
 */
export function ItemLotsDialog({ branchId, item }: { branchId: string | null; item: Ingredient }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { data: lots, isLoading } = useStockLots(branchId, item.id);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <button
            type="button"
            title={t("Lots")}
            aria-label={t("Lots")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Layers className="h-4 w-4" />
          </button>
        }
      />
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Lots of {name}", { name: item.name })}</DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : (lots?.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("No lots recorded yet. Every purchase with an expiry date becomes one.")}
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-2 pr-2 font-medium">{t("Lot")}</th>
                <th className="py-2 pr-2 text-right font-medium">{t("Received")}</th>
                <th className="py-2 pr-2 text-right font-medium">{t("Left")}</th>
                <th className="py-2 font-medium">{t("Expires")}</th>
              </tr>
            </thead>
            <tbody>
              {(lots ?? []).map((l) => (
                <tr key={l.id} className="border-b border-border last:border-0">
                  <td className="py-2 pr-2 font-medium text-foreground">{l.batchNumber}</td>
                  <td className="py-2 pr-2 text-right tabular-nums text-muted-foreground">{Number(l.quantityReceived)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{Number(l.quantityRemaining)}</td>
                  <td className="py-2 tabular-nums text-muted-foreground">{l.expiryDate ? String(l.expiryDate).slice(0, 10) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t("Close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
