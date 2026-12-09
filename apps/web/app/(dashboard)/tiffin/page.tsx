"use client";

import { useState } from "react";
import { Minus, Plus, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranch } from "@/hooks/use-branch";
import { useI18n } from "@/lib/i18n/context";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { toast } from "@/lib/toast";
import { ApiError } from "@/lib/api";
import {
  useCreateSubscription,
  useTickMeals,
  useTiffinBill,
  useTiffinSubscriptions,
  useUpdateSubscription,
} from "@/hooks/use-tiffin";

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function BillCard({ id, month }: { id: string; month: string }) {
  const { t } = useI18n();
  const { currency: formatMoney } = useStaffFormat();
  const bill = useTiffinBill(id, month);
  if (bill.isLoading) return <Skeleton className="h-16 w-full" />;
  if (!bill.data) return null;
  const b = bill.data;
  return (
    <div className="rounded-lg border bg-secondary/40 p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{t("Bill for")} {b.month}</span>
        <span className="text-lg font-semibold">{formatMoney(b.total)}</span>
      </div>
      <p className="mt-1 text-muted-foreground">
        {b.days} {t("days")} · {b.meals} {t("meals")} × {formatMoney(b.mealRate)}
      </p>
      {b.ticks.length > 0 && (
        <p className="mt-2 break-words text-xs text-muted-foreground">
          {b.ticks.map((tk) => `${tk.date.slice(8)} (${tk.meals})`).join(", ")}
        </p>
      )}
    </div>
  );
}

export default function TiffinPage() {
  const { t } = useI18n();
  const { branchId } = useBranch();
  const { currency: formatMoney } = useStaffFormat();
  const subs = useTiffinSubscriptions(branchId);
  const create = useCreateSubscription(branchId);
  const update = useUpdateSubscription(branchId);
  const tick = useTickMeals(branchId);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [rate, setRate] = useState("");
  const [mealsPerDay, setMealsPerDay] = useState("1");
  const [billFor, setBillFor] = useState<string | null>(null);
  const month = new Date().toISOString().slice(0, 7);

  const addSubscriber = () => {
    const mealRate = Number(rate);
    if (!name.trim() || !Number.isFinite(mealRate) || mealRate <= 0) {
      toast.error(t("Name and a valid meal rate are required"));
      return;
    }
    create.mutate(
      { name: name.trim(), phone: phone.trim() || undefined, mealRate, mealsPerDay: Number(mealsPerDay) || 1 },
      {
        onSuccess: () => {
          setName(""); setPhone(""); setRate(""); setMealsPerDay("1");
          toast.success(t("Subscriber added"));
        },
        onError: (e) => toast.error(errMsg(e, t("Could not add subscriber"))),
      },
    );
  };

  const setMeals = (id: string, meals: number) =>
    tick.mutate({ id, meals: Math.max(meals, 0) }, { onError: (e) => toast.error(errMsg(e, t("Could not save")))});

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="flex items-center gap-2">
        <UtensilsCrossed className="h-5 w-5 text-primary" aria-hidden />
        <h1 className="text-xl font-semibold">{t("Tiffin subscriptions")}</h1>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("Regular customers on a monthly meal plan. Tick today's meals with one tap; the month-end bill adds itself up.")}
      </p>

      <Card className="space-y-3 p-4">
        <h2 className="font-medium">{t("Add subscriber")}</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Input placeholder={t("Name")} value={name} onChange={(e) => setName(e.target.value)} className="col-span-2 sm:col-span-1" />
          <Input placeholder={t("Phone (optional)")} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
          <Input placeholder={t("Rate per meal")} value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" />
          <Input placeholder={t("Meals/day")} value={mealsPerDay} onChange={(e) => setMealsPerDay(e.target.value)} inputMode="numeric" />
        </div>
        <Button onClick={addSubscriber} disabled={create.isPending} className="min-h-11 w-full sm:w-auto">
          {t("Add subscriber")}
        </Button>
      </Card>

      {subs.isLoading && <Skeleton className="h-32 w-full" />}

      <div className="space-y-3">
        {(subs.data ?? []).map((s) => {
          const todayMeals = s.ticks[0]?.meals ?? 0;
          return (
            <Card key={s.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{s.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {formatMoney(Number(s.mealRate))}/{t("meal")} · {s.mealsPerDay}/{t("day")}
                    {s.phone ? ` · ${s.phone}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!s.active && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">{t("Paused")}</span>}
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    onClick={() =>
                      update.mutate(
                        { id: s.id, active: !s.active },
                        { onError: (e) => toast.error(errMsg(e, t("Could not save"))) },
                      )
                    }
                  >
                    {s.active ? t("Pause") : t("Resume")}
                  </Button>
                </div>
              </div>

              {s.active && (
                <div className="flex items-center justify-between gap-3 rounded-lg border p-2">
                  <span className="text-sm">{t("Today's meals")}</span>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="icon" className="min-h-11 min-w-11" aria-label={t("One less meal")}
                      onClick={() => setMeals(s.id, todayMeals - 1)} disabled={todayMeals === 0 || tick.isPending}>
                      <Minus className="h-4 w-4" />
                    </Button>
                    <span className="w-8 text-center text-lg font-semibold">{todayMeals}</span>
                    <Button variant="outline" size="icon" className="min-h-11 min-w-11" aria-label={t("One more meal")}
                      onClick={() => setMeals(s.id, todayMeals + 1)} disabled={tick.isPending}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}

              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setBillFor(billFor === s.id ? null : s.id)}>
                {billFor === s.id ? t("Hide bill") : t("This month's bill")}
              </Button>
              {billFor === s.id && <BillCard id={s.id} month={month} />}
            </Card>
          );
        })}
      </div>

      {subs.data?.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {t("No tiffin subscribers yet. Add the first one above.")}
        </p>
      )}
    </div>
  );
}
