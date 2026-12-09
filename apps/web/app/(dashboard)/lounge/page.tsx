"use client";

import { MessageCircle, VolumeX, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranch } from "@/hooks/use-branch";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";
import { ApiError } from "@/lib/api";
import { useLoungeMute, useLoungeState, useLoungeToggle } from "@/hooks/use-lounge";

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export default function LoungePage() {
  const { t } = useI18n();
  const { branchId } = useBranch();
  const state = useLoungeState(branchId);
  const toggle = useLoungeToggle(branchId);
  const mute = useLoungeMute(branchId);

  const data = state.data;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageCircle className="h-5 w-5 text-primary" aria-hidden />
          <h1 className="text-xl font-semibold">{t("Social Lounge")}</h1>
        </div>
        {data && (
          <Button
            variant={data.enabled ? "default" : "outline"}
            className="min-h-11"
            disabled={toggle.isPending}
            onClick={() =>
              toggle.mutate(!data.enabled, { onError: (e) => toast.error(errMsg(e, t("Could not save"))) })
            }
          >
            {data.enabled ? t("Lounge is ON") : t("Lounge is OFF")}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {t("Guests join from their table QR and chat with other tables. You can mute any table here.")}
      </p>

      {state.isLoading && <Skeleton className="h-32 w-full" />}

      {data && (
        <>
          <Card className="space-y-2 p-4">
            <h2 className="font-medium">{t("Tables in the lounge")} ({data.sessions.length})</h2>
            {data.sessions.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("No tables have joined yet.")}</p>
            )}
            <div className="space-y-2">
              {data.sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-2 rounded-lg border p-3">
                  <div>
                    <p className="text-sm font-medium">{s.tableLabel}</p>
                    <p className="text-xs text-muted-foreground">{s.nick}</p>
                  </div>
                  <Button
                    variant={s.muted ? "default" : "outline"}
                    size="sm"
                    className="min-h-11"
                    disabled={mute.isPending}
                    onClick={() =>
                      mute.mutate({ sessionId: s.id, muted: !s.muted }, { onError: (e) => toast.error(errMsg(e, t("Could not save"))) })
                    }
                  >
                    {s.muted ? <Volume2 className="mr-1 h-4 w-4" /> : <VolumeX className="mr-1 h-4 w-4" />}
                    {s.muted ? t("Unmute") : t("Mute")}
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          <Card className="space-y-2 p-4">
            <h2 className="font-medium">{t("Recent messages")}</h2>
            {data.messages.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("No messages yet.")}</p>
            )}
            <div className="space-y-1">
              {data.messages.map((m) => (
                <p key={m.id} className="break-words text-sm">
                  <span className="font-medium">{m.nick}</span>
                  <span className="text-muted-foreground"> ({m.tableLabel}): </span>
                  {m.text}
                </p>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
