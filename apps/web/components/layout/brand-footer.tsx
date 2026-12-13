"use client";

import { useI18n } from "@/lib/i18n/context";

export function BrandFooter({ collapsed = false }: { collapsed?: boolean }) {
  const { t } = useI18n();
  if (collapsed) {
    return (
      <div className="border-t border-sidebar-border px-1 py-3 text-center">
        <span className="text-[10px] font-medium leading-tight text-sidebar-foreground/70">{t("Anshul Software")}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5 border-t border-sidebar-border px-4 py-3">
      <span className="text-left text-xs font-semibold leading-tight text-sidebar-foreground/80">
        {t("Anshul Software")}
      </span>
      <a
        href="https://ghartak-pay8.onrender.com"
        target="_blank"
        rel="noopener noreferrer"
        className="text-left text-[11px] font-semibold leading-tight text-sidebar-foreground/80 hover:text-sidebar-foreground hover:underline"
      >
        {t("GharTak — Chandausi ka apna food app")}
      </a>
      <a
        href="https://github.com/neha2905mathur/orderrestro-nfp"
        target="_blank"
        rel="noopener noreferrer"
        className="text-left text-[11px] leading-tight text-sidebar-foreground/60 hover:text-sidebar-foreground hover:underline"
      >
        {t("Based on OrderRestro (AGPL-3.0) — Source code")}
      </a>
    </div>
  );
}
