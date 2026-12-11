"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { Paperclip, Trash2 } from "lucide-react";
import { useState } from "react";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";
import { selectClass } from "@/components/inventory/production-entry-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranch } from "@/hooks/use-branch";
import {
  useAddStockPurchase,
  useDeleteStockPurchase,
  useIngredients,
  usePurchaseBill,
  useStockPurchases,
  useUploadPurchaseBill,
} from "@/hooks/use-inventory";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";

const todayIso = () => new Date().toISOString().slice(0, 10);

/** What the kitchen spent on stock: one line per purchase, with the month's total. */
export default function ExpensesPage() {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { branchId } = useBranch();
  const { data, isLoading } = useStockPurchases(branchId);
  const { data: ingredients } = useIngredients(branchId);
  const add = useAddStockPurchase(branchId);
  const remove = useDeleteStockPurchase(branchId);
  const uploadBill = useUploadPurchaseBill();

  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [rate, setRate] = useState("");
  const [spentOn, setSpentOn] = useState(todayIso());
  const [supplier, setSupplier] = useState("");
  const [gstRate, setGstRate] = useState("");
  const [billUrl, setBillUrl] = useState<string | null>(null);
  const [lotNumber, setLotNumber] = useState("");
  const [lotExpiry, setLotExpiry] = useState("");
  const [billName, setBillName] = useState<string | null>(null);
  const [billOpenId, setBillOpenId] = useState<string | null>(null);
  const bill = usePurchaseBill(branchId, billOpenId);
  const [error, setError] = useState<string | null>(null);

  const items = (ingredients ?? []).filter((i) => i.isActive !== false);
  const chosen = items.find((i) => i.id === itemId);
  const qty = Number(quantity);
  const unitRate = Number(rate);
  const base = qty > 0 && unitRate >= 0 ? Math.round(qty * unitRate * 100) / 100 : 0;
  const taxPercent = Number(gstRate) || 0;
  const gstAmount = Math.round(base * taxPercent) / 100;
  const total = Math.round((base + gstAmount) * 100) / 100;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!itemId) return setError(t("Pick the stock item you bought"));
    if (!(qty > 0)) return setError(t("Quantity must be more than zero"));
    if (!(unitRate >= 0)) return setError(t("Rate cannot be negative"));
    add.mutate(
      {
        ingredientId: itemId,
        quantity: qty,
        rate: unitRate,
        spentOn,
        supplier: supplier.trim() || null,
        gstRate: taxPercent,
        billUrl,
        lotNumber: lotNumber.trim() || null,
        lotExpiry: lotExpiry || null,
      },
      {
        onSuccess: () => {
          toast.success(t("Purchase recorded"));
          setQuantity("");
          setRate("");
          setSupplier("");
          setGstRate("");
          setBillUrl(null);
          setBillName(null);
          setLotNumber("");
          setLotExpiry("");
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : t("Could not save the purchase")),
      },
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Inventory")}</h1>
        <p className="text-sm text-muted-foreground">{t("Stock, daily production, purchasing, and food waste")}</p>
      </div>
      <InventoryTabs />

      <section aria-label={t("Spend")} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: t("Spent today"), value: data?.totals.today ?? "0" },
          { label: t("This month"), value: data?.totals.month ?? "0" },
          { label: t("GST this month"), value: data?.totals.taxMonth ?? "0" },
          { label: t("All purchases"), value: data?.totals.all ?? "0" },
        ].map((s) => (
          <div key={s.label} className="flex flex-col gap-1 rounded-xl border border-border p-3 sm:p-4">
            <span className="text-2xl font-semibold tabular-nums text-foreground">{fmt.currency(s.value)}</span>
            <span className="text-xs text-muted-foreground sm:text-sm">{s.label}</span>
          </div>
        ))}
      </section>

      <Card className="p-4">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-sm font-medium">{t("Add a purchase")}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-item">{t("Item")}</Label>
              <select id="ex-item" className={selectClass} value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">{t("Choose item…")}</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>{i.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-qty">{t("Quantity")}</Label>
              <Input id="ex-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder={chosen ? fmt.unit(chosen.unit) : t("in the item's unit")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-rate">{t("Rate per unit")}</Label>
              <Input id="ex-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={chosen ? `₹ / ${fmt.unit(chosen.unit)}` : "₹"} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-date">{t("Date")}</Label>
              <Input id="ex-date" type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-supplier">{t("Supplier (optional)")}</Label>
              <Input id="ex-supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-lot">{t("Lot / batch no. (optional)")}</Label>
              <Input id="ex-lot" value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-lot-exp">{t("This lot expires")}</Label>
              <Input id="ex-lot-exp" type="date" value={lotExpiry} onChange={(e) => setLotExpiry(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-gst">{t("GST rate %")}</Label>
              <Input id="ex-gst" inputMode="decimal" value={gstRate} onChange={(e) => setGstRate(e.target.value)} placeholder="0" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{t("GST amount")}</Label>
              <div className="flex h-9 items-center rounded-lg border border-border px-3 text-sm tabular-nums text-foreground">{fmt.currency(gstAmount)}</div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{t("Total amount")}</Label>
              <div className="flex h-9 items-center rounded-lg border border-border px-3 text-sm tabular-nums text-foreground">{fmt.currency(total)}</div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ex-bill">{t("Bill photo")}</Label>
              <div className="flex items-center gap-2">
                <input
                  id="ex-bill"
                  type="file"
                  accept="image/*"
                  className="text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border file:bg-card file:px-2 file:py-1 file:text-xs"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setBillName(file.name);
                    uploadBill.mutate(file, {
                      onSuccess: (res) => setBillUrl(res.url),
                      onError: (err) => {
                        setBillName(null);
                        setError(err instanceof ApiError ? err.message : t("Could not upload the bill"));
                      },
                    });
                  }}
                />
                {uploadBill.isPending && <span className="text-xs text-muted-foreground">{t("Uploading…")}</span>}
                {billUrl && !uploadBill.isPending && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Paperclip className="h-3 w-3" />{billName ?? t("Bill attached")}
                  </span>
                )}
              </div>
            </div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={add.isPending}>{add.isPending ? t("Saving…") : t("Add purchase")}</Button>
            <span className="text-xs text-muted-foreground">{t("The quantity is added to the item's stock.")}</span>
          </div>
        </form>
      </Card>

      {billOpenId && (
        <div role="dialog" aria-label={t("Bill")} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setBillOpenId(null)}>
          <div className="max-h-[90vh] max-w-2xl overflow-auto rounded-xl bg-card p-3" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-4">
              <p className="text-sm font-medium text-foreground">{t("Bill")}</p>
              <Button size="sm" variant="ghost" onClick={() => setBillOpenId(null)}>{t("Close")}</Button>
            </div>
            {bill.isLoading && <p className="text-sm text-muted-foreground">{t("Loading…")}</p>}
            {bill.data?.url && (
              // eslint-disable-next-line @next/next/no-img-element -- the bill is a stored data URI, not a remote asset
              <img src={bill.data.url} alt={t("Bill")} className="max-h-[75vh] w-auto rounded-lg" />
            )}
            {bill.isError && <p className="text-sm text-destructive">{t("Could not load the bill")}</p>}
          </div>
        </div>
      )}

      {isLoading ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (data?.items.length ?? 0) > 0 ? (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">{t("Date")}</th>
                <th className="px-3 py-2 font-medium">{t("Item")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("Quantity")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("Rate")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("GST")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("Total")}</th>
                <th className="px-3 py-2 font-medium">{t("Supplier")}</th>
                <th className="px-3 py-2 font-medium">{t("Bill")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data?.items.map((p) => (
                <tr key={p.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">{p.spentOn}</td>
                  <td className="px-3 py-2 font-medium">{p.itemName}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt.quantity(p.quantity)} <span className="text-muted-foreground">{fmt.unit(p.unit as never)}</span></td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt.currency(p.rate)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                    {Number(p.gstAmount ?? 0) > 0 ? `${fmt.currency(p.gstAmount ?? "0")}${p.gstRate ? ` (${Number(p.gstRate)}%)` : ""}` : "—"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt.currency(p.totalAmount)}</td>
                  <td className="px-3 py-2 text-muted-foreground">{p.supplier ?? "—"}</td>
                  <td className="px-3 py-2">
                    {p.hasBill ? (
                      <button type="button" className="inline-flex items-center gap-1 text-xs text-primary underline" onClick={() => setBillOpenId(p.id)}>
                        <Paperclip className="h-3 w-3" />{t("View")}
                      </button>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      title={t("Delete this purchase")}
                      aria-label={t("Delete this purchase")}
                      onClick={() =>
                        remove.mutate(p.id, {
                          onSuccess: () => toast.success(t("Purchase removed")),
                          onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not remove the purchase")),
                        })
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <Card className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="text-sm font-medium text-foreground">{t("No purchases yet")}</p>
          <p className="text-sm text-muted-foreground">{t("Add what you buy for the kitchen and the month's spend adds up here.")}</p>
        </Card>
      )}
    </div>
  );
}
