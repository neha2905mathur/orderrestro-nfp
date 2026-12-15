"use client";

// Public delivery storefront: the shop's live menu, a pincode quote and one
// cash-on-delivery order. Reached from the GharTak card ("Neha Food Point —
// Dusra outlet — menu dekhein"), so it must open straight onto the menu with
// no login and no table.
//
// The page only previews prices; the server recomputes the bill, the tax and
// the delivery fee from the live menu and the shop's zones.

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import { toInclusivePrice } from "@/lib/pricing-preview";
import { uuid } from "@/lib/uuid";

interface MenuItem {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  price: string;
  halfPrice: string | null;
  pausedUntil: string | null;
  taxRatePercent: string;
  isVeg: boolean;
  modifierGroups?: {
    modifierGroup: { id: string; name: string; minSelect: number; isRequired: boolean };
  }[];
}

interface MenuCategory {
  id: string;
  name: string;
  items: MenuItem[];
}

interface DeliveryMenu {
  restaurantName: string;
  branchName: string;
  address: string | null;
  phone: string | null;
  logoUrl: string | null;
  currency: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  delivery: { zonesConfigured: boolean };
  payments?: { cash: boolean; online: boolean };
  categories: MenuCategory[];
}

interface Quote {
  deliverable: boolean;
  // True when the pincode was blank or outside every zone: the shop's default
  // rate applies and the rider follows the typed address.
  manual?: boolean;
  zoneName?: string;
  fee?: number;
  minOrderAmount?: number;
  etaMinutes?: number;
}

interface PlacedOrder {
  id: string;
  orderNumber: string;
  // A storefront order always needs the shop's yes, so the confirmation screen
  // shows the real state instead of promising a delivery up front.
  acceptance: "NOT_REQUIRED" | "PENDING" | "ACCEPTED" | "REJECTED";
  payIntent?: "CASH" | "ONLINE";
  status: string;
  reason: string | null;
  currency: string;
  subtotal: string;
  deliveryFee: string;
  totalAmount: string;
  etaMinutes: number | null;
  items: { name: string; quantity: number; lineTotal: string }[];
}

// One cart line = an item at one portion. Half and Full of the same dish are
// two separate lines, exactly as the bill will show them.
interface CartLine {
  key: string;
  menuItemId: string;
  name: string;
  portion?: "HALF" | "FULL";
  unitPrice: number;
  quantity: number;
}

const GREEN_ACCENT =
  "[--primary:#16A34A] [--primary-hover:#15803D] dark:[--primary:#22C55E] dark:[--primary-hover:#16A34A]";

// The table-QR flow asks the guest for a name and a mobile number once and then
// shows the menu. The GharTak card leads to this page, so it asks the same two
// things first and remembers them for the visit.
const GUEST_NAME_KEY = "d-guest-name";
const GUEST_PHONE_KEY = "d-guest-phone";
// The order just placed survives the trip to the payment page and back.
const PLACED_KEY = "d-placed-order";

