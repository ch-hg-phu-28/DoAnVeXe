/** Phần tính toán thuần của mã giảm giá (F12), tách riêng để viết unit test. */
export interface CouponRule {
  percent: number | null;
  amount: number | null;
  maxDiscount: number | null;
  minOrder: number;
}

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

/** Số tiền được giảm: không vượt mức tối đa và không vượt giá trị đơn */
export function discountFor(c: CouponRule, subtotal: number): number {
  let discount = c.percent ? Math.round((subtotal * c.percent) / 100) : (c.amount ?? 0);
  if (c.maxDiscount) discount = Math.min(discount, c.maxDiscount);
  return Math.min(discount, subtotal);
}

/** Điều kiện của mã, luôn ghi rõ mức giảm tối đa. Ví dụ "Giảm 10%, tối đa 50.000đ, đơn từ 200.000đ" */
export function describeRule(c: CouponRule): string {
  const parts = [c.percent ? `Giảm ${c.percent}%` : `Giảm ${vnd(c.amount ?? 0)}`];
  if (c.maxDiscount) parts.push(`tối đa ${vnd(c.maxDiscount)}`);
  if (c.minOrder) parts.push(`đơn từ ${vnd(c.minOrder)}`);
  return parts.join(', ');
}
