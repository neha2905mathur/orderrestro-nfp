"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { Trash2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { selectClass } from "@/components/inventory/production-entry-dialog";
import { useDeleteSupplierPayment, useRecordSupplierPayment, useSupplierLedger, type Supplier } from "@/hooks/use-inventory";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";

const METHODS = ["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE"] as const;

/** What is owed to one supplier, what has been paid, and the open balance. */
export function SupplierLedgerDialog({ branchId, supplier }: { branchId: string | null; supplier: Supplier }) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [payFor, setPayFor] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("CASH");
  const { data, isLoading } = useSupplierLedger(open ? branchId : null, supplier.id);
  const pay = useRecordSupplierPayment(branchId);
  const removePayment = useDeleteSupplierPayment(branchId);

  const submitPayment = (invoiceId: string) => {
    const value = Number(amount);
    if (!(value > 0)) return;
    pay.mutate(
      { invoiceId, dto: { amount: value, paymentMethod: method as never } },
      {
        onSuccess: () => {
          toast.success(t("Payment recorded"));
          setPayFor(null);
          setAmount("");
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not record the payment")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-foreground hover:bg-muted"
          >
            <Wallet className="h-3.5 w-3.5" />
            {t("Ledger")}
          </button>
        }
      />
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Ledger — {name}", { name: supplier.name })}</DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: t("Billed"), value: data?.totals.billed ?? 0 },
                { label: t("Paid"), value: data?.totals.paid ?? 0 },
                { label: t("Credit notes"), value: data?.totals.credited ?? 0 },
                { label: t("You owe"), value: data?.totals.outstanding ?? 0 },
              ].map((s) => (
                <div key={s.label} className="rounded-lg border border-border p-2">
                  <p className="text-base font-semibold tabular-nums text-foreground">{fmt.currency(s.value)}</p>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                </div>
              ))}
            </div>

            <p className="mt-3 text-sm font-medium text-foreground">{t("Bills")}</p>
            {(data?.bills.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">{t("No bills recorded for this supplier yet.")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">{t("Bill")}</th>
                    <th className="py-2 pr-2 font-medium">{t("Date")}</th>
                    <th className="py-2 pr-2 text-right font-medium">{t("Total")}</th>
                    <th className="py-2 pr-2 text-right font-medium">{t("Paid")}</th>
                    <th className="py-2 pr-2 font-medium">{t("Due")}</th>
                    <th className="py-2 pr-2 text-right font-medium">{t("Open")}</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {(data?.bills ?? []).map((b) => (
                    <tr key={b.id} className="border-b border-border last:border-0 align-top">
                      <td className="py-2 pr-2 font-medium text-foreground">{b.invoiceNumber}</td>
                      <td className="py-2 pr-2 tabular-nums text-muted-foreground">{b.invoiceDate}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{fmt.currency(b.totalAmount)}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{fmt.currency(b.amountPaid)}</td>
                      <td className="py-2 pr-2 tabular-nums">
                        {b.dueOn ? (
                          <span className={b.overdue && b.outstanding > 0 ? "font-medium text-destructive" : "text-muted-foreground"}>
                            {b.dueOn}
                            {b.overdue && b.outstanding > 0 ? ` \u00b7 ${t("overdue")}` : ""}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">\u2014</span>
                        )}
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums font-medium">{fmt.currency(b.outstanding)}</td>
                      <td className="py-2 text-right">
                        {b.outstanding > 0 && payFor !== b.id && (
                          <Button size="sm" variant="outline" onClick={() => { setPayFor(b.id); setAmount(String(b.outstanding)); }}>
                            {t("Pay")}
                          </Button>
                        )}
                        {payFor === b.id && (
                          <div className="flex flex-col items-end gap-1">
                            <div className="flex items-center gap-1">
                              <Input className="h-8 w-24" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={t("Amount")} />
                              <select className={`${selectClass} h-8 w-28`} value={method} onChange={(e) => setMethod(e.target.value)} aria-label={t("Method")}>
                                {METHODS.map((m) => (<option key={m} value={m}>{m.replace("_", " ")}</option>))}
                              </select>
                            </div>
                            <div className="flex gap-1">
                              <Button size="sm" disabled={pay.isPending} onClick={() => submitPayment(b.id)}>{pay.isPending ? t("Saving…") : t("Save")}</Button>
                              <Button size="sm" variant="ghost" onClick={() => setPayFor(null)}>{t("Cancel")}</Button>
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <p className="mt-4 text-sm font-medium text-foreground">{t("Payments")}</p>
            {(data?.payments.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">{t("No payments yet.")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">{t("Date")}</th>
                    <th className="py-2 pr-2 font-medium">{t("Bill")}</th>
                    <th className="py-2 pr-2 font-medium">{t("Method")}</th>
                    <th className="py-2 pr-2 text-right font-medium">{t("Amount")}</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {(data?.payments ?? []).map((p) => (
                    <tr key={p.id} className="border-b border-border last:border-0">
                      <td className="py-2 pr-2 tabular-nums text-muted-foreground">{p.paidAt.slice(0, 10)}</td>
                      <td className="py-2 pr-2">{p.invoiceNumber}</td>
                      <td className="py-2 pr-2 text-muted-foreground">{p.paymentMethod.replace("_", " ")}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{fmt.currency(p.amount)}</td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          title={t("Delete this payment")}
                          aria-label={t("Delete this payment")}
                          onClick={() => {
                            if (!window.confirm(t("Delete this payment of {amount}?", { amount: fmt.currency(p.amount) }))) return;
                            const bill = data?.bills.find((b) => b.invoiceNumber === p.invoiceNumber);
                            if (!bill) return;
                            removePayment.mutate(
                              { invoiceId: bill.id, paymentId: p.id },
                              {
                                onSuccess: () => toast.success(t("Payment deleted")),
                                onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not delete the payment")),
                              },
                            );
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t("Close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
