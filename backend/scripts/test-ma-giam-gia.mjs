// Kiểm thử API ngày 8: F12 áp mã giảm giá, F31 quản lý mã.
// Chạy trong thư mục backend khi server đang chạy với DISABLE_THROTTLE=true (đã migrate + seed):
//   node scripts/test-ma-giam-gia.mjs
// CHỈ dùng database trên máy dev: script tạo tài khoản, mã và đơn thử, và sửa hạn thanh toán của đơn do chính nó tạo.
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:3000/api';
const db = new PrismaClient();
const rnd = () => Math.random().toString(36).slice(2, 8);
let pass = 0;
let fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? 'DAT ' : 'SAI '} ${name}${ok ? '' : ` (mong ${JSON.stringify(want)}, nhận ${JSON.stringify(got)})`}`);
}
async function call(method, path, body, token) {
  const r = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  return { status: r.status, data: j?.data, code: j?.error?.code };
}
const newUser = async () =>
  (await call('POST', '/auth/register', { fullName: 'Khách Thử Mã', email: `ma-${rnd()}@example.com`, phone: '0911000001', password: 'Matkhau@123' })).data.accessToken;

const admin = (await call('POST', '/auth/login', { email: 'admin@example.com', password: process.env.SEED_PASSWORD ?? 'Matkhau@123' })).data.accessToken;
const day = 86_400_000;
const newCoupon = async (extra = {}) => {
  const r = await call('POST', '/admin/coupons', {
    code: `T${rnd().toUpperCase()}`, amount: 10000, usageLimit: 1,
    validFrom: new Date(Date.now() - day).toISOString(), validTo: new Date(Date.now() + day).toISOString(), ...extra,
  }, admin);
  return r.data ?? r;
};
const used = async (id) => (await db.coupon.findUnique({ where: { id } })).usedCount;

// Lấy chuyến xa nhất (hủy được, phí 10%) và các ghế còn trống
const trip = await db.trip.findFirst({ where: { basePrice: 300000, status: 'SCHEDULED' }, orderBy: { departAt: 'desc' }, include: { route: { include: { stops: { orderBy: { orderNo: 'asc' } } } } } });
const free = (await call('GET', `/trips/${trip.id}/seats`)).data.seats.filter((s) => s.status === 'AVAILABLE').map((s) => s.seatId);
const [pickup, dropoff] = [trip.route.stops[0].id, trip.route.stops.at(-1).id];
async function book(token, couponCode) {
  const seatId = free.pop();
  await call('POST', `/trips/${trip.id}/holds`, { seatIds: [seatId] }, token);
  return call('POST', '/bookings', { tripId: trip.id, seatIds: [seatId], pickupStopId: pickup, dropoffStopId: dropoff, contactName: 'Khách Thử Mã', contactPhone: '0911000001', contactEmail: 'ma@example.com', couponCode }, token);
}
const newPayment = async (code, token) => (await call('POST', '/payments', { bookingCode: code }, token)).data;
const pay = (p) => call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${p.amount}&result=success`);

// ---- F12: kiểm tra mã ----
const c1 = await call('POST', '/coupons/check', { code: 'giam10', amount: 900000 });
check('F12 GIAM10 gõ chữ thường, giảm tối đa 50.000đ', [c1.data?.discount, c1.data?.total, c1.data?.rule], [50000, 850000, 'Giảm 10%, tối đa 50.000đ']);
check('F12 mã hết hạn', (await call('POST', '/coupons/check', { code: 'HETHAN', amount: 300000 })).code, 'COUPON_INVALID');
check('F12 mã không tồn tại', (await call('POST', '/coupons/check', { code: 'KHONGCO', amount: 300000 })).code, 'COUPON_INVALID');
check('F12 chưa đủ đơn tối thiểu', (await call('POST', '/coupons/check', { code: 'CHAOBAN', amount: 100000 })).code, 'COUPON_INVALID');
check('F12 số tiền âm bị từ chối', (await call('POST', '/coupons/check', { code: 'GIAM10', amount: -1 })).status, 400);

