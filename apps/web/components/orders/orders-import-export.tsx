"use client";

import { useRef, useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { useI18n } from "@/lib/i18n/context";
import { api, ApiError } from "@/lib/api";
import { saveFileInApp } from "@/lib/native";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/lib/toast";

// History export (one click, CSV) and historical-order import (CSV with
// validation and a sample file). Both are owner/admin tools on the History
// tab; the backend records every import in the Audit Log.

const CSV_HEADER = ["orderNumber", "date", "guestName", "status", "paymentMethod", "item", "quantity", "portion"];

const SAMPLE_ROWS = [
  ["", "2026-12-01", "Ramesh", "PAID", "CASH", "Paneer Butter Masala", "1", "FULL"],
  ["", "2026-12-01", "Ramesh", "PAID", "CASH", "Butter Naan", "2", ""],
  ["", "2026-12-01", "Sita", "CANCELLED", "CASH", "Veg Biryani", "1", "HALF"],
];

const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows: string[][]) => rows.map((r) => r.map(esc).join(",")).join("\r\n");

async function downloadFile(name: string, text: string) {
  const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
  if (await saveFileInApp(name, blob)) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Minimal CSV parser: commas, double-quoted fields, CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

interface ImportRowDto {
  orderNumber?: string;
  date?: string;
  guestName?: string;
  status: "PAID" | "CANCELLED";
  paymentMethod: string;
  items: { name?: string; sku?: string; quantity: number; portion?: "HALF" | "FULL" }[];
}

interface ImportResponse {
  imported: number;
  failed: { row: number; ok: boolean; error?: string }[];
  orders: { row: number; ok: boolean; orderNumber?: string }[];
}

/** Turn flat CSV lines into order rows: same orderNumber = one bill with several items. */
function rowsFromCsv(text: string): { rows: ImportRowDto[]; problems: string[] } {
  const table = parseCsv(text);
  const problems: string[] = [];
  if (table.length < 2) return { rows: [], problems: ["The file has no data rows."] };
  const head = table[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => head.indexOf(name);
  const cNum = col("ordernumber"), cDate = col("date"), cGuest = col("guestname"),
    cStatus = col("status"), cPay = col("paymentmethod"), cItem = col("item"),
    cQty = col("quantity"), cPortion = col("portion");
  if (cItem < 0 || cQty < 0) return { rows: [], problems: ["The file needs at least the columns: item, quantity"] };
  const byNumber = new Map<string, ImportRowDto>();
  const rows: ImportRowDto[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (c: number) => (c >= 0 ? (cells[c] ?? "").trim() : "");
    const item = get(cItem);
    const qty = Number(get(cQty));
    if (!item) { problems.push(`Line ${line}: missing item name`); return; }
    if (!Number.isInteger(qty) || qty < 1) { problems.push(`Line ${line}: bad quantity "${get(cQty)}"`); return; }
    const status = (get(cStatus) || "PAID").toUpperCase();
    if (status !== "PAID" && status !== "CANCELLED") { problems.push(`Line ${line}: status must be PAID or CANCELLED`); return; }
    const portionRaw = get(cPortion).toUpperCase();
    if (portionRaw && portionRaw !== "HALF" && portionRaw !== "FULL") { problems.push(`Line ${line}: portion must be HALF or FULL`); return; }
    const number = get(cNum);
    let order = number ? byNumber.get(number.toLowerCase()) : undefined;
    if (!order) {
      order = {
        ...(number ? { orderNumber: number } : {}),
        ...(get(cDate) ? { date: get(cDate) } : {}),
        ...(get(cGuest) ? { guestName: get(cGuest) } : {}),
        status: status as "PAID" | "CANCELLED",
        paymentMethod: (get(cPay) || "CASH").toUpperCase(),
        items: [],
      };
      rows.push(order);
      if (number) byNumber.set(number.toLowerCase(), order);
    }
    order.items.push({ name: item, quantity: qty, ...(portionRaw ? { portion: portionRaw as "HALF" | "FULL" } : {}) });
  });
  return { rows, problems };
}

export function ExportOrdersButton({ branchId, from, to }: { branchId: string | null; from?: string; to?: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!branchId) return;
    setBusy(true);
    try {
      const q = new URLSearchParams({ branchId });
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const res = await fetch(`/api/v1/orders/export?${q}`, { credentials: "include" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message ?? `Export failed (${res.status})`);
      }
      const text = await res.text();
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadFile(`orders-${stamp}.csv`, text);
      toast.success(t("Orders exported."));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Export failed"));
    } finally { setBusy(false); }
  };
  return (
    <Button type="button" variant="outline" size="sm" disabled={busy || !branchId} onClick={() => void run()}>
      <Download className="h-3.5 w-3.5" /> {busy ? t("Exporting…") : t("Export CSV")}
    </Button>
  );
}

