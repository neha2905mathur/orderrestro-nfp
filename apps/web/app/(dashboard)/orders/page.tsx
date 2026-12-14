"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { type Translate, useI18n } from "@/lib/i18n/context";
import { BellRing, BellOff, Clock, PackageCheck, Trash2, Wallet, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, useMemo, useState } from "react";
import { CancelRequestsCard } from "@/components/orders/cancel-requests-card";
import { OrdersAlertsBanner } from "@/components/orders/alerts-banner";
import { ScanOrderInput } from "@/components/orders/scan-order-input";
import { DeleteOrdersDialog } from "@/components/orders/delete-orders-dialog";
import { ExportOrdersButton, ImportOrdersDialog } from "@/components/orders/orders-import-export";
import { ChannelBadge, TypeBadge } from "@/components/orders/channel-badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import {
  useManagedOrders,
  useReleaseOrder,
  type ManagedOrder,
  type OrderChannel,
  type OrderTab,
} from "@/hooks/use-orders";
import { useKdsTickets, useUpdateKotStatus } from "@/hooks/use-kds";
import { ordersVoiceSave, ordersVoiceSaved, useOrdersVoice } from "@/hooks/use-orders-voice";
import { installAudioUnlock } from "@/lib/audio-unlock";
import { openEntity } from "@/lib/entity-events";
import { cn } from "@/lib/utils";

type ViewTab = "open" | OrderTab;
const TABS: { key: ViewTab; label: string }[] = [
  { key: "open", label: "All open orders" },
  { key: "pending", label: "New (to accept)" },
  { key: "active", label: "In progress" },
  { key: "history", label: "History" },
];

// One chip = one filter. Online/Offline filter by channel, the rest by how
// the order is fulfilled.
const FILTERS: { key: string; label: string; channel?: OrderChannel; type?: string }[] = [
  { key: "all", label: "All" },
  { key: "online", label: "Online", channel: "ONLINE" },
  { key: "offline", label: "Offline", channel: "STAFF" },
  { key: "takeaway", label: "Takeaway", type: "TAKEAWAY" },
  { key: "delivery", label: "Delivery", type: "DELIVERY" },
  { key: "dinein", label: "Dine-in", type: "DINE_IN" },
];

const chip = (on: boolean) =>
  cn(
    "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
    on
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border text-muted-foreground hover:bg-secondary",
  );

function timeAgo(t: Translate, iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return t("just now");
  if (m < 60) return t("{m}m ago", { m });
  const h = Math.round(m / 60);
  return h < 24 ? t("{h}h ago", { h }) : t("{round}d ago", { round: Math.round(h / 24) });
}

