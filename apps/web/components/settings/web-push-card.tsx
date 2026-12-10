"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  currentSubscription,
  pushSupported,
  subscribeToPush,
  unsubscribeFromPush,
} from "@/lib/web-push";

type State = "checking" | "unsupported" | "blocked" | "off" | "on";

// Settings > Notifications. This is what makes an alert arrive while the site
// is closed: the browser keeps a push subscription, and the service worker
// (/sw.js) shows the notification even with no tab open.
export function WebPushCard() {
  const { t } = useI18n();
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [note, setNote] = useState("");

  const refresh = useCallback(async () => {
    if (!pushSupported()) {
      setState("unsupported");
      return;
    }
    try {
      const cfg = await api.get<{ enabled: boolean; publicKey: string }>("/push/web/config");
      setPublicKey(cfg.publicKey);
      if (!cfg.enabled) {
        setState("unsupported");
        return;
      }
      const sub = await currentSubscription();
      if (Notification.permission === "denied") setState("blocked");
      else if (sub) setState("on");
      else setState("off");
    } catch {
      setState("unsupported");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const enable = async () => {
    setBusy(true);
    setNote("");
    try {
      const payload = await subscribeToPush(publicKey);
      await api.post("/push/web/subscribe", payload);
      setState("on");
      setNote(t("On for this device. Send a test to check it works."));
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (message === "permission-denied") {
        setState("blocked");
      } else {
        toast.error(t("Could not turn on notifications"));
      }
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setNote("");
    try {
      const endpoint = await unsubscribeFromPush();
      if (endpoint) await api.post("/push/web/unsubscribe", { endpoint });
      setState("off");
      setNote(t("Off for this device."));
    } catch {
      toast.error(t("Could not turn off notifications"));
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setNote("");
    try {
      const res = await api.post<{ sent: number; failed: number; subscriptions: number }>(
        "/push/web/test",
        {},
      );
      if (res.sent > 0) setNote(t("Test sent. It should appear even if you close this page."));
      else if (res.subscriptions === 0) setNote(t("Turn notifications on first."));
      else toast.error(t("The browser's push service rejected the test"));
    } catch {
      toast.error(t("Could not send the test notification"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div>
        <h2 className="text-[18px] font-medium text-foreground">{t("Notifications")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Get an alert on this device when a new order arrives or a payment comes in, even when this site is closed. Install the app on your phone's home screen for the most reliable delivery.")}
        </p>
      </div>

      {state === "checking" && <p className="text-sm text-muted-foreground">{t("Checking…")}</p>}

      {state === "unsupported" && (
        <p className="text-sm text-muted-foreground">
          {t("This browser cannot receive background notifications. On iPhone, add the site to your home screen first, then open it from there.")}
        </p>
      )}

      {state === "blocked" && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {t("Notifications are blocked for this site. Open your browser's site settings, allow notifications, then reload this page.")}
          </p>
        </div>
      )}

      {(state === "off" || state === "on") && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-foreground">
            {state === "on" ? t("On for this device") : t("Off for this device")}
          </span>
          {state === "off" ? (
            <Button type="button" onClick={enable} disabled={busy}>
              {t("Turn on notifications")}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={sendTest} disabled={busy}>
                {t("Send a test notification")}
              </Button>
              <Button type="button" variant="ghost" onClick={disable} disabled={busy}>
                {t("Turn off")}
              </Button>
            </>
          )}
        </div>
      )}

      {note && <p className="text-sm text-foreground">{note}</p>}
    </Card>
  );
}