export default function DeliveryMenuPage() {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [note, setNote] = useState("");
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  // The key this basket was submitted with: it is what lets the page read the
  // order's own state back without any account.
  const [placedKey, setPlacedKey] = useState<string | null>(null);
  // The gate's own inputs, before they are accepted.
  const [nameDraft, setNameDraft] = useState("");
  const [phoneDraft, setPhoneDraft] = useState("");
  const [phoneError, setPhoneError] = useState(false);
  const [payChoice, setPayChoice] = useState<"CASH" | "ONLINE">("CASH");
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  // Two steps on a phone: the menu with the cart, then the delivery details and
  // the payment choice, so the whole form is not one long scroll under the menu.
  const [step, setStep] = useState<"menu" | "details">("menu");
  // One key per basket, kept across retries: a double tap or a dropped
  // connection must never send the kitchen a second order.
  const attempt = useRef<{ sig: string; key: string } | null>(null);

  const { data, isLoading, error: menuError } = useQuery({
    queryKey: ["public-delivery-menu"],
    queryFn: () => api.get<DeliveryMenu>("/public/delivery/menu"),
    retry: false,
    refetchInterval: 60_000,
  });

  const formatPrice = (amount: number | string) =>
    formatCurrency(amount, data?.currency, "en-IN");

  // Same as the table QR: a returning guest in the same tab is not asked again.
  useEffect(() => {
    try {
      const savedName = sessionStorage.getItem(GUEST_NAME_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (savedName) setGuestName(savedName);
      const savedPhone = sessionStorage.getItem(GUEST_PHONE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (savedPhone) setGuestPhone(savedPhone);
      const savedOrder = sessionStorage.getItem(PLACED_KEY);
      if (savedOrder) {
        const o = JSON.parse(savedOrder) as { order: PlacedOrder; key: string };
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPlaced(o.order);
        setPlacedKey(o.key);
      }
    } catch {
      // Storage can be blocked (private mode / embedded webview); the menu
      // still works with in-memory state only.
    }
  }, []);

  // A new step starts at the top of the page, like a new screen.
  useEffect(() => {
    try {
      window.scrollTo({ top: 0 });
    } catch {
      // nothing to scroll
    }
  }, [step]);

  const confirmGuest = () => {
    const trimmed = nameDraft.trim();
    const phone = phoneDraft.replace(/\D/g, "").replace(/^91(?=[6-9]\d{9}$)/, "");
    if (!trimmed) return;
    if (!/^[6-9]\d{9}$/.test(phone)) {
      setPhoneError(true);
      return;
    }
    setPhoneError(false);
    try {
      sessionStorage.setItem(GUEST_NAME_KEY, trimmed);
      sessionStorage.setItem(GUEST_PHONE_KEY, phone);
    } catch {
      // Keep the details for this visit even when persistence is unavailable.
    }
    setGuestName(trimmed);
    setGuestPhone(phone);
  };

  // A dish that needs options chosen (a required modifier group) or is paused
  // cannot be ordered from this page yet: the server would reject the line,
  // so it is offered with a note instead of a button that always fails.
  const itemBlockedReason = (item: MenuItem): string | null => {
    if (item.pausedUntil && new Date(item.pausedUntil).getTime() > Date.now()) {
      return "Abhi available nahi";
    }
    const needsOptions = (item.modifierGroups ?? []).some(
      (g) => g.modifierGroup.isRequired && g.modifierGroup.minSelect > 0,
    );
    return needsOptions ? "Options ke liye shop ko call karein" : null;
  };

  const displayPrice = (item: MenuItem, portion?: "HALF" | "FULL") =>
    toInclusivePrice(
      Number(portion === "HALF" && item.halfPrice != null ? item.halfPrice : item.price),
      Number(item.taxRatePercent ?? 0),
      data?.taxMode ?? "INCLUSIVE",
    );

  // The fee and the minimum order come from the shop's own delivery zones.
  const { data: quote, isFetching: quoting } = useQuery({
    queryKey: ["public-delivery-quote", pincode],
    queryFn: () => api.get<Quote>(`/public/delivery/quote?pincode=${encodeURIComponent(pincode)}`),
    // Asked even with no pincode: the shop then quotes its default rate, so a
    // Chandausi address typed by hand is never blocked.
    enabled: pincode.length === 0 || /^\d{6}$/.test(pincode),
    retry: false,
  });

  const cartTotal = useMemo(
    () => cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0),
    [cart],
  );
  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const deliveryFee = quote?.deliverable ? Number(quote.fee ?? 0) : 0;
  const grandTotal = cartTotal + deliveryFee;
  const belowMinimum =
    cart.length > 0 && !!quote?.deliverable && Number(quote.minOrderAmount ?? 0) > cartTotal;
  const outsideZone = !!quote && !quote.deliverable;
  const canPlace =
    cart.length > 0 &&
    guestName.trim().length > 0 &&
    /^[6-9]\d{9}$/.test(guestPhone) &&
    address.trim().length >= 5 &&
    !outsideZone &&
    !belowMinimum &&
    !placing;

  const addLine = (item: MenuItem, portion?: "HALF" | "FULL") => {
    const key = `${item.id}:${portion ?? "FULL"}`;
    setCart((current) => {
      const found = current.find((l) => l.key === key);
      if (found) {
        return current.map((l) =>
          l.key === key ? { ...l, quantity: Math.min(20, l.quantity + 1) } : l,
        );
      }
      return [
        ...current,
        {
          key,
          menuItemId: item.id,
          name: item.name,
          portion,
          unitPrice: displayPrice(item, portion),
          quantity: 1,
        },
      ];
    });
  };

  const changeQty = (key: string, delta: number) =>
    setCart((current) =>
      current
        .map((l) =>
          l.key === key ? { ...l, quantity: Math.max(0, Math.min(20, l.quantity + delta)) } : l,
        )
        .filter((l) => l.quantity > 0),
    );

  const placeOrder = async () => {
    setError(null);
    setPlacing(true);
    const body = {
      guestName: guestName.trim(),
      guestPhone: guestPhone.trim(),
      delivery: { address: address.trim(), pincode: pincode.trim() },
      ...(note.trim() ? { note: note.trim() } : {}),
      payment: data?.payments?.online ? payChoice : "CASH",
      items: cart.map((l) => ({
        menuItemId: l.menuItemId,
        quantity: l.quantity,
        modifierIds: [] as string[],
        ...(l.portion ? { portion: l.portion } : {}),
      })),
    };
    const sig = JSON.stringify(body);
    if (!attempt.current || attempt.current.sig !== sig) {
      attempt.current = { sig, key: uuid() };
    }
    try {
      const key = attempt.current.key;
      const order = await api.post<PlacedOrder>("/public/delivery/order", {
        ...body,
        idempotencyKey: key,
      });
      attempt.current = null;
      setPlacedKey(key);
      setPlaced(order);
      setCart([]);
      try {
        sessionStorage.setItem(PLACED_KEY, JSON.stringify({ order, key }));
      } catch {
        // Storage blocked: the page still works for this visit.
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Order could not be placed. Please try again.");
    } finally {
      setPlacing(false);
    }
  };

  // Live state of the order just placed: the shop has to accept it, so this
  // page reports the shop's real decision instead of promising a delivery that
  // may be declined (or never seen because the shop had closed).
  const { data: liveOrder } = useQuery({
    queryKey: ["public-delivery-order", placed?.id, placedKey],
    queryFn: () =>
      api.get<{
        orderNumber: string;
        acceptance: PlacedOrder["acceptance"];
        status: string;
        reason: string | null;
        totalAmount: string;
        etaMinutes: number | null;
        payIntent?: "CASH" | "ONLINE";
        paid?: boolean;
      }>(`/public/delivery/order/${placed!.id}?key=${encodeURIComponent(placedKey!)}`),
    enabled:
      !!placed &&
      !!placedKey &&
      (placed.acceptance === "PENDING" || placed.payIntent === "ONLINE"),
    refetchInterval: (query) =>
      query.state.data?.paid ? false : 5000,
    retry: false,
  });
  const acceptance = liveOrder?.acceptance ?? placed?.acceptance;
  const orderStatus = liveOrder?.status ?? placed?.status;
  const declinedReason = liveOrder?.reason ?? placed?.reason ?? null;
  const isDeclined = acceptance === "REJECTED" || orderStatus === "CANCELLED";
  const isAccepted = acceptance === "ACCEPTED";
  const isOnline = (liveOrder?.payIntent ?? placed?.payIntent) === "ONLINE";
  const isPaid = !!liveOrder?.paid;
  // Pay on the phone: asked for only once the shop has said yes.
  const mustPayNow = isOnline && isAccepted && !isPaid && !isDeclined;

  const payNow = async () => {
    if (!placed || !placedKey) return;
    setPayBusy(true);
    setPayError(null);
    try {
      const r = await api.post<{ checkoutUrl: string | null }>(
        `/public/delivery/order/${placed.id}/pay-online`,
        { key: placedKey, origin: window.location.origin },
      );
      if (!r.checkoutUrl) throw new Error("no link");
      window.location.href = r.checkoutUrl;
    } catch (e) {
      setPayError(e instanceof ApiError ? e.message : "Payment page nahi khul paya. Dobara try karein.");
      setPayBusy(false);
    }
  };

  if (isLoading) {
    return (
      <main className={`mx-auto w-full max-w-2xl px-4 py-6 ${GREEN_ACCENT}`}>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="mt-3 h-4 w-64" />
        <div className="mt-6 space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      </main>
    );
  }

  if (menuError || !data) {
    return (
      <main className="mx-auto w-full max-w-2xl px-4 py-10 text-center">
        <p className="text-lg font-semibold">Menu is not available right now</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Please try again in a minute, or call the shop.
        </p>
      </main>
    );
  }

  if (!guestName || !guestPhone) {
    return (
      <main
        className={`mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center gap-4 px-6 text-center ${GREEN_ACCENT}`}
      >
        {data.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={data.logoUrl}
            alt=""
            className="h-16 w-16 rounded-2xl object-cover shadow-md"
          />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <ShoppingBag className="h-7 w-7" />
          </div>
        )}
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {data.restaurantName}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Home delivery</p>
        </div>
        <form
          className="flex w-full max-w-xs flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            confirmGuest();
          }}
        >
          <div className="flex flex-col gap-2 text-left">
            <Label htmlFor="d-guest-name">What&apos;s your name?</Label>
            <Input
              id="d-guest-name"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="e.g. Priya"
              autoFocus
              maxLength={60}
            />
          </div>
          <div className="flex flex-col gap-2 text-left">
            <Label htmlFor="d-guest-phone">Your mobile number</Label>
            <Input
              id="d-guest-phone"
              value={phoneDraft}
              onChange={(e) => {
                setPhoneDraft(e.target.value);
                setPhoneError(false);
              }}
              placeholder="98765 43210"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={12}
              aria-invalid={phoneError}
            />
            {phoneError && (
              <p role="alert" className="text-sm text-destructive">
                Please enter a valid 10-digit mobile number
              </p>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Your number is used only for your order and occasional offers. No
            spam.
          </p>
          <Button
            type="submit"
            className="h-11"
            disabled={!nameDraft.trim() || !phoneDraft.trim()}
          >
            Continue to menu
          </Button>
        </form>
      </main>
    );
  }

  if (placed) {
    return (
      <main className={`mx-auto w-full max-w-2xl px-4 py-10 ${GREEN_ACCENT}`}>
        <div
          className={`rounded-2xl border p-6 text-center ${
            isDeclined ? "border-destructive/40" : "border-border"
          }`}
        >
          {isDeclined ? (
            <>
              <p className="text-sm font-semibold text-destructive">Order accept nahi hua</p>
              <p className="mt-2 text-3xl font-bold">{placed.orderNumber}</p>
              <p className="mt-3 text-sm text-foreground">
                Dukaan ne ye order accept nahi kiya
                {declinedReason ? ` — ${declinedReason}` : ""}.
              </p>
              <p className="mt-3 rounded-xl bg-muted px-3 py-2 text-sm">
                {isOnline
                  ? "Koi paisa nahi kata — payment accept hone ke baad hi mangi jaati hai."
                  : "Koi paisa nahi kata — cash on delivery thi, aur rider nahi nikla."}
              </p>
            </>
          ) : mustPayNow ? (
            <>
              <p className="text-sm font-medium text-primary">
                Dukaan ne order accept kar liya — ab payment karein
              </p>
              <p className="mt-2 text-3xl font-bold">{placed.orderNumber}</p>
              <Button className="mt-4 h-11 w-full" disabled={payBusy} onClick={() => void payNow()}>
                {payBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  `Ab pay karein — ${formatPrice(liveOrder?.totalAmount ?? placed.totalAmount)}`
                )}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                Payment hote hi kitchen shuru karega.
              </p>
              {payError && <p className="mt-2 text-sm text-destructive">{payError}</p>}
            </>
          ) : isAccepted ? (
            <>
              <p className="text-sm font-medium text-primary">
                {isOnline && isPaid ? "Payment mil gaya — order confirm ho gaya" : "Order confirm ho gaya"}
              </p>
              <p className="mt-2 text-3xl font-bold">{placed.orderNumber}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {liveOrder?.etaMinutes ?? placed.etaMinutes
                  ? `Aaya ja raha hai, takreeban ${liveOrder?.etaMinutes ?? placed.etaMinutes} minute`
                  : "Dukaan ne accept kar liya hai"}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-amber-600 dark:text-amber-400">
                Dukaan ko bhej diya — accept hone ka intezaar
              </p>
              <p className="mt-2 text-3xl font-bold">{placed.orderNumber}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                Dukaan jab accept karegi to yahin dikh jayega. Tab tak naya order na karein.
              </p>
            </>
          )}

          <div className="mt-5 space-y-1 text-left text-sm">
            {placed.items.map((line, i) => (
              <div key={i} className="flex justify-between">
                <span>
                  {line.quantity} × {line.name}
                </span>
                <span>{formatPrice(line.lineTotal)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-border pt-2">
              <span>Delivery</span>
              <span>{formatPrice(placed.deliveryFee)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Total</span>
              <span>{formatPrice(liveOrder?.totalAmount ?? placed.totalAmount)}</span>
            </div>
          </div>

          {!isDeclined && !isOnline && (
            <p className="mt-5 rounded-xl bg-muted px-3 py-2 text-sm">
              Cash on delivery — rider ko {formatPrice(liveOrder?.totalAmount ?? placed.totalAmount)} dena hai.
            </p>
          )}
          {!isDeclined && isOnline && !isPaid && !isAccepted && (
            <p className="mt-5 rounded-xl bg-muted px-3 py-2 text-sm">
              Online payment — dukaan accept kare, tab yahin pay karne ka button aayega.
            </p>
          )}
          {!isDeclined && isOnline && isPaid && (
            <p className="mt-5 rounded-xl bg-muted px-3 py-2 text-sm">
              Online payment ho chuka hai — rider ko kuch dena nahi hai.
            </p>
          )}

          <Button
            className="mt-5 h-11 w-full"
            onClick={() => {
              setPlaced(null);
              setPlacedKey(null);
              setStep("menu");
              try {
                sessionStorage.removeItem(PLACED_KEY);
              } catch {
                // nothing to clear
              }
            }}
          >
            {isDeclined ? "Menu par wapas" : "Aur order karein"}
          </Button>
        </div>
      </main>
    );
  }

  if (step === "details" && cart.length > 0) {
    return (
      <main className={`mx-auto w-full max-w-2xl px-4 pb-40 pt-4 ${GREEN_ACCENT}`}>
        <button
          type="button"
          onClick={() => setStep("menu")}
          className="flex items-center gap-1 text-sm font-medium text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Menu
        </button>
        <h1 className="mt-3 text-xl font-bold">Delivery details</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Pata aur payment chunein, phir order dukaan ko jayega.
        </p>

        <section className="mt-5 rounded-2xl border border-border p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Aapka order</h2>
            <button
              type="button"
              onClick={() => setStep("menu")}
              className="text-sm font-medium text-primary"
            >
              Badlein
            </button>
          </div>
          <div className="mt-3 space-y-1 text-sm">
            {cart.map((line) => (
              <div key={line.key} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">
                  {line.quantity} × {line.name}
                  {line.portion === "HALF" ? " (Half)" : ""}
                </span>
                <span className="shrink-0">{formatPrice(line.unitPrice * line.quantity)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-border pt-2 text-muted-foreground">
              <span>Delivery</span>
              <span>{formatPrice(deliveryFee)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Total</span>
              <span>{formatPrice(grandTotal)}</span>
            </div>
          </div>
        </section>

        <section className="mt-5 space-y-3">
          <h2 className="text-base font-semibold">Kahan bhejein?</h2>
          <div>
            <Label htmlFor="d-name">Naam</Label>
            <Input id="d-name" value={guestName} onChange={(e) => setGuestName(e.target.value)} maxLength={60} />
          </div>
          <div>
            <Label htmlFor="d-phone">Mobile number</Label>
            <Input
              id="d-phone"
              inputMode="numeric"
              value={guestPhone}
              onChange={(e) => setGuestPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
            />
          </div>
          <div>
            <Label htmlFor="d-address">Address</Label>
            <Input
              id="d-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              maxLength={300}
              placeholder="Ghar / dukaan ka pata"
            />
          </div>
          <div>
            <Label htmlFor="d-pin">Pincode (optional)</Label>
            <Input
              id="d-pin"
              inputMode="numeric"
              value={pincode}
              onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            />
            {quoting && <p className="mt-1 text-xs text-muted-foreground">Checking…</p>}
            {outsideZone && (
              <p className="mt-1 text-xs text-destructive">
                Is pincode par delivery nahi hoti. Doosra pincode daalein ya shop ko call karein.
              </p>
            )}
            {quote?.deliverable && quote.manual && (
              <p className="mt-1 text-xs text-muted-foreground">
                Is pincode ke liye charge dukaan ke default rate se lagaya gaya hai. Pata
                Chandausi ke andar likh dein, rider usi par aayega.
              </p>
            )}
            {quote?.deliverable && (
              <p className="mt-1 text-xs text-muted-foreground">
                {quote.zoneName}
                {quote.etaMinutes ? ` · ~${quote.etaMinutes} min` : ""} · Delivery{" "}
                {formatPrice(Number(quote.fee ?? 0))}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="d-note">Note (optional)</Label>
            <Input
              id="d-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              placeholder="Jaise: tez mirch nahi"
            />
          </div>
        </section>

        {data.payments?.online && (
          <fieldset className="mt-6">
            <legend className="mb-2 text-sm font-medium">Payment kaise karein?</legend>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ["CASH", "Cash on delivery", "Rider ko dein"],
                  ["ONLINE", "Online (UPI / card)", "Dukaan accept kare, tab pay karein"],
                ] as const
              ).map(([v, label, desc]) => (
                <label
                  key={v}
                  className={`flex cursor-pointer flex-col items-center gap-1 rounded-2xl border-2 px-3 py-4 text-center transition-colors ${
                    payChoice === v ? "border-primary bg-primary/10" : "border-border bg-card"
                  }`}
                >
                  <input
                    type="radio"
                    name="d-pay"
                    className="sr-only"
                    checked={payChoice === v}
                    onChange={() => setPayChoice(v)}
                  />
                  <span className={`text-sm ${payChoice === v ? "font-semibold" : "text-muted-foreground"}`}>{label}</span>
                  <span className="text-xs text-muted-foreground">{desc}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {belowMinimum && (
          <p className="mt-4 text-sm text-destructive">
            Minimum order {formatPrice(Number(quote?.minOrderAmount ?? 0))} hai. Thoda aur add karein.
          </p>
        )}
        {error && <p className="mt-4 text-sm text-destructive">{error}</p>}

        <div className="fixed inset-x-0 bottom-0 border-t border-border bg-background/95 p-3 backdrop-blur">
          <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
            <div className="text-sm">
              <p className="font-semibold">{formatPrice(grandTotal)}</p>
              <p className="text-xs text-muted-foreground">
                {cartCount} item{cartCount === 1 ? "" : "s"}
                {deliveryFee > 0 ? ` · delivery ${formatPrice(deliveryFee)}` : ""}
              </p>
            </div>
            <Button className="h-11 px-5" disabled={!canPlace} onClick={() => void placeOrder()}>
              {placing ? <Loader2 className="h-4 w-4 animate-spin" /> : "Order confirm karein"}
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={`mx-auto w-full max-w-2xl px-4 pb-40 pt-6 ${GREEN_ACCENT}`}>
      <header className="flex items-center gap-3">
        {data.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={data.logoUrl} alt="" className="h-12 w-12 rounded-xl object-cover" />
        ) : (
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <ShoppingBag className="h-6 w-6" />
          </div>
        )}
        <div>
          <h1 className="text-xl font-bold leading-tight">{data.restaurantName}</h1>
          <p className="text-sm text-muted-foreground">
            Home delivery{data.address ? ` · ${data.address}` : ""}
          </p>
        </div>
      </header>

      {!data.delivery.zonesConfigured && (
        <p className="mt-4 rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
          Delivery fee abhi set nahi hai — abhi ₹0 lagega.
        </p>
      )}

      {data.categories.map((category) => (
        <section key={category.id} className="mt-6">
          <h2 className="text-base font-semibold">{category.name}</h2>
          <div className="mt-2 space-y-2">
            {category.items.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-3 rounded-xl border border-border p-3"
              >
                {item.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.imageUrl}
                    alt=""
                    className="h-16 w-16 shrink-0 rounded-lg object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-snug">{item.name}</p>
                  {item.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {item.description}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {itemBlockedReason(item) ? (
                      <p className="text-xs text-muted-foreground">{itemBlockedReason(item)}</p>
                    ) : item.halfPrice != null ? (
                      <>
                        <Button
                          variant="outline"
                          className="h-9 px-3 text-sm"
                          onClick={() => addLine(item, "HALF")}
                        >
                          Half · {formatPrice(displayPrice(item, "HALF"))}
                        </Button>
                        <Button
                          variant="outline"
                          className="h-9 px-3 text-sm"
                          onClick={() => addLine(item, "FULL")}
                        >
                          Full · {formatPrice(displayPrice(item, "FULL"))}
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        className="h-9 px-3 text-sm"
                        onClick={() => addLine(item)}
                      >
                        Add · {formatPrice(displayPrice(item))}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}

      <section className="mt-8">
        <h2 className="text-base font-semibold">Your order</h2>
        {cart.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Abhi kuch add nahi kiya.</p>
        ) : (
          <div className="mt-2 space-y-2">
            {cart.map((line) => (
              <div key={line.key} className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {line.name}
                    {line.portion === "HALF" ? " (Half)" : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatPrice(line.unitPrice)} × {line.quantity} ={" "}
                    {formatPrice(line.unitPrice * line.quantity)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="outline" className="h-8 w-8 p-0" onClick={() => changeQty(line.key, -1)}>
                    {line.quantity === 1 ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
                  </Button>
                  <Button variant="outline" className="h-8 w-8 p-0" onClick={() => changeQty(line.key, 1)}>
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {belowMinimum && (
          <p className="mt-3 text-sm text-destructive">
            Minimum order {formatPrice(Number(quote?.minOrderAmount ?? 0))} hai. Thoda aur add karein.
          </p>
        )}
      </section>

      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-background/95 p-3 backdrop-blur">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
          <div className="text-sm">
            <p className="font-semibold">{formatPrice(grandTotal)}</p>
            <p className="text-xs text-muted-foreground">
              {cartCount} item{cartCount === 1 ? "" : "s"}
              {deliveryFee > 0 ? ` · delivery ${formatPrice(deliveryFee)}` : ""}
            </p>
          </div>
          <Button className="h-11 px-5" disabled={cart.length === 0} onClick={() => setStep("details")}>
            Order karein
          </Button>
        </div>
      </div>
    </main>
  );
}