function OrdersView() {
  const { t: translate } = useI18n();
  const queryClient = useQueryClient();
  const { branchId } = useBranch();
  // Deep links from the dashboard (?tab=history&filter=online) pick the
  // starting view; after that the chips and tabs drive it as before.
  const params = useSearchParams();
  const [tab, setTab] = useState<ViewTab>(() => {
    const t = params.get("tab");
    return TABS.some((x) => x.key === t) ? (t as ViewTab) : "open";
  });
  const [filterKey, setFilterKey] = useState(() => {
    const f = params.get("filter");
    return FILTERS.some((x) => x.key === f) ? (f as string) : "all";
  });
  const filter = FILTERS.find((f) => f.key === filterKey) ?? FILTERS[0];
  // History: any day or range (not just the last week) plus bill / guest search.
  const [hist, setHist] = useState({ from: "", to: "", q: "" });
  const { data: listedOrders, isLoading: loadingList, isError: listError, refetch: refetchList } =
    useManagedOrders(branchId, tab === "open" ? "active" : tab, filter.channel, filter.type, hist);
  const { data: incomingOrders, isLoading: loadingIncoming, isError: incomingError, refetch: refetchIncoming } =
    useManagedOrders(tab === "open" ? branchId : null, "pending", filter.channel, filter.type);
  const [paymentFilter, setPaymentFilter] = useState<"all" | "paid" | "unpaid">("all");
  const isLoading = loadingList || (tab === "open" && loadingIncoming);
  const combined = new Map((tab === "open" ? incomingOrders ?? [] : []).map((o) => [o.id, o]));
  for (const order of listedOrders ?? []) combined.set(order.id, order);
  const orders = [...combined.values()]
    .filter((o) => paymentFilter === "all" || (paymentFilter === "paid"
      ? o.status === "PAID" : o.status === "OPEN" || o.status === "BILLED"))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const { data: pendingOrders } = useManagedOrders(branchId, "pending");
  const pendingCount = pendingOrders?.length ?? 0;
  // New orders arrive either as "to accept" or straight into "in progress"
  // (a branch that auto-accepts). The voice listens to both, so a QR order is
  // read out loud whichever queue it lands in.
  const { data: activeForVoice } = useManagedOrders(branchId, "active");

  // Kitchen voice: reads each new pending order aloud on this device. On by
  // default and remembered, because the owner wants alerts that never switch
  // themselves off; the chip below is the only way to silence it.
  const [voiceOn, setVoiceOn] = useState(false);
  useEffect(() => setVoiceOn(ordersVoiceSaved()), []);
  // Browsers only allow sound after the first touch: unlock on the first tap so
  // the very first new order of the day is already read out loud.
  useEffect(() => installAudioUnlock(), []);
  const voiceQueue = useMemo(
    () => [...(pendingOrders ?? []), ...(activeForVoice ?? [])],
    [pendingOrders, activeForVoice],
  );
  useOrdersVoice(voiceQueue, voiceOn);
  const toggleVoice = () =>
    setVoiceOn((on) => {
      ordersVoiceSave(!on);
      return !on;
    });

  // Kitchen handover: tickets the kitchen marked Ready, grouped per order.
  // An order lands here only when every active ticket for it is Ready, and
  // leaves when the front desk marks it delivered (the tickets' Served step).
  const { data: kdsTickets } = useKdsTickets(branchId, "", tab === "active");
  const updateKot = useUpdateKotStatus(branchId);
  const readyOrders = useMemo(() => {
    if (tab !== "active" || !kdsTickets) return [];
    const byOrder = new Map<string, typeof kdsTickets>();
    for (const ticket of kdsTickets) {
      const list = byOrder.get(ticket.orderId) ?? [];
      list.push(ticket);
      byOrder.set(ticket.orderId, list);
    }
    return [...byOrder.values()]
      .filter((tickets) => tickets.every((tk) => tk.status === "READY"))
      .map((tickets) => ({
        orderId: tickets[0].orderId,
        orderNumber: tickets[0].order.orderNumber,
        where: tickets[0].order.table
          ? `${tickets[0].order.table.name ?? `Table ${tickets[0].order.table.number}`}`
          : (tickets[0].order.guestName ?? tickets[0].order.orderNumber),
        summary: tickets
          .flatMap((tk) => tk.items)
          .map((i) => `${i.orderItem.quantity}× ${i.orderItem.nameSnapshot}`)
          .join(", "),
        tickets,
      }));
  }, [kdsTickets, tab]);

  // Admin-only multi-select delete of finished transactions (History tab).
  const { data: me } = useCurrentUser();
  const canDelete =
    hasPermission(me?.user, "orders.delete") &&
    ["OWNER", "ADMINISTRATOR"].includes(me?.user.roleName ?? "");
  const canRecordPayment = hasPermission(me?.user, "bills.print");
  const selectable = canDelete && tab === "history";
  const finished = (orders ?? []).filter((o) => o.status === "PAID" || o.status === "CANCELLED");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const visibleSelected = finished.filter((o) => selected.has(o.id)).map((o) => o.id);
  const selectedPaidCount = finished.filter((o) => selected.has(o.id) && o.status === "PAID").length;
  const allSelected = finished.length > 0 && visibleSelected.length === finished.length;
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(finished.map((o) => o.id)));

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{translate("Orders")}</h1>
        <p className="text-sm text-muted-foreground">
          {translate("Manage open orders, record payments, and find past bills.")}
        </p>
      </div>

      <ScanOrderInput branchId={branchId} />

      <OrdersAlertsBanner />

      <CancelRequestsCard branchId={branchId ?? ""} />

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => {
              setTab(t.key);
              setPaymentFilter("all");
              setSelected(new Set());
            }} aria-pressed={tab === t.key} className={chip(tab === t.key)}>
            {translate(t.label)}
            {t.key === "pending" && pendingCount > 0 && (
              <span className="ml-2 rounded-full bg-destructive px-1.5 text-xs text-destructive-foreground">
                {pendingCount}
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          onClick={toggleVoice}
          className={chip(voiceOn)}
          aria-pressed={voiceOn}
          title={translate("Read every new order out loud on this device")}
        >
          {voiceOn ? <BellRing className="mr-1.5 h-3.5 w-3.5" aria-hidden /> : <BellOff className="mr-1.5 h-3.5 w-3.5" aria-hidden />}
          {voiceOn ? translate("Voice on") : translate("Voice off")}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilterKey(f.key)}
            className={cn(chip(filterKey === f.key), "py-1 text-xs")}
          >
            {translate(f.label)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label={translate("Payment status")}>
        {([ ["all", "Any payment status"], ["paid", "Paid"], ["unpaid", "Unpaid"] ] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={paymentFilter === key}
            onClick={() => { setPaymentFilter(key); setSelected(new Set()); }}
            className={cn(chip(paymentFilter === key), "py-1 text-xs")}>
            {translate(label)}
          </button>
        ))}
      </div>
      {(listError || (tab === "open" && incomingError)) && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span>{translate("Some orders could not be loaded.")}</span>
          <Button variant="outline" size="sm" onClick={() => {
            void refetchList();
            if (tab === "open") void refetchIncoming();
          }}>{translate("Retry")}</Button>
        </div>
      )}

      {tab === "history" && (
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label={translate("History from date")} type="date" className="w-40" value={hist.from} onChange={(e) => setHist({ ...hist, from: e.target.value, to: hist.to || e.target.value })} />
          <Input aria-label={translate("History to date")} type="date" className="w-40" value={hist.to} onChange={(e) => setHist({ ...hist, to: e.target.value, from: hist.from || e.target.value })} />
          <Input aria-label={translate("Search bills")} placeholder={translate("Bill number or guest")} className="w-56" value={hist.q} onChange={(e) => setHist({ ...hist, q: e.target.value })} />
          {(hist.from || hist.q) && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setHist({ from: "", to: "", q: "" })}>
              {translate("Last 7 days")}
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            {hist.from ? translate("{value} bills", { value: orders?.length ?? 0 }) : translate("Showing the last 7 days")}
            {orders && orders.length >= 500 ? translate(" (first 500 — narrow the dates)") : ""}
          </span>
          {canDelete && (
            <span className="ml-auto flex gap-2">
              <ExportOrdersButton branchId={branchId} from={hist.from || undefined} to={hist.to || undefined} />
              <ImportOrdersDialog branchId={branchId} onImported={() => queryClient.invalidateQueries({ queryKey: ["orders"] })} />
            </span>
          )}
        </div>
      )}

      {selectable && finished.length > 0 && (
        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label={translate("Select all transactions")} />{translate("Select all {count}", { count: finished.length })}</label>
      )}

      {tab === "active" && readyOrders.length > 0 && (
        <Card className="flex flex-col gap-2 border-green-600/40 bg-green-600/5 p-4">
          <p className="text-sm font-semibold text-foreground">{translate("Ready orders")}</p>
          <p className="text-xs text-muted-foreground">
            {translate("The kitchen has these ready. Mark them delivered once handed over.")}
          </p>
          {readyOrders.map((g) => (
            <div key={g.orderId} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  #{g.orderNumber} · {g.where}
                </p>
                <p className="truncate text-xs text-muted-foreground">{g.summary}</p>
              </div>
              <Button
                size="sm"
                className="shrink-0"
                disabled={updateKot.isPending}
                onClick={async () => {
                  try {
                    await Promise.all(g.tickets.map((tk) => updateKot.mutateAsync({ id: tk.id, status: "SERVED" })));
                    queryClient.invalidateQueries({ queryKey: ["orders"] });
                  } catch {
                    // The kds refetch (onSettled) shows where the ticket really is.
                  }
                }}
              >
                <PackageCheck className="mr-1.5 h-4 w-4" aria-hidden /> {translate("Mark delivered")}
              </Button>
            </div>
          ))}
        </Card>
      )}

      <Card className="flex flex-col divide-y divide-border p-2">
        {isLoading ? (
          <div className="flex flex-col gap-2 p-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
        ) : orders && orders.length > 0 ? (
          orders.map((o) => (
            <OrderRow
              key={o.id}
              order={o}
              selectable={selectable && (o.status === "PAID" || o.status === "CANCELLED")}
              selected={selected.has(o.id)}
              onToggle={() => toggle(o.id)}
              onRecordPayment={canRecordPayment && o.status === "OPEN" &&
                o.acceptance !== "PENDING" && o.acceptance !== "REJECTED" &&
                o.payIntent !== "ONLINE" && !o.heldForPayment && o.items.length > 0
                ? () => openEntity("Order", o.id) : undefined}
            />
          ))
        ) : (
          <div className="flex flex-col items-center gap-1 py-16 text-center">
            <p className="text-sm font-medium text-foreground">
              {tab === "pending" ? translate("No orders waiting for you") : translate("No orders here")}
            </p>
            <p className="text-sm text-muted-foreground">
              {translate("New online orders appear here with a sound alert.")}
            </p>
          </div>
        )}
      </Card>

      {/* Floating bar: transform/opacity only, instant under reduced motion */}
      <div
        aria-hidden={visibleSelected.length === 0}
        className={cn(
          "pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
          visibleSelected.length > 0 ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2.5 shadow-[0_12px_32px_rgba(23,21,34,0.14)]",
            visibleSelected.length > 0 && "pointer-events-auto",
          )}
        >
          <span className="text-sm font-medium tabular-nums text-foreground" aria-live="polite">{translate("{count} selected", { count: visibleSelected.length })}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            tabIndex={visibleSelected.length > 0 ? 0 : -1}
            onClick={() => setSelected(new Set())}
          >
            <X className="h-4 w-4" aria-hidden /> {translate("Clear")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            tabIndex={visibleSelected.length > 0 ? 0 : -1}
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2 className="h-4 w-4" aria-hidden /> {translate("Delete")}
          </Button>
        </div>
      </div>

      <DeleteOrdersDialog
        branchId={branchId}
        orderIds={visibleSelected}
        paidCount={selectedPaidCount}
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onDeleted={() => setSelected(new Set())}
      />
    </div>
  );
}

