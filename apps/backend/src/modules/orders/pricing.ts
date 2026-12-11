// Server-authoritative pricing. Mirrors the hard-won lesson from
// nodedr-pos (see its project memory): the price entered against a menu
// item is TAX-INCLUSIVE, not tax-exclusive — GST/VAT must be backed OUT of
// it, never added on top. A flat/percent discount is computed against the
// tax-inclusive subtotal directly (the rupee amount a cashier actually
// types), not against an already-backed-out exclusive base — computing it
// the other way under-discounts the customer, a distinct trap from the
// inclusive/exclusive bug itself.
//
// Never re-derive this from scratch on future pricing changes — round with
// round2, verify numerically (a clean MRP like 118 at 18% backs out to
// exactly 100), and confirm totalAmount never exceeds the sum of entered
// prices before any discount.
//
// Multi-region tax (2026-09-27): a branch's taxMode decides how a raw menu
// item price is turned into the tax-inclusive unit price this file works
// off of. INCLUSIVE (India GST / EU VAT / Spain IVA — tax-inclusive menu
// prices are the norm/regulation in all three) passes the entered price
// through unchanged, exactly as before. EXCLUSIVE (US sales tax — prices
// are conventionally shown pre-tax, tax added at checkout) grosses it up
// by the tax rate first. toEffectiveInclusiveUnitPrice is the ONLY place
// that conversion happens; priceLine/computeOrderTotals below are
// unchanged and still always operate on an inclusive amount, so every
// downstream consumer (OrderItem.lineTotal, receipts, refunds, KOTs) keeps
// working exactly as it did before this file existed.

import { round2 } from '../../common/money';
export { round2 } from '../../common/money';

import type { TaxMode } from '@nodedr-restaurant/types';

export function toEffectiveInclusiveUnitPrice(
  rawUnitPrice: number,
  taxRatePercent: number,
  taxMode: TaxMode,
): number {
  if (taxMode === 'EXCLUSIVE' && taxRatePercent > 0) {
    return round2(rawUnitPrice * (1 + taxRatePercent / 100));
  }
  return round2(rawUnitPrice);
}

export interface PricedLineInput {
  quantity: number;
  unitPriceInclusive: number; // menuItem.price + sum(selected modifier.priceAdjustment)
  taxRatePercent: number;
}

export interface PricedLine {
  lineTotal: number; // inclusive
  taxAmount: number; // informational breakup only, already inside lineTotal
}

export function priceLine(input: PricedLineInput): PricedLine {
  const lineTotal = round2(input.unitPriceInclusive * input.quantity);
  const rate = input.taxRatePercent / 100;
  const taxAmount = rate > 0 ? round2(lineTotal - lineTotal / (1 + rate)) : 0;
  return { lineTotal, taxAmount };
}

/**
 * An item-level discount: a percentage off the line and/or a flat amount off
 * it, both taken from the tax-INCLUSIVE line total (the same rule as the
 * bill-level discount, so the two can never be taxed differently). The
 * effective per-unit price comes back so the stored line always satisfies
 * "unit price x quantity = line total", which is what every later recompute
 * and every printed bill relies on.
 */
export function priceLineWithDiscount(
  input: PricedLineInput & { discountPercent?: number; discountFlat?: number },
): PricedLine & {
  discountPercent: number;
  discountAmount: number;
  effectiveUnitPrice: number;
} {
  const pct = Math.min(100, Math.max(0, input.discountPercent ?? 0));
  const flat = Math.max(0, input.discountFlat ?? 0);
  const full = priceLine(input);
  if (pct === 0 && flat === 0) {
    return {
      ...full,
      discountPercent: 0,
      discountAmount: 0,
      effectiveUnitPrice: round2(input.unitPriceInclusive),
    };
  }
  const afterPercent = round2(full.lineTotal * (1 - pct / 100));
  const lineTotal = round2(Math.max(0, afterPercent - flat));
  const effectiveUnitPrice =
    input.quantity > 0 ? round2(lineTotal / input.quantity) : lineTotal;
  const rate = input.taxRatePercent / 100;
  const taxAmount =
    rate > 0 ? round2(lineTotal - lineTotal / (1 + rate)) : 0;
  return {
    lineTotal,
    taxAmount,
    discountPercent: pct,
    discountAmount: round2(full.lineTotal - lineTotal),
    effectiveUnitPrice,
  };
}

export interface OrderTotals {
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
}

export function computeOrderTotals(
  lines: PricedLine[],
  discountPercent = 0,
  discountFlat = 0,
): OrderTotals {
  const subtotal = round2(lines.reduce((sum, l) => sum + l.lineTotal, 0));
  const taxAmount = round2(lines.reduce((sum, l) => sum + l.taxAmount, 0));

  const percentDiscount = round2((subtotal * discountPercent) / 100);
  const discountAmount = round2(
    Math.min(percentDiscount + discountFlat, subtotal),
  );

  const totalAmount = round2(subtotal - discountAmount);

  return { subtotal, taxAmount, discountAmount, totalAmount };
}
