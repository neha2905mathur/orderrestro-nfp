"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { BellRing, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";
import {
  alertState,
  enableAlerts,
  ensurePushOn,
  subscribeAlertState,
  type AlertState,
} from "@/lib/push-keepalive";

function useAlertState(): AlertState {
  return useSyncExternalStore(subscribeAlertState, alertState, () => "checking" as AlertState);
}

// Shown on the Orders screen, where the owner watches for new orders. It never
// hides a broken setup: blocked permission gets a red card with the exact fix,
// and a device that simply never said yes gets one clear button.
export function OrdersAlertsBanner() {
  const { t } = useI18n();
  const state = useAlertState();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void ensurePushOn();
  }, []);

  if (state === "on" || state === "unsupported" || state === "checking") return null;

  if (state === "blocked") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/10 p-4">
        <div className="flex items-start gap-2">
          <BellOff className="mt-0.5 h-4 w-4 text-destructive" aria-hidden />
          <div>
            <p className="text-sm font-medium text-foreground">{t("Order notifications are blocked in this browser")}</p>
            <p className="text-xs text-muted-foreground">
              {t("Tap the lock icon next to the address, set Notifications to Allow, then reload this page. Alerts will come back on by themselves.")}
            </p>
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await enableAlerts();
            setBusy(false);
          }}
        >
          {t("Try again")}
        </Button>
      </div>
    );
  }

  if (state === "no-key") {
    return (
      <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-sm text-foreground">
        {t("Notifications are not set up on the server yet, so this device cannot receive order alerts.")}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-4">
      <div className="flex items-start gap-2">
        <BellRing className="mt-0.5 h-4 w-4 text-amber-600" aria-hidden />
        <div>
          <p className="text-sm font-medium text-foreground">{t("Order alerts are off on this device")}</p>
          <p className="text-xs text-muted-foreground">
            {t("Turn them on once: a notification will reach this phone even when Chrome is closed.")}
          </p>
        </div>
      </div>
      <Button
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await enableAlerts();
          setBusy(false);
        }}
      >
        <BellRing className="mr-1.5 h-4 w-4" aria-hidden />
        {t("Turn on order alerts")}
      </Button>
    </div>
  );
}