function OrderRow({
  order,
  selectable,
  selected,
  onToggle,
  onRecordPayment,
}: {
  order: ManagedOrder;
  selectable: boolean;
  selected: boolean;
  onToggle: () => void;
  onRecordPayment?: () => void;
}) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const name = order.guestName ?? order.customer?.name ?? t("Walk-in guest");
  const displayName = order.guestPhone ? `${name} · ${order.guestPhone}` : name;
  const summary = order.items.map((i) => `${i.quantity}× ${i.nameSnapshot}`).join(", ");
  const rejected = order.acceptance === "REJECTED";
  const { branchId } = useBranch();
  const release = useReleaseOrder(branchId);
  return (
    <div
      className={cn(
        "flex items-start gap-1 rounded-lg transition-colors duration-150 motion-reduce:transition-none",
        selected && "bg-primary/5",
      )}
    >
      {selectable && (
        <div className="flex h-full items-center py-4 pl-4">
          <Checkbox
            checked={selected}
            onCheckedChange={onToggle}
            aria-label={t("Select transaction #{orderNumber}", { orderNumber: order.orderNumber })}
          />
        </div>
      )}
    <div className="flex flex-1 items-start justify-between gap-4 rounded-lg px-4 py-3 transition hover:bg-secondary/50">
      <div
        role="button"
        tabIndex={0}
        onClick={() => openEntity("Order", order.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openEntity("Order", order.id);
          }
        }}
        className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-left"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">#{order.orderNumber}</span>
          <span className="text-sm text-foreground">{displayName}</span>
          <ChannelBadge channel={order.channel} />
          <TypeBadge type={order.type} />
          {order.status === "PAID" && <Badge variant="secondary">{t("Paid")}</Badge>}
          {(order.status === "OPEN" || order.status === "BILLED") && (
            <Badge variant="outline">{t("Unpaid")}</Badge>
          )}
          {order.acceptance === "PENDING" && (
            <Badge className="font-normal">{t("Needs action")}</Badge>
          )}
          {order.status === "OPEN" && order.payIntent === "CASH" && (
            <Badge variant="outline" className="border-warning font-normal text-warning">{t("Cash due at register")}</Badge>
          )}
          {order.status === "OPEN" && order.heldForPayment && (
            <>
              <Badge variant="outline" className="border-warning font-normal text-warning">{t("Waiting for online payment")}</Badge>
            </>
          )}
          {rejected && <Badge variant="secondary" className="font-normal">{t("Rejected")}</Badge>}
          {!rejected && order.status === "CANCELLED" && (
            <Badge variant="secondary" className="font-normal">{t("Cancelled")}</Badge>
          )}
        </div>
        <span className="truncate text-xs text-muted-foreground">{summary}</span>
        {order.type === "DELIVERY" && order.deliveryAddress && (
          <span className="truncate text-xs text-muted-foreground">
            📍 {order.deliveryAddress}
            {order.deliveryLat != null ? t(" · location shared") : ""}
          </span>
        )}
      </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {onRecordPayment && (
          <Button size="xs" onClick={onRecordPayment}>
            <Wallet className="h-3 w-3" aria-hidden /> {t("Record payment")}
          </Button>
        )}
        {order.status === "OPEN" && order.heldForPayment && (
          <Button
            size="xs"
            variant="outline"
            disabled={release.isPending}
            onClick={() => release.mutate(order.id)}
          >
            {t("Send to kitchen anyway")}
          </Button>
        )}
        <span className="text-sm font-medium tabular-nums text-foreground">
          {fmt.currency(order.totalAmount)}
        </span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="h-3 w-3" /> {timeAgo(t, order.createdAt)}
        </span>
      </div>
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <OrdersView />
    </Suspense>
  );
}
