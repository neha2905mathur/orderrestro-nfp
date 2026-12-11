"use client";

import { useI18n } from "@/lib/i18n/context";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSuppliers, useUpdateIngredient, type Ingredient } from "@/hooks/use-inventory";
import { selectClass } from "@/components/inventory/production-entry-dialog";
import { ApiError } from "@/lib/api";

/** Price, stock count and shelf life of one stock item, editable after it is created. */
export function EditItemDialog({
  branchId,
  item,
}: {
  branchId: string | null;
  item: Ingredient;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [quantity, setQuantity] = useState("");
  const [expiry, setExpiry] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const updateItem = useUpdateIngredient(branchId);
  const { data: suppliers } = useSuppliers(branchId);

  const openWithCurrent = () => {
    setPrice(Number(item.costPerUnit) ? String(Number(item.costPerUnit)) : "");
    setQuantity(Number(item.currentStock) ? String(Number(item.currentStock)) : "");
    setExpiry(item.expiryDate ? String(item.expiryDate).slice(0, 10) : "");
    setSupplierId(item.supplierId ?? "");
    setError(null);
    setOpen(true);
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (Number(price) < 0 || Number(quantity) < 0) {
      setError(t("Price and quantity cannot be negative"));
      return;
    }
    if (expiry && expiry < new Date().toISOString().slice(0, 10)) {
      setError(t("Expiry date cannot be in the past"));
      return;
    }
    updateItem.mutate(
      {
        id: item.id,
        dto: {
          costPerUnit: price ? Number(price) : 0,
          openingStock: quantity ? Number(quantity) : 0,
          expiryDate: expiry || null,
          supplierId: supplierId || null,
        },
      },
      {
        onSuccess: () => {
          toast.success(t("{name} updated", { name: item.name }));
          setOpen(false);
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : t("Could not update the item")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <button
            type="button"
            title={t("Edit price, quantity and expiry")}
            aria-label={t("Edit price, quantity and expiry")}
            onClick={openWithCurrent}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Pencil className="h-4 w-4" />
          </button>
        }
      />
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t("Edit {name}", { name: item.name })}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-price">{t("Price per unit")}</Label>
            <Input id="edit-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-qty">{t("Quantity in stock")}</Label>
            <Input id="edit-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-expiry">{t("Expiry date")}</Label>
            <Input id="edit-expiry" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-supplier">{t("Supplier")}</Label>
            <select id="edit-supplier" className={selectClass} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">{t("No supplier")}</option>
              {(suppliers ?? []).filter((s) => s.isActive !== false).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>{t("Cancel")}</Button>
            <Button type="submit" disabled={updateItem.isPending}>{updateItem.isPending ? t("Saving…") : t("Save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
