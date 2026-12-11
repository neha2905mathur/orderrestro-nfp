"use client";

import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useCancelOrder, useVoidServedOrder } from "@/hooks/use-orders";
import { ApiError } from "@/lib/api";

const REASONS = ["Guest left", "Wrong order", "Duplicate order", "Out of stock"];
// Why a served order is being voided. These are shortcuts into the same free
// text field: whatever is typed is what History and the audit trail keep.
const VOID_REASONS = ["Guest left without paying", "Test order - cleanup", "Staff mistake"];

// Replaces the browser confirm(): that dialog is silently suppressed on
// kiosk/PWA tablets, which made "Cancel order" look like it did nothing.
export function CancelOrderDialog({
  branchId,
  orderId,
  orderNumber,
  open,
  onOpenChange,
  onCancelled,
}: {
  branchId: string | null;
  orderId: string;
  orderNumber: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCancelled?: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const [byGuest, setByGuest] = useState(false);
  // Set once the server says cooking has begun; the next press then confirms.
  const [startedWarning, setStartedWarning] = useState<string | null>(null);
  const cancel = useCancelOrder(branchId);
  const voidOrder = useVoidServedOrder(branchId);
  const { data: me } = useCurrentUser();
  const isAdmin = ["OWNER", "ADMINISTRATOR"].includes(me?.user?.roleName ?? "");
  const [error, setError] = useState<string | null>(null);
  // Set when the server says the food was already served: a normal cancel can
  // never take a served order back, so an admin is offered the walkout route.
  const [servedBlocked, setServedBlocked] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    cancel.mutate(
      {
        orderId,
        reason: reason.trim(),
        source: byGuest ? "CUSTOMER" : "STAFF",
        confirmStarted: startedWarning ? true : undefined,
      },
      {
        onSuccess: () => {
          setReason("");
          setByGuest(false);
          setStartedWarning(null);
          onOpenChange(false);
          onCancelled?.();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "KITCHEN_STARTED") {
            setStartedWarning(err.message);
            return;
          }
          if (err instanceof ApiError && err.code === "ORDER_SERVED") {
            setServedBlocked(err.message);
            return;
          }
          setError(err instanceof ApiError ? err.message : t("Could not cancel the order. Try again."));
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setError(null);
          setStartedWarning(null);
          setServedBlocked(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t("Cancel order #{orderNumber}?", { orderNumber })}</DialogTitle>
            <DialogDescription>
              {t("The kitchen tickets are withdrawn and the table is freed. Nothing has been paid or taken from stock yet. The order stays in History with your reason and name.")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cancel-reason">{t("Reason")}</Label>
            <Input
              id="cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              required
              autoFocus
              placeholder={t("Why is this order cancelled?")}
            />
            <div className="flex flex-wrap gap-1.5">
              {REASONS.map((r) => (
                <Button key={r} type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setReason(r)}>
                  {t(r)}
                </Button>
              ))}
            </div>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={byGuest}
              onChange={(e) => setByGuest(e.target.checked)}
            />
            {t("The guest asked to cancel")}
          </label>
          {servedBlocked && (
            <div className="flex flex-col gap-2 rounded-lg border border-destructive/40 px-3 py-2">
              <p className="text-sm font-medium text-foreground">
                {t("Void this served order?")}
              </p>
              <p className="text-xs text-muted-foreground">
                {isAdmin
                  ? t("A void cancels the order without a bill: nothing is charged, the table is freed, and History keeps your reason and name. Use it for a guest who left without paying, a test order, or a staff mistake.")
                  : t("Only an owner or administrator can void a served order.")}
              </p>
              {isAdmin && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {VOID_REASONS.map((r) => (
                      <Button key={r} type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setReason(r)}>
                        {t(r)}
                      </Button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="destructive"
                    className="h-10 self-start"
                    disabled={reason.trim().length === 0 || voidOrder.isPending}
                    onClick={() =>
                      voidOrder.mutate(
                        { orderId, reason: reason.trim() },
                        {
                          onSuccess: () => {
                            setReason("");
                            setByGuest(false);
                            setStartedWarning(null);
                            setServedBlocked(null);
                            onOpenChange(false);
                            onCancelled?.();
                          },
                          onError: (err) =>
                            setError(
                              err instanceof ApiError
                                ? err.message
                                : t("Could not void the order. Try again."),
                            ),
                        },
                      )
                    }
                  >
                    {voidOrder.isPending ? t("Voiding…") : t("Void served order")}
                  </Button>
                </>
              )}
            </div>
          )}
          {startedWarning && (
            <p role="alert" className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
              {startedWarning}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
              {t("Keep order")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              className="h-11"
              disabled={cancel.isPending || reason.trim().length === 0}
            >
              {cancel.isPending ? t("Cancelling…") : startedWarning ? t("Cancel anyway") : t("Cancel order")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Whether the signed-in user may cancel orders (cashiers and waiters may not). */
export function useCanCancelOrders() {
  const { data: me } = useCurrentUser();
  return hasPermission(me?.user, "orders.cancel");
}
