"use client";

import { combineAllergenSummaries, type AllergenSummary as AllergenInfo } from "@nodedr-restaurant/types";
import { AllergenSummary } from "@/components/allergens/allergen-summary";
import { Banknote, BellRing, CheckCircle2, ChefHat, Clock, Loader2, Minus, MoreVertical, Moon, Plus, Receipt, Smartphone, Sun, UtensilsCrossed, XCircle } from "lucide-react";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { PauseBadge } from "@/components/menu/pause-badge";
import { useMenuPauseLabels } from "@/hooks/use-menu-pauses";
import { withReportedMenuPauses } from "@/lib/menu-pauses";
import { RatingCard } from "@/components/order/rating-card";
import { TimePassCard } from "@/components/order/time-pass";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { ModifierPickerDialog } from "@/components/pos/modifier-picker-dialog";
import { PopBurst } from "@/components/order/pop-burst";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { api, ApiError } from "@/lib/api";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { playSuccessChime, playWarningSound, vibrateSuccess } from "@/lib/celebrate";
import { pushSupported, subscribeToPush } from "@/lib/web-push";
import { formatCurrency } from "@/lib/format";
import { toInclusivePrice } from "@/lib/pricing-preview";
import { uuid } from "@/lib/uuid";

interface PublicMenuItem {
  allergenInformation?: AllergenInfo;
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  customerPhotos?: string[];
  price: string;
  halfPrice: string | null;
  taxRatePercent: string;
  pausedUntil: string | null;
  isVeg: boolean;
  modifierGroups: {
    modifierGroup: {
      id: string;
      name: string;
      minSelect: number;
      maxSelect: number;
      isRequired: boolean;
      modifiers: { allergenInformation?: AllergenInfo; id: string; name: string; priceAdjustment: string; isDefault: boolean }[];
    };
  }[];
}

// One cart line = an item plus its chosen options; the same item with
// different options is a separate line.
interface CartLine {
  key: string;
  menuItemId: string;
  modifierIds: string[];
  label: string;
  unitPrice: number;
  quantity: number;
  portion: "HALF" | "FULL";
  hasHalf: boolean;
}

interface PublicStatus {
  order: {
    id: string;
    orderNumber?: string;
    status: string;
    cancelSource?: "STAFF" | "CUSTOMER" | "KITCHEN_REJECTED" | "ONLINE_DECLINED" | null;
    acceptance?: string;
    paid: boolean;
    payIntent?: "CASH" | "ONLINE" | null;
    heldForPayment?: boolean;
    kitchen: "WAITING_PAYMENT" | "SENT" | "NEW" | "PREPARING" | "READY" | "SERVED";
    lastPayment?: "CREATED" | "SUCCEEDED" | "FAILED" | "EXPIRED" | "NEEDS_REVIEW" | null;
    paged: boolean;
    cancelRequest?: { status: string; requestedAt: string; decidedAt: string | null; note: string | null } | null;
    items?: { id: string; menuItemId: string; nameSnapshot: string; quantity: number; status: string }[];
  } | null;
  // True when the table is not Available and this device holds no valid
  // session grant: another guest is using the table right now.
  tableInUse?: boolean;
  openRequests: ("WAITER" | "BILL")[];
}

const ITEM_STATUS_LABEL: Record<string, string> = {
  NEW: "order.received",
  ACCEPTED: "order.received",
  PREPARING: "order.preparing",
  READY: "order.ready",
  SERVED: "order.served",
  CANCELLED: "order.cancelled",
};

interface PublicMenuCategory {
  id: string;
  name: string;
  items: PublicMenuItem[];
}

interface PublicMenuResponse {
  branchName: string;
  timezone: string;
  currency: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  tableName: string;
  categories: PublicMenuCategory[];
  payments?: { cash: boolean; online: boolean };
  session?: { required: boolean };
}

// Customer pages get the light-first green look: these custom properties turn
// every primary-colored element (buttons, chips, the selected payment card)
// green without touching the staff dashboard theme.
const GREEN_ACCENT = "[--primary:#16A34A] [--primary-hover:#15803D] dark:[--primary:#22C55E] dark:[--primary-hover:#16A34A]";