// ---- F31: quản lý mã ----
const user = await newUser();
check('F31 khách không xem được danh sách mã', (await call('GET', '/admin/coupons', undefined, user)).status, 403);
check('F31 chưa đăng nhập', (await call('GET', '/admin/coupons')).status, 401);
check('F31 admin xem danh sách, có mô tả điều kiện', (await call('GET', '/admin/coupons', undefined, admin)).data.some((c) => c.code === 'GIAM10' && c.rule.includes('tối đa 50.000đ')), true);
check('F31 thiếu % và số tiền', (await newCoupon({ amount: undefined })).status, 400);
check('F31 điền cả % và số tiền', (await newCoupon({ percent: 10 })).status, 400);
check('F31 ngày hết hạn trước ngày bắt đầu', (await newCoupon({ validTo: new Date(Date.now() - 2 * day).toISOString() })).status, 400);
check('F31 ngày không có thật', (await newCoupon({ validTo: '2027-02-30' })).status, 400);
check('F31 trùng mã', (await newCoupon({ code: 'GIAM10' })).status, 409);
const off = await newCoupon();
check('F31 gửi null cho trường bắt buộc', (await call('PATCH', `/admin/coupons/${off.id}`, { minOrder: null }, admin)).status, 400);
check('F31 đổi từ số tiền sang %', (await call('PATCH', `/admin/coupons/${off.id}`, { amount: null, percent: 20 }, admin)).data?.percent, 20);
await call('PATCH', `/admin/coupons/${off.id}`, { isActive: false }, admin);
check('F31 mã tạm ngừng không dùng được', (await call('POST', '/coupons/check', { code: off.code, amount: 300000 })).code, 'COUPON_INVALID');
check('F31 sửa mã không tồn tại', (await call('PATCH', '/admin/coupons/999999', { isActive: false }, admin)).status, 404);

// ---- F12: áp mã vào đơn ----
const a = await newCoupon();
const b1 = (await book(user, a.code)).data;
check('F12 đơn được trừ tiền', [b1.subtotal, b1.discountAmount, b1.totalAmount, b1.couponCode], [300000, 10000, 290000, a.code]);
check('F12 giữ lượt ngay khi tạo đơn', await used(a.id), 1);
check('F12 hết lượt thì không đặt thêm được', (await book(user, a.code)).code, 'COUPON_INVALID');
const p1 = await newPayment(b1.code, user);
check('F12 số tiền thanh toán đã trừ giảm giá', p1.amount, 290000);
check('F12 thanh toán xong vẫn chỉ tính 1 lượt', [(await pay(p1)).data?.bookingStatus, await used(a.id)], ['PAID', 1]);
const cancel = await call('POST', `/bookings/${b1.code}/cancel`, {}, user);
check('F12 hủy vé: hoàn theo số đã trả, trả lại lượt', [cancel.data?.refundAmount, await used(a.id)], [261000, 0]);

const b2 = (await book(user, a.code)).data;
await Promise.all([1, 2, 3].map(() => call('POST', `/bookings/${b2.code}/cancel`, {}, user)));
check('F12 bấm hủy 3 lần cùng lúc chỉ trả 1 lượt', await used(a.id), 0);

const race = await newCoupon();
const users = await Promise.all([1, 2, 3, 4, 5].map(newUser));
const rs = await Promise.all(users.map((t) => book(t, race.code)));
check('F12 5 khách đặt cùng lúc, mã 1 lượt: 1 đơn được, 4 đơn báo hết lượt', [rs.filter((r) => r.data).length, rs.filter((r) => r.code === 'COUPON_INVALID').length, await used(race.id)], [1, 4, 1]);

// ---- Đơn hết hạn ----
const ex = await newCoupon();
const b3 = (await book(user, ex.code)).data;
const p3 = await newPayment(b3.code, user);
await db.booking.update({ where: { code: b3.code }, data: { expiresAt: new Date(Date.now() - 1000) } });
const b4 = await book(users[0], ex.code);
check('F12 đơn hết hạn trả lượt cho khách khác', [b4.data?.discountAmount, await used(ex.id)], [10000, 1]);
check('F12 tiền về muộn khi mã hết lượt: chờ hoàn tiền, không vượt lượt', [(await pay(p3)).data?.bookingStatus, await used(ex.id)], ['NEEDS_REFUND', 1]);

const late = await newCoupon();
const b5 = (await book(user, late.code)).data;
const p5 = await newPayment(b5.code, user);
await db.booking.update({ where: { code: b5.code }, data: { expiresAt: new Date(Date.now() - 1000) } });
await call('POST', '/coupons/check', { code: late.code, amount: 300000 });
check('F12 kiểm tra mã cũng thu hồi lượt của đơn hết hạn', await used(late.id), 0);
check('F12 tiền về muộn khi còn lượt: vẫn giao vé', [(await pay(p5)).data?.bookingStatus, await used(late.id)], ['PAID', 1]);

// ---- Không dùng mã: luồng cũ giữ nguyên ----
const b6 = (await book(user)).data;
check('Đặt vé không dùng mã vẫn như cũ', [b6.totalAmount, b6.discountAmount, b6.couponCode], [300000, 0, null]);
const [p6a, p6b] = [await newPayment(b6.code, user), await newPayment(b6.code, user)];
const both = await Promise.all([pay(p6a), pay(p6b)]);
check('Hai thông báo thanh toán cùng lúc: đơn vẫn PAID', [both.map((r) => r.data?.bookingStatus), (await db.booking.findUnique({ where: { code: b6.code } })).status], [['PAID', 'PAID'], 'PAID']);

console.log(`Kết quả: ${pass} đạt, ${fail} sai`);
await db.$disconnect();
process.exit(fail ? 1 : 0);
