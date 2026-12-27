"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import {
  isSessionLost,
  subscribeSessionLost,
} from "@/lib/session-lost";
import { Volume2, VolumeX, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNotificationMute } from "@/hooks/use-notification-mute";
import { playNotificationFeedback } from "@/lib/notification-feedback";
import { unlockAudio, useAudioUnlocked } from "@/lib/audio-unlock";
import { useRealtimeState } from "@/lib/realtime-status";

// Two things a kitchen screen has to be honest about: whether live updates
// are flowing, and whether it is actually allowed to make noise. A browser
// blocks sound until the page is touched, so an untouched screen says so and
// offers one tap to turn it on instead of silently missing every new ticket.
export function LiveStatus() {
  const { t } = useI18n();
  const state = useRealtimeState();
  const unlocked = useAudioUnlocked();
  const [muted, toggleMute] = useNotificationMute();
  // A signed-out kitchen screen is worse than a silent one: it looks normal and
  // shows nothing new. Cover it and say so.
  const [sessionLost, setSessionLost] = useState(false);

  useEffect(() => {
    if (isSessionLost()) setSessionLost(true);
    return subscribeSessionLost(() => {
      setSessionLost(true);
      if (unlocked) playNotificationFeedback();
    });
  }, [unlocked]);

  if (sessionLost) {
    return (
      <div
        role="alert"
        className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-destructive px-6 text-center text-destructive-foreground"
      >
        <VolumeX className="h-12 w-12" aria-hidden />
        <p className="text-2xl font-semibold sm:text-3xl">
          {t("Signed out - this kitchen screen is blind")}
        </p>
        <p className="max-w-lg text-sm sm:text-base">
          {t("No new tickets are reaching this screen any more. Sign in again to start them.")}
        </p>
        <Button
          type="button"
          className="h-14 px-8 text-lg"
          onClick={() => {
            window.location.href = "/login";
          }}
        >
          {t("Sign in")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {state === "offline" && (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
          {t("Live updates are paused - reconnecting. Tickets may be out of date. On a phone, status changes are saved on this phone and sent when the connection is back; printing and rejecting still need a connection.")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!muted && !unlocked && (
          // A kitchen screen is usually opened once and never touched, so the
          // browser keeps it silent. This has to be impossible to miss: a big
          // red strip, not a small chip.
          <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/10 px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <VolumeX className="h-5 w-5 shrink-0 text-destructive" aria-hidden />
              {t("New-ticket sound is OFF on this screen — tap the button once to turn it on")}
            </p>
            <Button
              type="button"
              className="h-11"
              onClick={() => {
                void unlockAudio().then((ok) => ok && playNotificationFeedback());
              }}
            >
              <Volume2 className="h-4 w-4" aria-hidden />
              {t("Turn on sound")}
            </Button>
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-11"
          aria-pressed={muted}
          onClick={toggleMute}
          title={t("Per-device setting")}
        >
          {muted ? <VolumeX className="h-4 w-4" aria-hidden /> : <Volume2 className="h-4 w-4" aria-hidden />}
          {muted ? t("Sound off") : t("Sound on")}
        </Button>
      </div>
    </div>
  );
}