// Three-dot menu on the customer page: dark/light choice, kept by next-themes.
function CustomerOptionsMenu() {
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("order.moreOptions")}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
      >
        <MoreVertical className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
          {resolvedTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          {resolvedTheme === "dark" ? t("order.lightMode") : t("order.darkMode")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function PublicMenuPage({
  params,
}: {
  params: Promise<{ qrToken: string }>;
}) {
  const { qrToken } = use(params);
  const { t, locale } = useI18n();
  const nameStorageKey = `qr-guest-name:${qrToken}`;
  const phoneStorageKey = `qr-guest-phone:${qrToken}`;
  const orderStorageKey = `qr-order:${qrToken}`;
  const awaitPayKey = `qr-await-pay:${qrToken}`;
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pickerItem, setPickerItem] = useState<PublicMenuItem | null>(null);
  const queryClient = useQueryClient();
  const [placed, setPlaced] = useState<{ orderNumber: string; at: number } | null>(null);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [checkingOut, setCheckingOut] = useState(false);
  const [payChoice, setPayChoice] = useState<"CASH" | "ONLINE">("CASH");
  // Half/Full choice per menu item that offers both sizes.
  const [portionPick, setPortionPick] = useState<Record<string, "HALF" | "FULL">>({});
  const [payError, setPayError] = useState<string | null>(null);
  // One key per basket + payment choice, kept across retries so a double tap or a dropped connection cannot make a second order.
  const attempt = useRef<{ sig: string; key: string } | null>(null);
  // The table code the staff gave the guest is traded for a grant kept only in this tab. Old or copied QR photos have none.
  const sKey = `table-session:${qrToken}`;
  const [grant, setGrant] = useState<string | null>(null);
  // A verified tag tap (see /t/[ref]) is a short-lived proof of being at THIS table. The first order opens the table and the
  // server then hands back a normal session grant, which replaces it.
  const aKey = `table-access:${qrToken}`;
  const [access, setAccess] = useState<string | null>(null);
  const grantRef = useRef<string | null>(null); // the newest grant, readable in the same tick it arrives (payment starts right after the order)
  const [sessionMsg, setSessionMsg] = useState<string | null>(null);
  // Lounge on the congratulations screen only, until the order is served.
  const seenActiveOrder = useRef(false);
  const [orderDone, setOrderDone] = useState(false);
  // The congratulations screen opens when the kitchen ACCEPTS the order, not
  // at checkout: until then the guest stays on the menu and sees "awaiting
  // confirmation" in the order status card.
  const [awaitingAccept, setAwaitingAccept] = useState<string | null>(null);
  // The order THIS phone placed (id from the checkout receipt), so the page
  // can tell "my order" apart from someone else's tab on the same table.
  const [myOrderId, setMyOrderId] = useState<string | null>(null);
  // Online order whose payment is not confirmed yet: the screen waits or
  // shows "payment failed", never the congratulations screen.
  const [awaitingPay, setAwaitingPay] = useState<{ orderNumber: string; at: number } | null>(null);
  // Where the Razorpay return page sent us back: ?pay=success | failed.
  const [payReturn, setPayReturn] = useState<"success" | "failed" | null>(null);
  // A cancelled order gets a full red screen with a warning sound; the guest
  // dismisses it once, and it stays dismissed for that order.
  const [ackedCancelId, setAckedCancelId] = useState<string | null>(null);
  // "Cancel my order" - asked once before it happens, because it cannot be undone.
  const [cancelAsk, setCancelAsk] = useState(false);
  // Guest notifications for this order ("ready" on their own phone).
  const [notifyState, setNotifyState] = useState<"idle" | "asking" | "on" | "error">("idle");
  // A cancel request the guest sent because they could not cancel themselves.
  const [askStaff, setAskStaff] = useState(false);
  const cancelSoundPlayed = useRef(false);
  const hdr = (orderId?: string): RequestInit => {
    const g = grantRef.current ?? grant;
    const headers: Record<string, string> = {};
    if (orderId) {
      try { const ot = localStorage.getItem(`rating-token:${orderId}`); if (ot) headers["X-Order-Token"] = ot; } catch { /* storage blocked */ }
    }
    if (!headers["X-Order-Token"]) {
      // The token this phone got when it placed the table's running order:
      // proves "my own order" even after the table session was closed by the
      // staff freeing and re-marking the table.
      try {
        const mine = sessionStorage.getItem(orderStorageKey);
        if (mine) {
          const parsed = JSON.parse(mine) as { token?: string };
          if (parsed.token) headers["X-Order-Token"] = parsed.token;
        }
      } catch { /* storage blocked */ }
    }
    if (g) headers["X-Table-Session"] = g;
    if (access) headers["X-Table-Access"] = access;
    return Object.keys(headers).length ? { headers } : {};
  };
  const lostSession = (e: unknown) => {
    const code = e instanceof ApiError ? e.code : undefined;
    if (code === "TABLE_SESSION_REQUIRED" || code === "TABLE_SESSION_EXPIRED") {
      try { sessionStorage.removeItem(sKey); sessionStorage.removeItem(aKey); } catch { /* storage blocked */ }
      grantRef.current = null;
      setGrant(null);
      setAccess(null);
      setSessionMsg(e instanceof ApiError ? e.message : "order.sessionEnded");
      return true;
    }
    return false;
  };
  // Table QRs open ordering directly: the QR token itself is the secret, so no
  // staff code is ever needed. The code-entry box was removed at the owner's request.
  // A phone that scanned the rotating QR on the table screen arrives with ?j=<short-lived token>: trade it for this
  // phone's own grant, then take the token out of the address bar so it is not bookmarked or shared.
  const joinToken = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("j");
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!joinToken) return;
    let alive = true;
    (async () => {
      try {
        const r = await api.post<{ token: string }>(`/public/menu/${qrToken}/session`, { joinToken });
        if (!alive) return;
        try { sessionStorage.setItem(sKey, r.token); } catch { /* storage blocked */ }
        grantRef.current = r.token;
        setGrant(r.token);
        setSessionMsg(null);
      } catch (e) {
        if (alive) setScanMsg(e instanceof ApiError ? e.message : "order.joinFailed");
      }
      try { window.history.replaceState(null, "", window.location.pathname); } catch { /* ignore */ }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [nameDraft, setNameDraft] = useState("");
  const [phoneDraft, setPhoneDraft] = useState("");
  const [phoneError, setPhoneError] = useState(false);

  // Read any name saved earlier this session after mount, not in the state
  // initializer — sessionStorage isn't available during server rendering,
  // so reading it there would make the client's first render disagree with
  // the server-rendered HTML. This is the legitimate exception the
  // set-state-in-effect rule carves out for genuine external-system reads
  // (a browser storage API unavailable until after hydration), not the
  // derive-state-from-already-available-data anti-pattern it otherwise
  // flags.
  useEffect(() => {
    try {
      const g = sessionStorage.getItem(sKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (g) { grantRef.current = g; setGrant(g); }
      const a = sessionStorage.getItem(aKey);
      if (a) setAccess(a);
    } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      const mine = sessionStorage.getItem(orderStorageKey);
      if (mine) {
        const parsed = JSON.parse(mine) as { id?: string };
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (parsed.id) setMyOrderId(parsed.id);
      }
      const ap = sessionStorage.getItem(awaitPayKey);
      if (ap) {
        const parsed = JSON.parse(ap) as { orderNumber?: string; at?: number };
        // Only a fresh flag means "still paying": after a few minutes an
        // unconfirmed payment counts as failed, not as pending forever.
        if (parsed.orderNumber && parsed.at && Date.now() - parsed.at < 3 * 60_000) {
          setAwaitingPay({ orderNumber: parsed.orderNumber, at: parsed.at });
        } else {
          sessionStorage.removeItem(awaitPayKey);
        }
      }
      const u = new URL(window.location.href);
      const pay = u.searchParams.get("pay");
      if (pay === "success" || pay === "failed") {
        setPayReturn(pay);
        u.searchParams.delete("pay");
        window.history.replaceState(null, "", u.pathname + u.search);
      }
    } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(nameStorageKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setGuestName(saved);
      const savedPhone = sessionStorage.getItem(phoneStorageKey);
      if (savedPhone) setGuestPhone(savedPhone);
    } catch {
      // Storage can be blocked (private mode / embedded webview); the menu
      // still works with in-memory state only.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
  if (placed) {
      vibrateSuccess();
      playSuccessChime();
    }
  }, [placed]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["public-menu", qrToken],
    queryFn: () => api.get<PublicMenuResponse>(`/public/menu/${qrToken}`),
    retry: false,
    refetchInterval: (query) => query.state.data && !placed ? 15_000 : false,
  });
  const menuItems = useMemo(() => data?.categories.flatMap((category) => category.items), [data]);
  const pauseLabels = useMenuPauseLabels(menuItems, data?.timezone);
  const hasPaused = cart.some((line) => pauseLabels.has(line.menuItemId));
  const formatPrice = (amount: number | string) => formatCurrency(amount, data?.currency, LOCALE_TAGS[locale]);
  const displayPrice = (item: PublicMenuItem, extra = 0, portion?: "HALF" | "FULL") =>
    toInclusivePrice(
      Number(portion === "HALF" && item.halfPrice != null ? item.halfPrice : item.price) + extra,
      Number(item.taxRatePercent ?? 0),
      data?.taxMode ?? "INCLUSIVE",
    );

  // Live status of the table's tab and any pending waiter/bill request.
  const { data: status } = useQuery({
    queryKey: ["public-status", qrToken, grant],
    queryFn: () => api.get<PublicStatus>(`/public/menu/${qrToken}/status`, hdr()),
    refetchInterval: 8000,
    enabled: !!data,
  });

  const cancelledOrder =
    status?.order && (status.order.status === "CANCELLED" || status.order.acceptance === "REJECTED")
      ? status.order
      : null;
  const showCancelled = !!cancelledOrder && cancelledOrder.id !== ackedCancelId;
  // One live order per table: until it is delivered (served), this phone
  // cannot place another one.
  const activeOrder = status?.order && !cancelledOrder && status.order.kitchen !== "SERVED" ? status.order : null;

  useEffect(() => {
    if (showCancelled && !cancelSoundPlayed.current) {
      cancelSoundPlayed.current = true;
      playWarningSound();
      try { navigator.vibrate?.([120, 60, 120]); } catch { /* no haptics */ }
    }
    if (!showCancelled) cancelSoundPlayed.current = false;
  }, [showCancelled]);

  // Count this visit: once per page load with a known name + mobile, the
  // customer is merged by number and their scan count goes up in the admin
  // Customers list.
  const scanPinged = useRef(false);
  useEffect(() => {
    if (scanPinged.current || !guestName || !guestPhone) return;
    scanPinged.current = true;
    api.post(`/public/menu/${qrToken}/scan`, { name: guestName, phone: guestPhone }).catch(() => { /* counting is best-effort */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestName, guestPhone]);

  const requestService = useMutation({
    mutationFn: (type: "WAITER" | "BILL") => api.post(`/public/menu/${qrToken}/request`, { type }, hdr()),
    onError: (e) => { lostSession(e); },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] }),
  });

  const startOnlinePayment = async (orderId: string) => {
    setPayError(null);
    try {
      const pay = await api.post<{ checkoutUrl: string | null }>(`/public/menu/${qrToken}/orders/${orderId}/pay-online`, { origin: window.location.origin }, hdr(orderId));
      if (!pay.checkoutUrl) throw new Error("no link");
      window.location.href = pay.checkoutUrl;
    } catch (e) {
      setPayError(e instanceof ApiError ? e.message : "order.paymentPageFailed");
      void queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] });
    }
  };

  const payAtRegister = useMutation({
    mutationFn: (orderId: string) => api.post(`/public/menu/${qrToken}/orders/${orderId}/pay-cash`, undefined, hdr(orderId)),
    onSuccess: () => { setPayError(null); void queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] }); },
    onError: (e) => setPayError(e instanceof ApiError ? e.message : "order.changeFailed"),
  });

  // The guest calls their own order off before the kitchen starts it. The
  // server refuses once a ticket is cooking (staff then handle it) and once
  // money has been taken (that is a refund, not a cancel).
  const cancelMine = useMutation({
    mutationFn: (orderId: string) => api.post(`/public/menu/${qrToken}/orders/${orderId}/cancel`, {}, hdr(orderId)),
    onSuccess: () => {
      setCancelAsk(false);
      setPayError(null);
      setPlaced(null);
      setAwaitingAccept(null);
      setAwaitingPay(null);
      void queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] });
    },
    onError: (e) => {
      setCancelAsk(false);
      setPayError(e instanceof ApiError ? e.message : "order.cancelFailed");
      void queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] });
    },
  });

  // The guest asks a person to cancel, for the cases the app refuses: the money
  // is already taken, or the kitchen has started. Nothing here moves money.
  const requestCancel = useMutation({
    mutationFn: (orderId: string) =>
      api.post(`/public/menu/${qrToken}/orders/${orderId}/cancel-request`, {}, hdr(orderId)),
    onSuccess: () => {
      setAskStaff(false);
      setPayError(null);
      void queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] });
    },
    onError: (e) => {
      setAskStaff(false);
      setPayError(e instanceof ApiError ? e.message : "order.cancelFailed");
      void queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] });
    },
  });

  const enableOrderNotifications = async (orderId: string) => {
    setNotifyState("asking");
    try {
      const cfg = await api.get<{ enabled: boolean; publicKey: string }>("/push/web/config");
      if (!cfg.enabled || !cfg.publicKey) throw new Error("off");
      const sub = await subscribeToPush(cfg.publicKey);
      await api.post(
        `/public/menu/${qrToken}/orders/${orderId}/push-subscribe`,
        { endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
        hdr(orderId),
      );
      setNotifyState("on");
    } catch {
      setNotifyState("error");
    }
  };

  // One ask-then-cancel block, used on both waiting screens.
  const cancelBlock = (orderId: string) =>
    cancelAsk ? (
      <div className="mt-2 flex flex-col items-center gap-2">
        <p className="max-w-sm text-sm font-medium text-foreground">{t("order.cancelConfirmDesc")}</p>
        <div className="flex gap-2">
          <Button variant="destructive" className="h-11" disabled={cancelMine.isPending} onClick={() => cancelMine.mutate(orderId)}>
            {cancelMine.isPending ? t("order.cancelling") : t("order.cancelYes")}
          </Button>
          <Button variant="outline" className="h-11" onClick={() => setCancelAsk(false)}>{t("order.cancelNo")}</Button>
        </div>
      </div>
    ) : (
      <Button
        variant="ghost"
        className="mt-1 text-sm text-muted-foreground underline"
        disabled={cancelMine.isPending}
        onClick={() => { setPayError(null); setCancelAsk(true); }}
      >
        {t("order.cancelOrder")}
      </Button>
    );

  // Only an item that really has a half price carries a portion: the server
  // rejects a portion on a one-price item, and the cart's default "FULL" would
  // otherwise be sent for every dish.
  const items = cart.map((l) => ({
    menuItemId: l.menuItemId,
    quantity: l.quantity,
    modifierIds: l.modifierIds,
    ...(l.hasHalf ? { portion: l.portion } : {}),
  }));
  const orderRequest = { items, payment: payChoice, guestName, guestPhone };
  const placeOrder = useMutation({
    mutationFn: (body: typeof orderRequest) => {
      const sig = JSON.stringify(body);
      if (!attempt.current || attempt.current.sig !== sig) attempt.current = { sig, key: uuid() };
      return api.post<{ id: string; orderNumber: string; ratingToken?: string; sessionGrant?: string }>(`/public/menu/${qrToken}/order`, { ...body, idempotencyKey: attempt.current.key }, hdr());
    },
    onError: (e) => {
      lostSession(e);
      if (e instanceof ApiError && e.code === "TABLE_IN_USE") {
        void queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] });
      }
      if (e instanceof ApiError && e.code === "ITEM_UNAVAILABLE") {
        queryClient.setQueryData<PublicMenuResponse>(["public-menu", qrToken], (current) => withReportedMenuPauses(current, e.pausedItems));
        void queryClient.invalidateQueries({ queryKey: ["public-menu", qrToken] });
      }
    },
    onSuccess: async (order, request) => {
      attempt.current = null;
      if (order.sessionGrant) {
        // The order opened (or joined) the table: from now on this phone holds an ordinary session grant.
        try { sessionStorage.setItem(sKey, order.sessionGrant); sessionStorage.removeItem(aKey); } catch { /* storage blocked */ }
        grantRef.current = order.sessionGrant;
        setGrant(order.sessionGrant);
        setAccess(null);
      }
      try { if ((order as { ratingToken?: string }).ratingToken) localStorage.setItem(`rating-token:${order.id}`, (order as { ratingToken?: string }).ratingToken!); } catch { /* storage blocked */ }
      try {
        const rt = (order as { ratingToken?: string }).ratingToken;
        if (rt) sessionStorage.setItem(orderStorageKey, JSON.stringify({ id: order.id, token: rt }));
      } catch { /* storage blocked */ }
      seenActiveOrder.current = false;
      setOrderDone(false);
      setMyOrderId(order.id);
      setCheckingOut(false);
      setCart([]);
      // No congratulations yet: cash waits for the restaurant to accept,
      // online waits for Razorpay to confirm. The status poll flips the
      // screen green once that happens.
      if (request.payment === "ONLINE") {
        setAwaitingPay({ orderNumber: order.orderNumber, at: Date.now() });
        try { sessionStorage.setItem(awaitPayKey, JSON.stringify({ orderNumber: order.orderNumber, at: Date.now() })); } catch { /* storage blocked */ }
      } else {
        setAwaitingAccept(order.orderNumber);
      }
      queryClient.invalidateQueries({ queryKey: ["public-status", qrToken] });
      if (request.payment === "ONLINE") await startOnlinePayment(order.id);
    },
  });
  // The previous attempt may already be on the table's tab. Retrying the same
  // basket and payment choice recovers its receipt with the same idempotency key.
  const retryUnknownOrder = placeOrder.isError && JSON.stringify(placeOrder.variables) === JSON.stringify(orderRequest) &&
    (!(placeOrder.error instanceof ApiError) || placeOrder.error.status >= 500);
  const blockedByPause = hasPaused && !retryUnknownOrder;

  const confirmName = () => {
    const trimmed = nameDraft.trim();
    const phone = phoneDraft.replace(/\D/g, "").replace(/^91(?=[6-9]\d{9}$)/, "");
    if (!trimmed) return;
    if (!/^[6-9]\d{9}$/.test(phone)) {
      setPhoneError(true);
      return;
    }
    setPhoneError(false);
    try {
      sessionStorage.setItem(nameStorageKey, trimmed);
      sessionStorage.setItem(phoneStorageKey, phone);
    } catch {
      // Keep the details for this visit even when persistence is unavailable.
    }
    setGuestName(trimmed);
    setGuestPhone(phone);
  };

  const cartCount = cart.reduce((sum, l) => sum + l.quantity, 0);
  const cartTotal = cart.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
  const quantityOfItem = (itemId: string) =>
    cart.filter((l) => l.menuItemId === itemId).reduce((sum, l) => sum + l.quantity, 0);

  const addLine = (item: PublicMenuItem, modifierIds: string[], label: string, extra: number, portion: "HALF" | "FULL") => {
    if (pauseLabels.has(item.id) || activeOrder) return;
    const key = `${item.id}:${portion}:${[...modifierIds].sort().join(",")}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      return [
        ...prev,
        { key, menuItemId: item.id, modifierIds, label, unitPrice: displayPrice(item, extra, portion), quantity: 1, portion, hasHalf: item.halfPrice != null },
      ];
    });
  };
  const handleAdd = (item: PublicMenuItem) => {
    if (item.modifierGroups.length > 0) setPickerItem(item);
    else addLine(item, [], "", 0, portionPick[item.id] ?? "FULL");
  };
  const removeOne = (itemId: string) =>
    setCart((prev) => {
      const idx = [...prev].reverse().findIndex((l) => l.menuItemId === itemId);
      if (idx < 0) return prev;
      const at = prev.length - 1 - idx;
      return prev
        .map((l, i) => (i === at ? { ...l, quantity: l.quantity - 1 } : l))
        .filter((l) => l.quantity > 0);
    });

  if (error && (!data || (error instanceof ApiError && error.status === 404))) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`flex min-h-screen flex-col items-center justify-center gap-2 bg-background px-6 text-center ${GREEN_ACCENT}`}>
        <UtensilsCrossed className="h-10 w-10 text-muted-foreground" />
        <p className="text-lg font-medium text-foreground">{t("order.qrNotRecognized")}</p>
        <p className="text-sm text-muted-foreground">
          {error instanceof ApiError && error.status !== 404 ? t(error.message) : t("order.askStaffForHelp")}
        </p>
      </div>
    );
  }

  // The Table Lounge lives on the congratulations screen only, from order
  // confirmation until the order is served — not on the menu page.
  useEffect(() => {
    const o = status?.order;
    const sameOrder = !placed || !o?.orderNumber || o.orderNumber === placed.orderNumber;
    if (o && sameOrder) seenActiveOrder.current = true;
    const served = o?.kitchen === "SERVED";
    // A finished order must never re-open the confirmation screen: the status
    // endpoint keeps returning it for the rest of the visit, and every poll
    // would put the guest back on "Congratulations" with no way to order again.
    if (!placed && o && !cancelledOrder && !served) {
      const mine = myOrderId === o.id || awaitingAccept === o.orderNumber || awaitingPay?.orderNumber === o.orderNumber;
      // The congratulations screen opens only on real confirmation: the
      // restaurant accepted the cash order, or Razorpay confirmed the online
      // payment (the webhook marked the order paid).
      if (mine && (o.paid || o.acceptance === "ACCEPTED")) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- confirmation arrives from the polling query, not from render
        setPlaced({ orderNumber: o.orderNumber ?? "", at: Date.now() });
        setAwaitingAccept(null);
        setAwaitingPay(null);
        try { sessionStorage.removeItem(awaitPayKey); } catch { /* storage blocked */ }
        return;
      }
    }
    if (!placed) return;
    if ((sameOrder && served) || (seenActiveOrder.current && !o)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- terminal order state arrives from the polling query, not from render
      setOrderDone(true);
      // Served is the end of this order: go back to the menu so the next one
      // can be placed without a reload.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- terminal order state arrives from the polling query, not from render
      setPlaced(null);
    }
  }, [status, placed, awaitingAccept, awaitingPay, myOrderId, cancelledOrder, awaitPayKey]);

  const orderStatusCard = status?.order ? (
        <div className="mb-4 rounded-2xl border border-border p-4">
          {status.order.orderNumber && <p className="text-sm font-medium text-foreground">
            {t("order.orderNumber", { number: status.order.orderNumber })}
            {status.order.acceptance === "PENDING" && ` — ${t("order.awaitingConfirmation")}`}
          </p>}
          {status.order.paged && (
            <p role="alert" className="mt-2 rounded-xl bg-success/15 px-3 py-2 text-sm font-semibold text-foreground">{t("order.collect")}</p>
          )}
          <p className="mt-2 text-sm text-foreground" data-testid="order-state">
            {status.order.paid
              ? `${t("order.paid")} `
              : status.order.payIntent === "CASH"
                ? `${t("order.cashDue")} `
                : status.order.heldForPayment
                  ? `${t("order.waitingPayment")} `
                  : ""}
            {t(`order.kitchen.${status.order.kitchen}`)}
          </p>
          {status.order.paid && <div className="mt-3"><RatingCard orderId={status.order.id} items={status.order.items} /></div>}
          {!status.order.paid && status.order.payIntent === "ONLINE" && (
            <div className="mt-3 flex flex-col gap-2">
              {(status.order.lastPayment === "FAILED" || status.order.lastPayment === "EXPIRED") && (
                <p role="alert" className="text-sm text-destructive">
                  {status.order.lastPayment === "EXPIRED" ? t("order.paymentWindowClosed") : t("order.chargeFailed")}
                </p>
              )}
              {status.order.lastPayment === "NEEDS_REVIEW" && (
                <p role="alert" className="text-sm text-destructive">{t("order.chargeUnmatched")}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void startOnlinePayment(status.order!.id)}>{status.order.lastPayment === "FAILED" || status.order.lastPayment === "EXPIRED" ? t("order.retryPayment") : t("order.payNow")}</Button>
                <Button size="sm" variant="outline" className="border-foreground/40 text-foreground" disabled={payAtRegister.isPending} onClick={() => payAtRegister.mutate(status.order!.id)}>{t("order.payCounterInstead")}</Button>
              </div>
              {payError && <p role="alert" className="text-sm text-destructive">{t(payError)}</p>}
            </div>
          )}
          {status.order.items && <ul className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground">
            {status.order.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-3">
                <span>
                  {i.quantity} × {i.nameSnapshot}
                </span>
                <span>{Object.hasOwn(ITEM_STATUS_LABEL, i.status) ? t(ITEM_STATUS_LABEL[i.status]) : i.status}</span>
              </li>
            ))}
          </ul>}
        </div>
  ) : null;

  // Cancelled order: full red screen with a warning sound, until the guest
  // dismisses it (per order - a fresh order shows it again if cancelled too).
  if (showCancelled) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`flex min-h-screen flex-col items-center justify-center gap-4 bg-red-600 px-6 text-center text-white ${GREEN_ACCENT}`}>
        <div role="alert" aria-live="assertive" className="flex flex-col items-center gap-4">
          <XCircle className="h-16 w-16" aria-hidden />
          <p className="text-2xl font-bold">{t("order.cancelledTitle")}</p>
          {cancelledOrder?.orderNumber && (
            <p className="text-sm opacity-90">{t("order.orderNumber", { number: cancelledOrder.orderNumber })}</p>
          )}
          <p className="max-w-sm text-sm opacity-90">
            {cancelledOrder?.cancelSource === "CUSTOMER"
              ? t("order.cancelledByYou")
              : t("order.cancelledDesc")}
          </p>
          <Button
            variant="outline"
            className="mt-2 border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white"
            onClick={() => {
              if (cancelledOrder) setAckedCancelId(cancelledOrder.id);
              setPlaced(null);
              setOrderDone(false);
            }}
          >
            {t("order.orderAgain")}
          </Button>
        </div>
      </div>
    );
  }

  // The table is not Available and this device holds no valid session: the
  // guest at the table is still using it. This screen keeps polling every 8s,
  // so it opens by itself the moment the staff frees the table.
  if (status?.tableInUse) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center ${GREEN_ACCENT}`}>
        <div className="absolute right-4 top-4 flex items-center gap-1.5">
          <CustomerOptionsMenu />
          <LanguageSwitcher compact />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
        <img src="/logo.png" alt="Neha Food Point" className="h-16 w-16 rounded-2xl object-cover shadow-md" />
        <div role="status" className="flex flex-col items-center gap-3">
          <UtensilsCrossed className="h-12 w-12 text-muted-foreground" aria-hidden />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("order.tableInUseTitle")}</h1>
          <p className="max-w-sm text-sm text-muted-foreground">{t("order.tableInUseDesc")}</p>
          {data?.tableName && <p className="mt-1 inline-flex items-center rounded-full bg-primary/10 px-3 py-0.5 text-xs font-medium text-primary">{data.tableName}</p>}
        </div>
      </div>
    );
  }

  // My own live order and where it stands before it is confirmed.
  const myLiveOrder = status?.order && !cancelledOrder ? status.order : null;
  const isMine = !!myLiveOrder && (myOrderId === myLiveOrder.id || awaitingAccept === myLiveOrder.orderNumber || awaitingPay?.orderNumber === myLiveOrder.orderNumber);
  // Cash: a plain waiting screen until the restaurant accepts. Nothing else
  // on it: no menu, no back, no other options.
  const waitingConfirm = !placed && isMine && myLiveOrder!.acceptance === "PENDING";
  const onlineUnpaid = !placed && isMine && myLiveOrder!.payIntent === "ONLINE" && !myLiveOrder!.paid && myLiveOrder!.acceptance !== "PENDING";
  const paymentFailed = onlineUnpaid && payReturn !== "success" &&
    (payReturn === "failed" || myLiveOrder!.lastPayment === "FAILED" || myLiveOrder!.lastPayment === "EXPIRED" || !awaitingPay);
  const confirmingPayment = onlineUnpaid && !paymentFailed;

  if (waitingConfirm) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center ${GREEN_ACCENT}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
        <img src="/logo.png" alt="Neha Food Point" className="h-16 w-16 rounded-2xl object-cover shadow-md" />
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-3">
          <Loader2 className="h-10 w-10 animate-spin text-primary" aria-hidden />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("order.waitingConfirmTitle")}</h1>
          <p className="max-w-sm text-sm text-muted-foreground">{t("order.waitingConfirmDesc", { number: myLiveOrder!.orderNumber ?? "" })}</p>
          {!myLiveOrder!.paid && cancelBlock(myLiveOrder!.id)}
          {payError && <p role="alert" className="max-w-sm text-sm text-destructive">{t(payError)}</p>}
        </div>
      </div>
    );
  }

  if (confirmingPayment) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center ${GREEN_ACCENT}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
        <img src="/logo.png" alt="Neha Food Point" className="h-16 w-16 rounded-2xl object-cover shadow-md" />
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-3">
          <Loader2 className="h-10 w-10 animate-spin text-primary" aria-hidden />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("order.confirmingPaymentTitle")}</h1>
          <p className="max-w-sm text-sm text-muted-foreground">{t("order.confirmingPaymentDesc")}</p>
        </div>
      </div>
    );
  }

  if (paymentFailed) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center ${GREEN_ACCENT}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
        <img src="/logo.png" alt="Neha Food Point" className="h-16 w-16 rounded-2xl object-cover shadow-md" />
        <div role="alert" className="flex flex-col items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("order.paymentFailedTitle")}</h1>
          <p className="max-w-sm text-sm text-muted-foreground">{t("order.paymentFailedDesc")}</p>
          <div className="mt-2 flex flex-col gap-2">
            <Button
              className="h-11"
              onClick={() => {
                const at = Date.now();
                setAwaitingPay({ orderNumber: myLiveOrder!.orderNumber ?? "", at });
                setPayReturn(null);
                try { sessionStorage.setItem(awaitPayKey, JSON.stringify({ orderNumber: myLiveOrder!.orderNumber ?? "", at })); } catch { /* storage blocked */ }
                void startOnlinePayment(myLiveOrder!.id);
              }}
            >
              {t("order.checkoutAgain")}
            </Button>
            <Button
              variant="outline"
              className="h-11 border-foreground/40 text-foreground"
              disabled={payAtRegister.isPending}
              onClick={() => payAtRegister.mutate(myLiveOrder!.id)}
            >
              {t("order.payCounterInstead")}
            </Button>
          </div>
          {payError && <p role="alert" className="text-sm text-destructive">{t(payError)}</p>}
        </div>
      </div>
    );
  }

  if (placed) {
    // Full green congratulations screen with the 45-minute timeline and the
    // Time pass games inside it, live until the order is served.
    const kitchenStage = status?.order?.kitchen;
    const stageIdx = kitchenStage === "PREPARING" ? 1 : kitchenStage === "READY" ? 2 : kitchenStage === "SERVED" ? 3 : 0;
    const eta = new Date(placed.at + 45 * 60 * 1000);
    const etaTime = eta.toLocaleTimeString(LOCALE_TAGS[locale], { hour: "2-digit", minute: "2-digit" });
    const stages = [
      { icon: CheckCircle2, label: t("order.received") },
      { icon: ChefHat, label: t("order.preparing") },
      { icon: BellRing, label: t("order.ready") },
      { icon: UtensilsCrossed, label: t("order.served") },
    ];
    return (
      <div lang={LOCALE_TAGS[locale]} className={`min-h-screen bg-gradient-to-b from-green-600 via-green-700 to-green-800 px-6 py-10 text-white ${GREEN_ACCENT}`}>
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {t("order.orderPlacedAnnouncement", { number: placed.orderNumber })}
        </div>
        <div className="mx-auto flex max-w-lg flex-col items-center gap-3 text-center">
          <div className="relative flex h-16 w-16 items-center justify-center">
            <PopBurst />
            <CheckCircle2 className="h-16 w-16" aria-hidden />
          </div>
          <p className="text-3xl font-bold tracking-tight">{t("order.congrats")}</p>
          <p className="text-base opacity-95">
            {t("order.thankYouName", { name: guestName })}
          </p>
          <p className="text-sm opacity-90">
            {t("order.thanksMessage", { branch: data?.branchName ?? t("order.theKitchen") })}
          </p>
          <p className="text-xs opacity-80">
            {t("order.orderNumberSent", { number: placed.orderNumber })}
          </p>

          <div className="mt-3 flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-medium">
            <Clock className="h-4 w-4" aria-hidden />
            <span>{t("order.eta45", { time: etaTime })}</span>
          </div>

          <ol className="mt-4 flex w-full items-start" aria-label={t("order.progressLabel")}>
            {stages.map((stage, i) => {
              const Icon = stage.icon;
              const reached = i <= stageIdx;
              return (
                <li key={stage.label} className="flex flex-1 flex-col items-center gap-1.5">
                  <div className="flex w-full items-center">
                    <span className={`h-0.5 flex-1 ${i === 0 ? "bg-transparent" : i <= stageIdx ? "bg-white" : "bg-white/30"}`} aria-hidden />
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 ${reached ? "border-white bg-white text-green-700" : "border-white/40 text-white/50"}`}>
                      <Icon className="h-4.5 w-4.5" aria-hidden />
                    </span>
                    <span className={`h-0.5 flex-1 ${i === stages.length - 1 ? "bg-transparent" : i < stageIdx ? "bg-white" : "bg-white/30"}`} aria-hidden />
                  </div>
                  <span className={`text-[11px] leading-tight ${reached ? "font-semibold" : "text-white/60"}`}>{stage.label}</span>
                </li>
              );
            })}
          </ol>

          {orderStatusCard && status?.order && !status.order.paid && status.order.payIntent === "ONLINE" && (
            <div className="mt-3 w-full rounded-2xl bg-card p-3 text-left">{orderStatusCard}</div>
          )}
          <div className="mt-3 w-full text-left">
            <TimePassCard qrToken={qrToken} />
          </div>
          {!status?.order?.paid && (!kitchenStage || kitchenStage === "NEW") && (
            <div className="mt-1 flex flex-col items-center gap-2">
              {cancelAsk ? (
                <>
                  <p className="max-w-sm text-sm font-medium">{t("order.cancelConfirmDesc")}</p>
                  <div className="flex gap-2">
                    <Button variant="destructive" className="h-11" disabled={cancelMine.isPending} onClick={() => cancelMine.mutate((status?.order?.id ?? myOrderId)!)}>
                      {cancelMine.isPending ? t("order.cancelling") : t("order.cancelYes")}
                    </Button>
                    <Button variant="outline" className="h-11 border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => setCancelAsk(false)}>{t("order.cancelNo")}</Button>
                  </div>
                </>
              ) : (
                <Button variant="ghost" className="text-sm text-white/85 underline hover:bg-white/10 hover:text-white" onClick={() => { setPayError(null); setCancelAsk(true); }}>
                  {t("order.cancelOrder")}
                </Button>
              )}
              {payError && <p role="alert" className="max-w-sm text-sm font-medium">{t(payError)}</p>}
            </div>
          )}
          {status?.order?.cancelRequest && (
            <div className="mt-2 w-full rounded-2xl bg-white/15 px-4 py-3 text-sm" role="status">
              {status.order.cancelRequest.status === "PENDING" && <p>{t("order.cancelRequestSent")}</p>}
              {status.order.cancelRequest.status === "APPROVED" && (
                <p>{status.order.paid ? t("order.cancelApprovedRefund") : t("order.cancelApproved")}</p>
              )}
              {status.order.cancelRequest.status === "REJECTED" && <p>{t("order.cancelRejected")}</p>}
              {status.order.cancelRequest.note && <p className="mt-1 text-xs opacity-90">{status.order.cancelRequest.note}</p>}
            </div>
          )}
          {!status?.order?.cancelRequest && (status?.order?.paid || (!!kitchenStage && kitchenStage !== "NEW")) && (
            <div className="mt-1 flex flex-col items-center gap-2">
              {askStaff ? (
                <>
                  <p className="max-w-sm text-sm font-medium">{t("order.askStaffConfirm")}</p>
                  <div className="flex gap-2">
                    <Button variant="destructive" className="h-11" disabled={requestCancel.isPending} onClick={() => requestCancel.mutate((status?.order?.id ?? myOrderId)!)}>
                      {requestCancel.isPending ? t("order.cancelling") : t("order.cancelYes")}
                    </Button>
                    <Button variant="outline" className="h-11 border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => setAskStaff(false)}>{t("order.cancelNo")}</Button>
                  </div>
                </>
              ) : (
                <Button variant="ghost" className="text-sm text-white/85 underline hover:bg-white/10 hover:text-white" onClick={() => { setPayError(null); setAskStaff(true); }}>
                  {t("order.askStaffCancel")}
                </Button>
              )}
              {payError && <p role="alert" className="max-w-sm text-sm font-medium">{t(payError)}</p>}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {pushSupported() && notifyState !== "on" && (
              <Button
                variant="outline"
                className="border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white"
                disabled={notifyState === "asking"}
                onClick={() => void enableOrderNotifications((status?.order?.id ?? myOrderId)!)}
              >
                {notifyState === "asking" ? t("order.notifyAsking") : t("order.notifyReady")}
              </Button>
            )}
            {notifyState === "on" && <p className="text-xs opacity-90">{t("order.notifyOn")}</p>}
            {notifyState === "error" && <p className="text-xs opacity-90">{t("order.notifyFailed")}</p>}
          </div>
          <a className="text-sm underline opacity-90" href={`/order/${qrToken}/receipt/${status?.order?.id ?? myOrderId}`} target="_blank" rel="noreferrer">
            {t("order.receiptLink")}
          </a>
          <Button variant="outline" className="mt-3 border-white/70 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => setPlaced(null)}>
            {t("order.orderMore")}
          </Button>
        </div>
      </div>
    );
  }

  if (checkingOut && cartCount > 0) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`flex min-h-screen flex-col bg-background ${GREEN_ACCENT}`}>
        <div className="mx-auto w-full max-w-lg flex-1 px-5 py-6">
          <button type="button" className="mb-4 text-sm text-muted-foreground underline" onClick={() => setCheckingOut(false)}>← Back to menu</button>
          <h1 className="mb-1 text-xl font-semibold text-foreground">Checkout</h1>
          <p className="mb-4 text-sm text-muted-foreground">{data?.branchName}</p>
          <ul className="mb-4 flex flex-col gap-2 rounded-2xl border border-border p-4 text-sm">
            {cart.map((l) => (
              <li key={l.key} className="flex justify-between gap-3">
                <span>{l.quantity} × {data?.categories.flatMap((c) => c.items).find((i) => i.id === l.menuItemId)?.name ?? ""}{l.hasHalf ? ` (${t(l.portion === "HALF" ? "order.portionHalf" : "order.portionFull")})` : ""}{l.label ? ` (${l.label})` : ""}</span>
                <span>{formatPrice(l.unitPrice * l.quantity)}</span>
              </li>
            ))}
            <li className="mt-1 flex justify-between border-t border-border pt-2 font-semibold"><span>Total</span><span>{formatPrice(cartTotal)}</span></li>
          </ul>
          {data?.payments?.online ? (
            <fieldset aria-label={t("order.howPay")}>
              <legend className="mb-2 text-sm font-medium text-foreground">{t("order.howPay")}</legend>
              <div className="grid grid-cols-2 gap-3">
                {([["CASH", "order.payCounter", "order.payCounterDesc", Banknote], ["ONLINE", "order.payPhone", "order.payPhoneDesc", Smartphone]] as const).map(([v, label, desc, Icon]) => (
                  <label key={v} className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl border-2 px-3 py-5 text-center transition-colors ${payChoice === v ? "border-primary bg-primary/10" : "border-border bg-card"}`}>
                    <input type="radio" name="pay" className="sr-only" checked={payChoice === v} onChange={() => setPayChoice(v)} />
                    <Icon className={`h-9 w-9 ${payChoice === v ? "text-primary" : "text-muted-foreground"}`} aria-hidden />
                    <span className={`text-sm ${payChoice === v ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{t(label)}</span>
                    <span className="text-xs leading-snug text-muted-foreground">{t(desc)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-3 py-5 text-center">
              <Banknote className="h-9 w-9 text-primary" aria-hidden />
              <span className="text-sm font-semibold text-foreground">{t("order.payCounter")}</span>
              <span className="text-xs text-muted-foreground">{t("order.willPayCounter")}</span>
            </div>
          )}
        </div>
        <div className="border-t border-border bg-background px-5 py-4">
          <div className="mx-auto mb-3 max-w-lg"><AllergenSummary compact information={combineAllergenSummaries(cart.flatMap(line => {
            const item = data?.categories.flatMap(c => c.items).find(i => i.id === line.menuItemId);
            return [item?.allergenInformation, ...line.modifierIds.map(id => item?.modifierGroups.flatMap(g => g.modifierGroup.modifiers).find(m => m.id === id)?.allergenInformation)];
          }))} /></div>
          {blockedByPause && <p role="status" className="mx-auto mb-2 max-w-lg text-center text-sm text-warning">{t("menu.removePaused")}</p>}
          <div className="mx-auto flex max-w-lg items-center gap-3">
            <Button
              className="h-12 flex-1"
              disabled={blockedByPause || placeOrder.isPending || !!activeOrder || (!!data?.session?.required && !grant && !access)}
              onClick={() => placeOrder.mutate(orderRequest)}
            >
              {placeOrder.isPending
                ? t("order.placingOrder")
                : `${t("order.placeOrder")} — ${cartCount} ${cartCount > 1 ? t("order.items") : t("order.item")} · ${formatPrice(cartTotal)}`}
            </Button>
          </div>
          {placeOrder.isError && !(placeOrder.error instanceof ApiError && placeOrder.error.pausedItems.length && blockedByPause) && (
            <p role="alert" className="mx-auto mt-2 max-w-lg text-center text-xs text-destructive">
              {placeOrder.error instanceof ApiError
                ? t(placeOrder.error.message)
                : t("order.couldNotPlace")}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (!guestName || !guestPhone) {
    return (
      <div lang={LOCALE_TAGS[locale]} className={`relative flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center ${GREEN_ACCENT}`}>
        <div className="absolute right-4 top-4 flex items-center gap-1.5">
          <CustomerOptionsMenu />
          <LanguageSwitcher compact />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
        <img src="/logo.png" alt="Neha Food Point" className="h-16 w-16 rounded-2xl object-cover shadow-md" />
        {isLoading ? (
          <Skeleton className="h-7 w-40" />
        ) : (
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {data?.branchName}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">{data?.tableName}</p>
          </div>
        )}
        <form
          className="flex w-full max-w-xs flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            confirmName();
          }}
        >
          <div className="flex flex-col gap-2 text-left">
            <Label htmlFor="guest-name">{t("order.whatsYourName")}</Label>
            <Input
              id="guest-name"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder={t("order.namePlaceholder")}
              autoFocus
              maxLength={60}
            />
          </div>
          <div className="flex flex-col gap-2 text-left">
            <Label htmlFor="guest-phone">{t("order.whatsYourMobile")}</Label>
            <Input
              id="guest-phone"
              value={phoneDraft}
              onChange={(e) => { setPhoneDraft(e.target.value); setPhoneError(false); }}
              placeholder={t("order.mobilePlaceholder")}
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={12}
              aria-invalid={phoneError}
            />
            {phoneError && <p role="alert" className="text-sm text-destructive">{t("order.mobileInvalid")}</p>}
          </div>
          <p className="text-xs text-muted-foreground">{t("order.phoneConsent")}</p>
          <Button type="submit" className="h-11" disabled={!nameDraft.trim() || !phoneDraft.trim()}>
            {t("order.continueToMenu")}
          </Button>
        </form>
      </div>
    );
  }

  return (
    <div lang={LOCALE_TAGS[locale]} className={`relative min-h-screen bg-background pb-24 ${GREEN_ACCENT}`}>
      <header className="border-b border-border bg-gradient-to-b from-primary/10 to-transparent px-5 pb-6 pt-8 text-center">
        <div className="absolute right-4 top-4 flex items-center gap-1.5">
          <CustomerOptionsMenu />
          <LanguageSwitcher compact />
        </div>
        {isLoading ? (
          <Skeleton className="mx-auto h-7 w-40" />
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
            <img src="/logo.png" alt="Neha Food Point" className="mx-auto h-16 w-16 rounded-2xl object-cover shadow-md" />
            <h1 className="mt-3 text-2xl font-bold tracking-tight text-foreground">
              {data?.branchName}
            </h1>
            <p className="mt-2 inline-flex items-center rounded-full bg-primary/10 px-3 py-0.5 text-xs font-medium text-primary">{data?.tableName}</p>
          </>
        )}
      </header>

      {!isLoading && (data?.categories.length ?? 0) > 1 && (
        <nav aria-label={t("order.categories")} className="sticky top-0 z-10 border-b border-border bg-background/95 px-4 py-2.5 backdrop-blur">
          <div className="mx-auto flex max-w-lg gap-2 overflow-x-auto">
            {data?.categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className="shrink-0 rounded-full border border-border px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                {c.name}
              </button>
            ))}
          </div>
        </nav>
      )}

      <main className="mx-auto max-w-lg px-5 py-6">
        {activeOrder && (
          <p role="status" className="mb-4 rounded-2xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm font-medium text-foreground">
            {t("order.waitForCurrent", { number: activeOrder.orderNumber ?? "" })}
          </p>
        )}
        {isLoading ? (
          <div className="flex flex-col gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-2xl" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            {data?.categories.map((category) => (
              <section key={category.id} id={`cat-${category.id}`} className="flex scroll-mt-20 flex-col gap-3">
                <h2 className="text-[13px] font-semibold uppercase tracking-wider text-primary">
                  {category.name}
                </h2>
                <div className="flex flex-col gap-2.5">
                  {category.items.map((item) => {
                    const quantity = quantityOfItem(item.id);
                    return (
                      <div key={item.id} className="flex items-start justify-between gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span
                            title={item.isVeg ? t("order.veg") : t("order.nonVeg")}
                            className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border-2 ${item.isVeg ? "border-green-600" : "border-red-700"}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${item.isVeg ? "bg-green-600" : "bg-red-700"}`} />
                          </span>
                          <div className="min-w-0">
                            <p className="text-[15px] font-semibold leading-snug text-foreground">{item.name}</p>
                            <PauseBadge label={pauseLabels.get(item.id)} />
                            <AllergenSummary information={item.allergenInformation} compact />
                            {item.description && (
                              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                {item.description}
                              </p>
                            )}
                            {item.halfPrice != null ? (
                              <div className="mt-1.5 grid w-44 grid-cols-2 gap-1 rounded-xl border border-border p-1" role="group" aria-label={t("order.portionSize")}>
                                {(["HALF", "FULL"] as const).map((p) => (
                                  <button
                                    key={p}
                                    type="button"
                                    aria-pressed={(portionPick[item.id] ?? "FULL") === p}
                                    onClick={() => setPortionPick((prev) => ({ ...prev, [item.id]: p }))}
                                    className={`rounded-lg px-2 py-1 text-xs font-medium tabular-nums ${(portionPick[item.id] ?? "FULL") === p ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
                                  >
                                    {t(p === "HALF" ? "order.portionHalf" : "order.portionFull")} {formatPrice(displayPrice(item, 0, p))}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <span className="mt-1.5 block text-[15px] font-bold tabular-nums text-foreground">
                                {formatPrice(displayPrice(item))}
                              </span>
                            )}
                            {item.customerPhotos && item.customerPhotos.length > 0 && (
                              <div className="mt-2 flex items-center gap-1.5">
                                {item.customerPhotos.map((url) => (
                                  <a key={url} href={url} target="_blank" rel="noreferrer" aria-label={t("order.customerPhoto", { name: item.name })}>
                                    <img src={url} alt="" loading="lazy" className="h-10 w-10 rounded-lg border border-border object-cover" />
                                  </a>
                                ))}
                                <span className="text-[10px] text-muted-foreground">{t("order.customerPhotos")}</span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-2">
                          {item.imageUrl && (
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              loading="lazy"
                              className="h-20 w-24 rounded-xl border border-border object-cover"
                            />
                          )}
                        {quantity > 0 ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-8 w-8 rounded-full"
                              aria-label={t("order.decrease", { name: item.name })}
                              onClick={() => removeOne(item.id)}
                            >
                              <Minus className="h-3 w-3" />
                            </Button>
                            <span className="w-5 text-center text-sm tabular-nums">{quantity}</span>
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-8 w-8 rounded-full"
                              aria-label={t("order.increase", { name: item.name })}
                              onClick={() => handleAdd(item)}
                              disabled={pauseLabels.has(item.id) || !!activeOrder}
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            className="h-9 shrink-0 rounded-full px-4"
                            aria-label={`${t("order.add")} ${item.name}`}
                            onClick={() => handleAdd(item)}
                            disabled={pauseLabels.has(item.id) || !!activeOrder}
                          >
                            {t("order.add")}
                          </Button>
                        )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      {status && (status.order || status.openRequests.length > 0 || data) && (
        <section className="mx-auto max-w-lg px-5 pb-6">
          {orderStatusCard}
          <div className="flex gap-3">
            <Button
              variant="outline"
              className="h-11 flex-1"
              disabled={requestService.isPending || status.openRequests.includes("WAITER")}
              onClick={() => requestService.mutate("WAITER")}
            >
              <BellRing className="mr-2 h-4 w-4" />
              {status.openRequests.includes("WAITER") ? t("order.waiterComing") : t("order.callWaiter")}
            </Button>
            {status.order && (
              <Button
                variant="outline"
                className="h-11 flex-1"
                disabled={requestService.isPending || status.openRequests.includes("BILL")}
                onClick={() => requestService.mutate("BILL")}
              >
                <Receipt className="mr-2 h-4 w-4" />
                {status.openRequests.includes("BILL") ? t("order.billRequested") : t("order.requestBill")}
              </Button>
            )}
          </div>
        </section>
      )}

      <ModifierPickerDialog
        item={data?.categories.flatMap(c => c.items).find(i => i.id === pickerItem?.id) ?? null}
        pauseLabel={pickerItem ? pauseLabels.get(pickerItem.id) : undefined}
        formatPrice={formatPrice}
        open={!!pickerItem}
        onOpenChange={(open) => !open && setPickerItem(null)}
        onConfirm={(ids, label) => {
          if (!pickerItem) return;
          const extra = ids.reduce((sum, id) => {
            const m = pickerItem.modifierGroups.flatMap((g) => g.modifierGroup.modifiers).find((x) => x.id === id);
            return sum + (m ? Number(m.priceAdjustment) : 0);
          }, 0);
          addLine(pickerItem, ids, label, extra, portionPick[pickerItem.id] ?? "FULL");
        }}
      />

      <footer className="border-t border-border px-5 py-6 text-center text-xs text-muted-foreground">
        {data?.taxMode === "EXCLUSIVE"
          ? t("order.taxAddedAtBill")
          : t("order.pricesIncludeTax")}
      </footer>

      {cartCount > 0 && !activeOrder && (
        <div className="fixed inset-x-0 bottom-0 border-t border-border bg-background px-5 py-4 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
          <div className="mx-auto flex max-w-lg items-center gap-3">
            <Button className="h-12 flex-1" onClick={() => setCheckingOut(true)}>
              {`Checkout — ${cartCount} ${cartCount > 1 ? t("order.items") : t("order.item")} · ${formatPrice(cartTotal)}`}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
