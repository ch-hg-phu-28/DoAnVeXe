import { describeRule, discountFor } from './coupon-rule';

const rule = (r = {}) => ({ percent: null, amount: null, maxDiscount: null, minOrder: 0, ...r });

describe('Mã giảm giá', () => {
  it('giảm theo %, làm tròn tới đồng', () => {
    expect(discountFor(rule({ percent: 10 }), 300_000)).toBe(30_000);
    expect(discountFor(rule({ percent: 15 }), 99_999)).toBe(15_000);
  });

  it('không vượt mức giảm tối đa', () => {
    expect(discountFor(rule({ percent: 10, maxDiscount: 50_000 }), 900_000)).toBe(50_000);
    expect(discountFor(rule({ amount: 80_000, maxDiscount: 50_000 }), 900_000)).toBe(50_000);
  });

  it('không giảm quá giá trị đơn', () => {
    expect(discountFor(rule({ amount: 500_000 }), 200_000)).toBe(200_000);
  });

  it('mô tả ghi rõ mức tối đa và đơn tối thiểu', () => {
    expect(describeRule(rule({ percent: 10, maxDiscount: 50_000, minOrder: 200_000 }))).toBe('Giảm 10%, tối đa 50.000đ, đơn từ 200.000đ');
    expect(describeRule(rule({ amount: 30_000 }))).toBe('Giảm 30.000đ');
  });
});
