"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { Bike, Clock, Minus, Plus, ShoppingBag, ShoppingCart, Trash2, UtensilsCrossed, X } from "lucide-react";
import { useState } from "react";
import { PauseBadge } from "@/components/menu/pause-badge";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cartLineName, type CartLine } from "@/components/pos/cart-line";
import { SavedAddressPicker } from "@/components/pos/saved-address-picker";
import type { RestaurantTable } from "@/hooks/use-tables";
import { subtotalOf } from "@/lib/pricing-preview";

export type PosOrderType = "DINE_IN" | "TAKEAWAY" | "DELIVERY";
export interface DeliveryDetails {
  address: string;
  pincode: string;
  phone: string;
}
/** Counter takeaway contact, typed at the till like a delivery address. */
export interface TakeawayDetails {
  customerName: string;
  phone: string;
}

export function CartPanel({
  lines,
  pauseLabels,
  orderType,
  onOrderTypeChange,
  tables,
  tableId,
  onTableChange,
  onIncrement,
  onDecrement,
  onRemove,
  onSubmit,
  isSubmitting,
  existingOrderNumber,
  onViewExistingOrder,
  openBills,
  selectedBillId,
  onSelectBill,
  checkingTable = false,
  delivery,
  onDeliveryChange,
  takeaway,
  onTakeawayChange,
  scheduledFor,
  onScheduledForChange,
  branchId = null,
  taxMode = "INCLUSIVE",
  ticketMode = "KDS",
  courses = [],
  onCourseChange,
  onLineDiscount,
}: {
  lines: CartLine[];
  pauseLabels: ReadonlyMap<string, string>;
  orderType: PosOrderType;
  onOrderTypeChange: (type: PosOrderType) => void;
  tables: RestaurantTable[];
  tableId: string;
  onTableChange: (id: string) => void;
  onIncrement: (key: string) => void;
  onDecrement: (key: string) => void;
  onRemove: (key: string) => void;
  onSubmit: () => void;
  isSubmitting: boolean;
  existingOrderNumber?: string;
  onViewExistingOrder?: () => void;
  /** All unpaid bills on the selected table (more than one is possible). */
  openBills?: { id: string; orderNumber: string }[];
  selectedBillId?: string | null;
  onSelectBill?: (id: string) => void;
  /** The table's open bills are still loading - sending now could start a duplicate bill. */
  checkingTable?: boolean;
  delivery: DeliveryDetails;
  onDeliveryChange: (d: DeliveryDetails) => void;
  takeaway: TakeawayDetails;
  onTakeawayChange: (d: TakeawayDetails) => void;
  scheduledFor: string;
  onScheduledForChange: (v: string) => void;
  /** Used to look up a returning customer's saved addresses by phone. */
  branchId?: string | null;
  /** EXCLUSIVE branches show a pre-tax-free subtotal: prices are grossed up in addLine. */
  taxMode?: "INCLUSIVE" | "EXCLUSIVE";
  ticketMode?: "KDS" | "BILL_ONLY";
  /** Active branch courses for the per-line course picker (empty = feature off). */
  courses?: { id: string; name: string }[];
  onCourseChange?: (key: string, courseId: string | undefined) => void;
  /** Item-level discount on one line, as a percentage off that line. */
  onLineDiscount?: (key: string, percent: number | undefined) => void;
}) {
  const fmt = useStaffFormat();
  const { t: translate, t } = useI18n();
  const hasPaused = lines.some((line) => pauseLabels.has(line.menuItemId));
  // Item-level discounts are already off the line, so the subtotal the cashier
  // reads must match what the bill will charge - not the pre-discount sum.
  const subtotal = subtotalOf(
    lines.map((l) => l.unitPrice * l.quantity * (1 - (l.discountPercent ?? 0) / 100)),
  );
  // Pincode is optional: address + phone are enough to send the order;
  // the server only applies zone fees/minimums when a pincode is given.
  const deliveryReady =
    orderType !== "DELIVERY" ||
    (delivery.address.trim().length >= 5 && delivery.phone.trim().length >= 6);
  const takeawayReady =
    orderType !== "TAKEAWAY" ||
    takeaway.phone.trim() === "" ||
    takeaway.phone.trim().length >= 6;
  const deliveryTouched = delivery.address !== "" || delivery.pincode !== "" || delivery.phone !== "";
  // Scheduling is opt-in (see the toggle below): the native datetime input
  // stays hidden until asked for, instead of showing its empty
  // "dd-mm-yyyy --:-- --" segments on every ticket.
  const [showSchedule, setShowSchedule] = useState(!!scheduledFor);
  const [minSchedule, setMinSchedule] = useState("");
  const canSubmit =
    lines.length > 0 && !hasPaused && (orderType !== "DINE_IN" || !!tableId) && deliveryReady && takeawayReady && !isSubmitting && !checkingTable;

  return (
    <div className="flex h-full flex-col gap-4">
      <Tabs value={orderType} onValueChange={(v) => onOrderTypeChange(v as PosOrderType)}>
        <TabsList className="w-full">
          <TabsTrigger value="TAKEAWAY" className="flex-1">
            <ShoppingBag className="mr-1.5 h-4 w-4" aria-hidden />
            {translate("Takeaway")}
          </TabsTrigger>
          <TabsTrigger value="DINE_IN" className="flex-1">
            <UtensilsCrossed className="mr-1.5 h-4 w-4" aria-hidden />
            {translate("Dine-in")}
          </TabsTrigger>
          <TabsTrigger value="DELIVERY" className="flex-1">
            <Bike className="mr-1.5 h-4 w-4" aria-hidden />
            {translate("Delivery")}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {orderType === "DINE_IN" && (
        <div className="flex flex-col gap-1">
          <label htmlFor="pos-table" className="text-xs font-medium text-muted-foreground">
            {translate("Table")}
          </label>
        <Select value={tableId} onValueChange={(v) => onTableChange(v ?? "")}>
          <SelectTrigger id="pos-table" className="w-full">
            <SelectValue placeholder={translate("Select table")}>
              {(value: string | null) => {
                const t = tables.find((table) => table.id === value);
                if (!t) return translate("Select table");
                return `${t.name ?? `Table ${t.number}`}${t.status === "OCCUPIED" ? " (occupied)" : ""}`;
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {tables.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name ?? translate("Table {number}", { number: t.number })} {t.status === "OCCUPIED" ? translate("(occupied)") : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        </div>
      )}

      {orderType === "TAKEAWAY" && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="pos-takeaway-name" className="text-xs font-medium text-muted-foreground">
              {translate("Customer name")}
            </label>
            <Input
              id="pos-takeaway-name"
              placeholder={translate("Customer name")}
              value={takeaway.customerName}
              onChange={(e) => onTakeawayChange({ ...takeaway, customerName: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="pos-takeaway-phone" className="text-xs font-medium text-muted-foreground">
              {translate("Phone")}
            </label>
            <Input
              id="pos-takeaway-phone"
              placeholder={translate("Phone")}
              inputMode="tel"
              value={takeaway.phone}
              onChange={(e) => onTakeawayChange({ ...takeaway, phone: e.target.value })}
            />
          </div>
          {takeaway.phone.trim() !== "" && takeaway.phone.trim().length < 6 && (
            <p className="text-xs text-muted-foreground">
              {translate("Add a valid phone number, or leave it blank.")}
            </p>
          )}
        </div>
      )}

      {orderType === "DELIVERY" && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="pos-delivery-address" className="text-xs font-medium text-muted-foreground">
              {translate("Delivery address")}
            </label>
            <Input
              id="pos-delivery-address"
              placeholder={translate("Delivery address")}
              value={delivery.address}
              onChange={(e) => onDeliveryChange({ ...delivery, address: e.target.value })}
            />
          </div>
          <SavedAddressPicker
            branchId={branchId}
            phone={delivery.phone}
            onPick={(address, pincode) => onDeliveryChange({ ...delivery, address, pincode })}
          />
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="pos-pincode" className="text-xs font-medium text-muted-foreground">
                {translate("Pincode")}
              </label>
              <Input
                id="pos-pincode"
                placeholder={translate("Pincode")}
                inputMode="numeric"
                value={delivery.pincode}
                onChange={(e) => onDeliveryChange({ ...delivery, pincode: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="pos-phone" className="text-xs font-medium text-muted-foreground">
                {translate("Phone")}
              </label>
              <Input
                id="pos-phone"
                placeholder={translate("Phone")}
                inputMode="tel"
                value={delivery.phone}
                onChange={(e) => onDeliveryChange({ ...delivery, phone: e.target.value })}
              />
            </div>
          </div>
          {deliveryTouched && !deliveryReady && (
            <p className="text-xs text-muted-foreground">
              {translate("Add an address (5+ characters) and phone number (6+) to send this order.")}
            </p>
          )}
        </div>
      )}

      {orderType !== "DINE_IN" && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <Clock className="h-4 w-4 text-muted-foreground" aria-hidden />
              {translate("Schedule for later")}
            </span>
            <Switch
              checked={showSchedule}
              onCheckedChange={(v) => {
                setShowSchedule(v);
                if (v) {
                  setMinSchedule(
                    new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
                      .toISOString()
                      .slice(0, 16),
                  );
                }
                if (!v && scheduledFor) onScheduledForChange("");
              }}
              aria-label={translate("Schedule for later")}
            />
          </div>
          {showSchedule && (
            <div className="flex items-center gap-2">
              <Input
                type="datetime-local"
                className="flex-1"
                aria-label={translate("Schedule for later")}
                min={minSchedule}
                value={scheduledFor}
                onChange={(e) => onScheduledForChange(e.target.value)}
              />
              {scheduledFor && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  aria-label={translate("Clear scheduled time")}
                  onClick={() => {
                    onScheduledForChange("");
                    setShowSchedule(false);
                  }}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {checkingTable && (
        <p role="status" className="rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
          {translate("Checking this table's open bills…")}
        </p>
      )}
      {openBills && openBills.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="group" aria-label={translate("Open bills on this table")}>
          <span>{translate("{count} open bills here — add to:", { count: openBills.length })}</span>
          {openBills.map((b) => (
            <Button
              key={b.id}
              type="button"
              size="sm"
              variant={b.id === selectedBillId ? "default" : "outline"}
              className="h-7 px-2 text-xs"
              aria-pressed={b.id === selectedBillId}
              onClick={() => onSelectBill?.(b.id)}
            >
              #{b.orderNumber}
            </Button>
          ))}
        </div>
      )}
      {existingOrderNumber && (
        <div className="rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
          <span>{translate("This table already has open order")} <span className="font-medium text-foreground">#{existingOrderNumber}</span>
            {lines.length > 0 && translate(" — these items will be added to it as a new round.")}
          </span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {lines.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <ShoppingCart className="h-8 w-8 opacity-40" />
            <p className="text-sm">{translate("Cart is empty")}</p>
            <p className="text-xs">{translate("Tap a menu item or scan a barcode to add it")}</p>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {lines.map((line) => {
              const name = cartLineName(line, translate);
              return (
                <div key={line.key} className="flex items-start justify-between gap-3 py-3">
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">{name}</p>
                    <PauseBadge label={pauseLabels.get(line.menuItemId)} />
                    {line.modifierLabel && (
                      <p className="text-xs text-muted-foreground">{line.modifierLabel}</p>
                    )}
                    {line.allergyNote ? (
                      <p className="text-xs font-semibold text-destructive">
                        {line.seatNumber != null
                          ? t("ALLERGY — Seat {seat}: {note} — please confirm with server", { seat: line.seatNumber, note: line.allergyNote })
                          : t("ALLERGY: {note} — please confirm with server", { note: line.allergyNote })}
                      </p>
                    ) : line.seatNumber != null ? (
                      <p className="text-xs text-muted-foreground">{t("Seat {number}", { number: line.seatNumber })}</p>
                    ) : null}
                    {courses.length > 0 && onCourseChange && (
                      <Select
                        value={line.courseId ?? ""}
                        onValueChange={(v) => onCourseChange(line.key, v || undefined)}
                      >
                        <SelectTrigger className="mt-1 h-8 w-40 text-xs" aria-label={translate("Course")}>
                          <SelectValue placeholder={translate("No course")} />
                        </SelectTrigger>
                        <SelectContent>
                          {courses.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    <p className="mt-1 text-sm font-medium tabular-nums text-foreground">
                      {fmt.currency(
                        line.unitPrice *
                          line.quantity *
                          (1 - (line.discountPercent ?? 0) / 100),
                      )}
                      {line.discountPercent ? (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {translate("{pct}% off", { pct: line.discountPercent })}
                        </span>
                      ) : null}
                    </p>
                    {onLineDiscount && (
                      <label className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                        {translate("Item discount %")}
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          inputMode="decimal"
                          className="h-8 w-16"
                          aria-label={translate("Item discount percent for {name}", { name })}
                          value={line.discountPercent ?? ""}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            const pct = raw === "" ? undefined : Math.min(100, Math.max(0, Number(raw)));
                            onLineDiscount(line.key, Number.isFinite(pct as number) ? pct : undefined);
                          }}
                        />
                      </label>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {/* Weighed lines are quantity-1 by construction; the
                        weight itself is the quantity. */}
                    {line.weightGrams == null && (
                      <>
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-11 w-11"
                          aria-label={translate("Remove one {name}", { name })}
                          onClick={() => onDecrement(line.key)}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <span className="w-8 text-center text-sm tabular-nums" aria-label={translate("Quantity")}>{line.quantity}</span>
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-11 w-11"
                          aria-label={translate("Add one {name}", { name })}
                          disabled={pauseLabels.has(line.menuItemId)}
                          onClick={() => onIncrement(line.key)}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 text-muted-foreground hover:text-destructive"
                      aria-label={translate("Delete {name} from cart", { name })}
                      onClick={() => onRemove(line.key)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-border pt-4">
        {lines.length > 0 && (
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              {taxMode === "EXCLUSIVE" ? translate("Subtotal (tax added on bill)") : translate("Subtotal (incl. tax)")}
            </span>
            <span className="font-semibold tabular-nums text-foreground">
              {fmt.currency(subtotal)}
            </span>
          </div>
        )}
        {hasPaused && <p role="status" className="text-sm text-warning">{t("menu.removePaused")}</p>}
        <Button className="h-11 w-full" disabled={!canSubmit} onClick={onSubmit}>
          {isSubmitting
            ? translate(ticketMode === "BILL_ONLY" ? "Saving bill…" : "Sending to kitchen…")
            : existingOrderNumber
              ? translate(ticketMode === "BILL_ONLY" ? "Add to order & save bill" : "Add to order & send to kitchen")
              : translate(ticketMode === "BILL_ONLY" ? "Save bill" : "Send to kitchen")}
        </Button>
        {onViewExistingOrder && existingOrderNumber && (
          <Button type="button" variant="outline" className="h-11 w-full" onClick={onViewExistingOrder}>{translate("View bill #{existingOrderNumber} & take payment", { existingOrderNumber })}</Button>
        )}
      </div>
    </div>
  );
}
