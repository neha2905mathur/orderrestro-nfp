"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import type { IngredientUnit } from "@nodedr-restaurant/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { selectClass } from "@/components/inventory/production-entry-dialog";
import { CameraScanDialog } from "@/components/inventory/camera-scan-dialog";
import { useCreateIngredient } from "@/hooks/use-inventory";
import { ApiError } from "@/lib/api";
import { STOCK_CATEGORIES, STORAGE_AREAS } from "@/lib/restaurant-stock";

const UNITS: IngredientUnit[] = ["KG", "G", "L", "ML", "PIECE", "DOZEN", "PACK", "BOX"];

interface Conv { unit: IngredientUnit; per: string }

export function AddIngredientDialog({
  branchId,
  initialSku,
  openSignal,
}: {
  branchId: string | null;
  initialSku?: string;
  openSignal?: number;
}) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"PURCHASED" | "PREPARED">("PURCHASED");
  const [unit, setUnit] = useState<IngredientUnit>("KG");
  const [category, setCategory] = useState("");
  const [sku, setSku] = useState("");
  const [location, setLocation] = useState("");
  const [reorderLevel, setReorderLevel] = useState("0");
  const [approvalQty, setApprovalQty] = useState("");
  const [par, setPar] = useState("");
  const [price, setPrice] = useState("");
  const [opening, setOpening] = useState("");
  const [expiry, setExpiry] = useState("");
  // Whichever of price / total the person typed last drives the other one.
  const [totalPrice, setTotalPrice] = useState("");
  const [lastEdited, setLastEdited] = useState<"price" | "total">("price");
  const [convs, setConvs] = useState<Conv[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const createIngredient = useCreateIngredient(branchId);

  // A barcode scan that matched nothing lands here with the code filled in.
  useEffect(() => {
    if (openSignal) {
      setSku(initialSku ?? "");
      setOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal]);

  const reset = () => {
    setName(""); setKind("PURCHASED"); setUnit("KG"); setCategory(""); setSku(""); setLocation("");
    setReorderLevel("0"); setApprovalQty(""); setPar(""); setConvs([]); setError(null);
    setPrice(""); setOpening(""); setExpiry(""); setTotalPrice(""); setLastEdited("price");
  };

  const round2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

  // Rate typed: the total follows. Total typed: the rate follows (2 decimals).
  const onPrice = (v: string) => {
    setPrice(v);
    setLastEdited("price");
    const q = Number(opening) || 0;
    if (q > 0 && v.trim() !== "") setTotalPrice(round2((Number(v) || 0) * q));
  };
  const onTotal = (v: string) => {
    setTotalPrice(v);
    setLastEdited("total");
    const q = Number(opening) || 0;
    if (q > 0 && v.trim() !== "") setPrice(round2((Number(v) || 0) / q));
  };
  const onQuantity = (v: string) => {
    setOpening(v);
    const q = Number(v) || 0;
    if (q <= 0) return;
    if (lastEdited === "total" && totalPrice.trim() !== "") setPrice(round2((Number(totalPrice) || 0) / q));
    else setTotalPrice(round2((Number(price) || 0) * q));
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (convs.some((c) => !(Number(c.per) > 0))) return setError(t("Fill in every conversion, or remove the row."));
    createIngredient.mutate(
      {
        name,
        unit,
        kind,
        sku: sku || undefined,
        category: category || null,
        storageLocation: location || null,
        reorderLevel: Number(reorderLevel) || 0,
        wasteApprovalQty: approvalQty ? Number(approvalQty) : null,
        parLevel: par ? Number(par) : null,
        costPerUnit: price ? Number(price) : undefined,
        openingStock: opening ? Number(opening) : undefined,
        expiryDate: expiry || null,
        conversions: convs.map((c) => ({ unit: c.unit, per: Number(c.per) })),
        isActive: true,
      },
      {
        onSuccess: () => { toast.success(t("{name} added", { name })); setOpen(false); reset(); },
        onError: (err) => setError(err instanceof ApiError ? err.message : t("Could not add the item")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm">{t("New stock item")}</Button>} />
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader><DialogTitle>{t("New stock item")}</DialogTitle></DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="i-kind">{t("Type")}</Label>
            <select id="i-kind" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as "PURCHASED" | "PREPARED")}>
              <option value="PURCHASED">{t("Raw material or purchased item")}</option>
              <option value="PREPARED">{t("Finished product made in the kitchen")}</option>
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="i-name">{t("Name")}</Label>
            <Input id="i-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-unit">{t("Stock unit")}</Label>
              <select id="i-unit" className={selectClass} value={unit} onChange={(e) => setUnit(e.target.value as IngredientUnit)}>
                {UNITS.map((u) => (<option key={u} value={u}>{fmt.unit(u)}</option>))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-reorder">{t("Minimum stock")}</Label>
              <Input id="i-reorder" inputMode="decimal" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-price">{t("Price per unit")}</Label>
              <Input id="i-price" inputMode="decimal" value={price} onChange={(e) => onPrice(e.target.value)} placeholder={t("rate for 1 {unit}", { unit })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-opening">{t("Quantity in stock")}</Label>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="icon-sm" aria-label={t("One less")} onClick={() => onQuantity(String(Math.max(0, (Number(opening) || 0) - 1)))}>-</Button>
                <Input id="i-opening" inputMode="decimal" value={opening} onChange={(e) => onQuantity(e.target.value)} placeholder={t("opening count in {unit}", { unit })} />
                <Button type="button" variant="outline" size="icon-sm" aria-label={t("One more")} onClick={() => onQuantity(String((Number(opening) || 0) + 1))}>+</Button>
              </div>
              <p className="text-xs text-muted-foreground">{t("Total quantity")}: {opening || 0} {fmt.unit(unit)}</p>
            </div>
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="i-total">{t("Total price")}</Label>
              <Input id="i-total" inputMode="decimal" value={totalPrice} onChange={(e) => onTotal(e.target.value)} placeholder={t("type the total and the rate fills in")} />
              <p className="text-xs text-muted-foreground">{t("Type the total or the rate — the other one is worked out for you.")}</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-cat">{t("Category")}</Label>
              <Input id="i-cat" list="i-cat-list" value={category} onChange={(e) => setCategory(e.target.value)} placeholder={t("Vegetables")} />
              <datalist id="i-cat-list">{STOCK_CATEGORIES.map((c) => (<option key={c} value={c} />))}</datalist>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-par">{t("Order up to (par)")}</Label>
              <Input id="i-par" inputMode="decimal" value={par} onChange={(e) => setPar(e.target.value)} placeholder={t("blank = 2x minimum")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-sku">{t("SKU / barcode")}</Label>
              <div className="flex items-center gap-2">
                <Input id="i-sku" value={sku} onChange={(e) => setSku(e.target.value)} />
                <Button type="button" variant="outline" className="shrink-0" onClick={() => setScanOpen(true)}>
                  {t("Scan")}
                </Button>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-loc">{t("Storage location")}</Label>
              <Input id="i-loc" list="i-loc-list" value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t("Dry store")} />
              <datalist id="i-loc-list">{STORAGE_AREAS.map((c) => (<option key={c} value={c} />))}</datalist>
            </div>
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="i-expiry">{t("Expiry date")}</Label>
              <Input id="i-expiry" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="i-appr">{t("Waste needs approval above")}</Label>
              <Input id="i-appr" inputMode="decimal" value={approvalQty} onChange={(e) => setApprovalQty(e.target.value)} placeholder={t("in {unit}, blank = never", { unit })} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label>{t("Other units for this item")}</Label>
            <p className="text-xs text-muted-foreground">
              {unit === "KG" || unit === "G" || unit === "L" || unit === "ML" || unit === "PIECE" || unit === "DOZEN"
                ? t("Kilo/gram, litre/millilitre and piece/dozen already convert. Add a row only for something else.")
                : t("Say how much one stock unit holds, for example 1 PACK = 25000 G.")}
            </p>
            {convs.map((c, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-sm">1 {fmt.unit(unit)} =</span>
                <Input aria-label={t("Amount")} className="w-28" inputMode="decimal" value={c.per} onChange={(e) => setConvs(convs.map((x, j) => (j === i ? { ...x, per: e.target.value } : x)))} />
                <select aria-label={t("Unit")} className={`${selectClass} w-24`} value={c.unit} onChange={(e) => setConvs(convs.map((x, j) => (j === i ? { ...x, unit: e.target.value as IngredientUnit } : x)))}>
                  {UNITS.filter((u) => u !== unit).map((u) => (<option key={u} value={u}>{fmt.unit(u)}</option>))}
                </select>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Remove conversion")} onClick={() => setConvs(convs.filter((_, j) => j !== i))}>×</Button>
              </div>
            ))}
            <div><Button type="button" variant="ghost" size="sm" onClick={() => setConvs([...convs, { unit: UNITS.find((u) => u !== unit) ?? "G", per: "" }])}>{t("+ Add a unit")}</Button></div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={createIngredient.isPending}>{createIngredient.isPending ? t("Adding…") : t("Add item")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <CameraScanDialog
        open={scanOpen}
        onOpenChange={setScanOpen}
        onResult={(code) => setSku(code)}
        title={t("Scan barcode")}
      />
    </Dialog>
  );
}
