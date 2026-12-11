"use client";

import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateSupplier } from "@/hooks/use-inventory";
import { ApiError } from "@/lib/api";

export function AddSupplierDialog({ branchId }: { branchId: string | null }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [creditDays, setCreditDays] = useState("");
  const createSupplier = useCreateSupplier(branchId);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    createSupplier.mutate(
      {
        name,
        contactName: contactName || undefined,
        phone: phone || undefined,
        email: email || undefined,
        creditDays: creditDays.trim() === "" ? null : Number(creditDays),
        isActive: true,
      },
      {
        onSuccess: () => {
          toast.success(t("{name} added", { name }));
          setOpen(false);
          setName("");
          setContactName("");
          setPhone("");
          setEmail("");
          setCreditDays("");
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not add supplier")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm">{t("New supplier")}</Button>} />
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t("New supplier")}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="s-name">{t("Business name")}</Label>
            <Input id="s-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="s-contact">{t("Contact person")}</Label>
            <Input id="s-contact" value={contactName} onChange={(e) => setContactName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="s-phone">{t("Phone")}</Label>
            <Input id="s-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="s-email">{t("Email")}</Label>
            <Input id="s-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="s-credit">{t("Credit days (optional)")}</Label>
            <Input
              id="s-credit"
              type="number"
              min="0"
              max="365"
              value={creditDays}
              onChange={(e) => setCreditDays(e.target.value)}
              placeholder={t("Days to pay a bill, e.g. 30")}
            />
            <p className="text-xs text-muted-foreground">
              {t("Used only to show when a bill falls due on the ledger.")}
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={createSupplier.isPending}>
              {createSupplier.isPending ? t("Adding…") : t("Add supplier")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
