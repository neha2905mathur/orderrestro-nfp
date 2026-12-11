"use client";

import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { formatCurrency } from "@/lib/format";

interface Receipt {
  orderNumber: string;
  currency: string;
  status: string;
  placedAt: string;
  tableNumber: string;
  guestName: string | null;
  restaurant: { name: string; address: string | null; gstNumber: string | null; phone: string | null } | null;
  items: {
    name: string;
    quantity: number;
    lineTotal: number;
    taxRatePercent: number;
    discountPercent: number | null;
    discountAmount: number | null;
  }[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  total: number;
  taxLines: { rate: number; amount: number }[];
  payments: { method: string; amount: number; at: string }[];
}

/**
 * The guest's own bill, made to be saved or printed. It is read-only and only
 * opens on the phone that placed the order (visit grant or per-order token).
 * "Save as PDF" is the browser's own print dialog - no file is generated or
 * stored on the server.
 */
export default function GuestReceiptPage({
  params,
}: {
  params: Promise<{ qrToken: string; orderId: string }>;
}) {
  const { qrToken, orderId } = use(params);
  const { t, locale } = useI18n();

  const headers = (): RequestInit => {
    const h: Record<string, string> = {};
    try {
      const ot = localStorage.getItem(`rating-token:${orderId}`);
      if (ot) h["X-Order-Token"] = ot;
    } catch {
      /* storage blocked */
    }
    if (!h["X-Order-Token"]) {
      try {
        const mine = sessionStorage.getItem(`qr-order:${qrToken}`);
        if (mine) {
          const parsed = JSON.parse(mine) as { token?: string };
          if (parsed.token) h["X-Order-Token"] = parsed.token;
        }
      } catch {
        /* storage blocked */
      }
    }
    try {
      const g = sessionStorage.getItem(`table-session:${qrToken}`);
      if (g) h["X-Table-Session"] = g;
      const a = sessionStorage.getItem(`table-access:${qrToken}`);
      if (a) h["X-Table-Access"] = a;
    } catch {
      /* storage blocked */
    }
    return Object.keys(h).length ? { headers: h } : {};
  };

  const { data, isLoading, error } = useQuery({
    queryKey: ["guest-receipt", qrToken, orderId],
    queryFn: () => api.get<Receipt>(`/public/menu/${qrToken}/orders/${orderId}/receipt`, headers()),
  });

  if (isLoading) {
    return <p className="p-6 text-sm text-muted-foreground">{t("Loading")}</p>;
  }
  if (error || !data) {
    return (
      <div className="mx-auto max-w-md p-6 text-sm text-muted-foreground">
        <p>{t("This bill can only be opened on the phone that placed the order.")}</p>
      </div>
    );
  }

  const money = (v: number) =>
    formatCurrency(v, data.currency || "INR", LOCALE_TAGS[locale]);
  const placed = new Date(data.placedAt).toLocaleString(LOCALE_TAGS[locale], {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 p-5 print:max-w-none print:p-0">
      <div className="flex items-center justify-between print:hidden">
        <a href={`/order/${qrToken}`} className="text-sm text-muted-foreground underline">
          {t("Back")}
        </a>
        <Button onClick={() => window.print()} className="h-10">
          <Printer className="mr-2 h-4 w-4" aria-hidden />
          {t("Print / save as PDF")}
        </Button>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 text-sm text-foreground">
        <div className="text-center">
          <p className="text-base font-semibold">{data.restaurant?.name ?? ""}</p>
          {data.restaurant?.address && <p className="text-xs text-muted-foreground">{data.restaurant.address}</p>}
          {data.restaurant?.gstNumber && <p className="text-xs text-muted-foreground">GSTIN {data.restaurant.gstNumber}</p>}
          {data.restaurant?.phone && <p className="text-xs text-muted-foreground">{data.restaurant.phone}</p>}
        </div>

        <div className="mt-4 flex justify-between text-xs text-muted-foreground">
          <span>
            {t("Bill")} {data.orderNumber}
          </span>
          <span>{placed}</span>
        </div>
        <div className="text-xs text-muted-foreground">
          {t("Table {n}", { n: data.tableNumber })}
          {data.guestName ? ` · ${data.guestName}` : ""}
        </div>

        <table className="mt-3 w-full text-xs">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="py-1.5 font-medium">{t("Item")}</th>
              <th className="py-1.5 text-right font-medium">{t("Qty")}</th>
              <th className="py-1.5 text-right font-medium">{t("Amount")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((i, idx) => (
              <tr key={idx} className="border-b border-border/60">
                <td className="py-1.5">
                  {i.name}
                  {i.discountAmount ? (
                    <span className="block text-[11px] text-muted-foreground">
                      {t("Discount")}
                      {i.discountPercent ? ` ${i.discountPercent}%` : ""} - {money(i.discountAmount)}
                    </span>
                  ) : null}
                </td>
                <td className="py-1.5 text-right">{i.quantity}</td>
                <td className="py-1.5 text-right">{money(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="mt-3 flex flex-col gap-1 text-xs">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t("Subtotal")}</dt>
            <dd>{money(data.subtotal)}</dd>
          </div>
          {data.discountAmount > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t("Discount")}</dt>
              <dd>-{money(data.discountAmount)}</dd>
            </div>
          )}
          {data.taxLines.map((tx) => (
            <div key={tx.rate} className="flex justify-between">
              <dt className="text-muted-foreground">
                {t("GST")} {tx.rate}% ({t("included")})
              </dt>
              <dd>{money(tx.amount)}</dd>
            </div>
          ))}
          <div className="mt-1 flex justify-between border-t border-border pt-1.5 text-sm font-semibold">
            <dt>{t("Total")}</dt>
            <dd>{money(data.total)}</dd>
          </div>
        </dl>

        {data.payments.length > 0 && (
          <div className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
            {data.payments.map((p, idx) => (
              <p key={idx}>
                {t("Paid")} · {p.method} · {money(p.amount)}
              </p>
            ))}
          </div>
        )}
        {data.status !== "PAID" && (
          <p className="mt-3 text-xs text-muted-foreground">
            {t("This bill is not settled yet.")}
          </p>
        )}
      </div>
    </div>
  );
}
