import { computeOrderTotals, priceLineWithDiscount } from './pricing';

// Item-level discount arithmetic: taken off the tax-inclusive line total (the
// same rule as a bill-level discount), the effective unit price always
// multiplies back to the line total, and the tax breakup follows the money.
describe('priceLineWithDiscount', () => {
  it('leaves an undiscounted line exactly as priceLine does', () => {
    const line = priceLineWithDiscount({
      quantity: 2,
      unitPriceInclusive: 100,
      taxRatePercent: 5,
    });
    expect(line.lineTotal).toBe(200);
    expect(line.discountAmount).toBe(0);
    expect(line.effectiveUnitPrice).toBe(100);
    expect(line.taxAmount).toBe(9.52);
  });

  it('takes a percentage off the line and taxes only what is charged', () => {
    const line = priceLineWithDiscount({
      quantity: 2,
      unitPriceInclusive: 100,
      taxRatePercent: 5,
      discountPercent: 10,
    });
    expect(line.lineTotal).toBe(180);
    expect(line.discountAmount).toBe(20);
    expect(line.effectiveUnitPrice).toBe(90);
    expect(line.effectiveUnitPrice * 2).toBe(line.lineTotal);
    expect(line.taxAmount).toBe(8.57);
  });

  it('takes a flat amount off the line, never below zero', () => {
    const line = priceLineWithDiscount({
      quantity: 1,
      unitPriceInclusive: 50,
      taxRatePercent: 0,
      discountFlat: 500,
    });
    expect(line.lineTotal).toBe(0);
    expect(line.discountAmount).toBe(50);
    expect(line.effectiveUnitPrice).toBe(0);
  });

  it('a discounted line and the bill totals agree', () => {
    const a = priceLineWithDiscount({
      quantity: 3,
      unitPriceInclusive: 33.33,
      taxRatePercent: 5,
      discountPercent: 12.5,
    });
    const b = priceLineWithDiscount({
      quantity: 1,
      unitPriceInclusive: 250,
      taxRatePercent: 5,
    });
    const totals = computeOrderTotals([a, b]);
    expect(totals.subtotal).toBe(Number((a.lineTotal + b.lineTotal).toFixed(2)));
    expect(totals.totalAmount).toBe(totals.subtotal);
  });
});