export function ImportOrdersDialog({ branchId, onImported }: { branchId: string | null; onImported: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<{ rows: ImportRowDto[]; problems: string[] } | null>(null);
  const [done, setDone] = useState<ImportResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null); setParsed(null); setDone(null);
    if (input.current) input.current.value = "";
  };
  const close = (o: boolean) => { setOpen(o); if (!o) reset(); };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setDone(null);
    setParsed(rowsFromCsv(await f.text()));
  };

  const submit = async () => {
    if (!parsed || !branchId) return;
    setBusy(true);
    try {
      const res = await api.post<ImportResponse>(`/orders/import?branchId=${branchId}`, { rows: parsed.rows });
      setDone(res);
      onImported();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("Import failed"));
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Upload className="h-3.5 w-3.5" /> {t("Import orders")}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Import orders from CSV")}</DialogTitle>
        </DialogHeader>
        {done ? (
          <div className="flex flex-col gap-3" role="status">
            <p className="text-sm font-medium text-foreground">
              {t("Imported {count} orders.", { count: done.imported })}
              {done.failed.length > 0 ? ` ${t("{count} rows were skipped.", { count: done.failed.length })}` : ""}
            </p>
            {done.failed.length > 0 && (
              <ul className="max-h-48 overflow-y-auto rounded-lg bg-secondary p-3 text-xs text-muted-foreground">
                {done.failed.map((f) => (
                  <li key={f.row}>{t("Row {row}: {error}", { row: f.row, error: f.error ?? "" })}</li>
                ))}
              </ul>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={reset}>{t("Import another file")}</Button>
              <Button onClick={() => close(false)}>{t("Done")}</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground">
              <li>{t("Download the example file and open it in Excel, Google Sheets or LibreOffice.")}</li>
              <li>{t("Replace the sample rows with yours. Required columns:")} <span className="font-medium text-foreground">item, quantity</span>.</li>
              <li>{t("Rows with the same orderNumber become one bill with several items. Blank orderNumber makes a new bill per row.")}</li>
            </ol>
            <p className="text-xs text-muted-foreground">
              {t("Items are matched to your live menu by name (or SKU), so totals always use today's prices. Imported bills are recorded in the Audit Log.")}
            </p>
            <div>
              <Button variant="outline" size="sm" onClick={() => void downloadFile("orders-import-example.csv", toCsv([CSV_HEADER, ...SAMPLE_ROWS]))}>
                <FileSpreadsheet className="h-3.5 w-3.5" /> {t("Download example file")}
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="orders-csv" className="text-sm font-medium text-foreground">{t("CSV file")}</label>
              <input
                id="orders-csv"
                ref={input}
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void onFile(e.target.files?.[0])}
                className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-sm file:font-medium"
              />
            </div>
            {parsed && (
              <div className="rounded-lg bg-secondary p-3 text-sm">
                <p className="font-medium text-foreground">{t("{count} bills ready to import", { count: parsed.rows.length })}</p>
                {parsed.problems.length > 0 && (
                  <ul className="mt-1 max-h-32 overflow-y-auto text-xs text-destructive">
                    {parsed.problems.slice(0, 20).map((p, i) => <li key={i}>{p}</li>)}
                  </ul>
                )}
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => close(false)}>{t("Cancel")}</Button>
              <Button disabled={busy || !parsed || parsed.rows.length === 0} onClick={() => void submit()}>
                {busy ? t("Importing…") : t("Import {count} bills", { count: parsed?.rows.length ?? 0 })}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
