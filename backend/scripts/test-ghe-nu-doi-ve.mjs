// Kiểm thử API: F10 ghế dành cho nữ, F19 đổi vé.
// Chạy server trước (nên đặt DISABLE_THROTTLE=true), rồi trong thư mục backend:
//   node scripts/test-ghe-nu-doi-ve.mjs
// CHỈ dùng database trên máy dev, VỪA chạy seed (mỗi xe chỉ có 3 ghế nữ, chạy lần 2 phải seed lại): script tạo đơn thử và tạm đổi giá / giờ của vài chuyến rồi trả lại.
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:3000/api';
const db = new PrismaClient();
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
const stamp = Date.now();
const register = async (n) =>
  (await call('POST', '/auth/register', { fullName: `Khách Thử ${n}`, email: `dv${n}-${stamp}@example.com`, phone: '0911000019', password: 'Matkhau@123' })).data.accessToken;
const token = await register(1);
const other = await register(2);

const farTrips = await db.trip.findMany({
  where: { status: 'SCHEDULED', departAt: { gt: new Date(Date.now() + 30 * 3_600_000) }, bus: { layout: { seats: { some: { femaleOnly: true } } } } },
  orderBy: { departAt: 'asc' },
  include: { route: { include: { stops: { orderBy: { orderNo: 'asc' } } } }, bus: { include: { layout: { include: { seats: { where: { femaleOnly: true } } } } } } },
});
// Cần xe có ít nhất 2 ghế nữ (giường nằm) và 3 chuyến cùng tuyến
const base = farTrips.find((t) => t.bus.layout.seats.length >= 2);
const [A, B, C] = farTrips.filter((t) => t.routeId === base.routeId);
const D = farTrips.find((t) => t.routeId !== A.routeId);
const stops = { pickupStopId: A.route.stops[0].id, dropoffStopId: A.route.stops.at(-1).id };

const free = async (trip, female, n = 1) =>
  (await call('GET', `/trips/${trip.id}/seats`)).data.seats.filter((s) => s.status === 'AVAILABLE' && s.femaleOnly === female).slice(0, n).map((s) => s.seatId);
const hold = (trip, seatIds, t = token) => call('POST', `/trips/${trip.id}/holds`, { seatIds }, t);
const order = (trip, seatIds, extra = {}, t = token) =>
  call('POST', '/bookings', { tripId: trip.id, seatIds, ...stops, contactName: 'Khách Đổi Vé', contactPhone: '0911000019', contactEmail: `dv1-${stamp}@example.com`, ...extra }, t);
async function pay(code, t = token) {
  const p = (await call('POST', '/payments', { bookingCode: code }, t)).data;
  return (await call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${p.amount}&result=success`)).data;
}
async function buy(trip, seatIds, extra) {
  await hold(trip, seatIds);
  const b = (await order(trip, seatIds, extra)).data;
  await pay(b.code);
  return b.code;
}
const get = async (code) => (await call('GET', `/bookings/${code}`, undefined, token)).data;
const change = (code, trip, seatIds, t = token) => call('POST', `/bookings/${code}/change`, { tripId: trip.id, seatIds }, t);
const seatStatus = async (trip, id) => (await db.tripSeat.findUnique({ where: { tripId_seatId: { tripId: trip.id, seatId: id } } })).status;
const restore = [];
const patchTrip = async (trip, data) => {
  restore.push([trip.id, Object.fromEntries(Object.keys(data).map((k) => [k, trip[k]]))]);
  await db.trip.update({ where: { id: trip.id }, data });
};

try {
  // ---------- F10 ----------
  const [nu] = await free(A, true);
  const [thuong] = await free(A, false);
  check('sơ đồ ghế có ghế dành cho nữ', !!nu, true);
  await hold(A, [nu, thuong]);
  for (const [g, name] of [[undefined, 'không khai giới tính'], [[null, 'FEMALE'], 'khai nữ nhầm ghế'], [['MALE', null], 'khai nam'], [['OTHER', null], 'khai khác']]) {
    const r = await order(A, [nu, thuong], { passengerGenders: g });
    check(`ghế nữ, ${name} → 400 FEMALE_ONLY_SEAT`, [r.status, r.code], [400, 'FEMALE_ONLY_SEAT']);
  }
  check('giới tính sai giá trị → 400', (await order(A, [nu, thuong], { passengerGenders: ['NU', null] })).code, 'VALIDATION_FAILED');
  const okNu = await order(A, [nu, thuong], { passengerGenders: ['FEMALE', null] });
  check('ghế nữ khai Nữ, ghế thường không khai → đặt được', okNu.status, 201);
  await pay(okNu.data.code);
  const v = await get(okNu.data.code);
  check('vé lưu đúng giới tính từng ghế', Object.fromEntries(v.seats.map((s) => [s.seatId, s.gender])), { [nu]: 'FEMALE', [thuong]: null });
  const look = (await call('POST', '/bookings/lookup', { code: v.code, phone: '0911000019' })).data;
  check('tra cứu công khai không lộ giới tính, không cho đổi vé', [look.seats.some((s) => 'gender' in s), look.canChange], [false, false]);

  // ---------- F19: các trường hợp bị từ chối ----------
  check('vé đã thanh toán, còn hơn 12 giờ: canChange = true', v.canChange, true);
  const NC = 'BOOKING_NOT_CHANGEABLE';
  const twoB = await free(B, false, 2);
  await hold(B, twoB);
  check('chưa đăng nhập → 401', (await call('POST', `/bookings/${v.code}/change`, { tripId: B.id, seatIds: twoB })).status, 401);
  check('vé người khác → 404', (await change(v.code, B, twoB, other)).status, 404);
  check('đổi sang chính chuyến cũ → 409', (await change(v.code, A, twoB)).code, NC);
  check('thiếu ghế → 409', (await change(v.code, B, [twoB[0]])).code, NC);
  if (D) check('khác tuyến → 409', (await change(v.code, D, await free(D, false, 2))).code, NC);
  check('ghế chưa giữ → SEAT_NOT_HELD', (await change(v.code, C, await free(C, false, 2))).code, 'SEAT_NOT_HELD');
  const unpaidSeat = await free(A, false);
  await hold(A, unpaidSeat);
  const unpaid = (await order(A, unpaidSeat)).data;
  check('đơn chưa thanh toán → 409', (await change(unpaid.code, B, [twoB[0]])).code, NC);
  const [nuB, nuB2] = await free(B, true, 2);
  await hold(B, [nuB, nuB2]);
  check('1 hành khách nữ mà chọn 2 ghế nữ → FEMALE_ONLY_SEAT', (await change(v.code, B, [nuB2, nuB])).code, 'FEMALE_ONLY_SEAT');
  await patchTrip(B, { basePrice: B.basePrice + 10_000 });
  check('chuyến mới đắt hơn → 409', (await change(v.code, B, twoB)).code, NC);
  await db.trip.update({ where: { id: B.id }, data: { basePrice: B.basePrice } });
  check('bị từ chối thì vé cũ giữ nguyên', [(await get(v.code)).trip.id, await seatStatus(A, nu), await seatStatus(B, twoB[0])], [A.id, 'SOLD', 'AVAILABLE']);

  // ---------- F19: đổi thành công ----------
  await db.booking.update({ where: { code: v.code }, data: { reminderSentAt: new Date() } });
  const ok = await change(v.code, B, [nuB, twoB[0]]); // thứ tự ghế không cần trùng thứ tự hành khách
  check('đổi vé hợp lệ → 200', ok.status, 200);
  const items = Object.fromEntries((ok.data?.seats ?? []).map((s) => [s.seatId, s.gender]));
  check('hành khách nữ sang ghế nữ, mã vé giữ nguyên', [ok.data?.code, items], [v.code, { [nuB]: 'FEMALE', [twoB[0]]: null }]);
  check('ghế cũ trống lại, ghế mới đã bán', [await seatStatus(A, nu), await seatStatus(A, thuong), await seatStatus(B, nuB), await seatStatus(B, twoB[0])], ['AVAILABLE', 'AVAILABLE', 'SOLD', 'SOLD']);
  const row = await db.booking.findUnique({ where: { code: v.code } });
  check('lưu chuyến cũ, cho nhắc lịch lại, cùng giá thì không hoàn tiền', [row.changedFromTripId, row.reminderSentAt, row.refundAmount, row.totalAmount], [A.id, null, null, A.basePrice * 2]);
  await new Promise((r) => setTimeout(r, 1500));
  const mail = await db.mailLog.findFirst({ where: { to: `dv1-${stamp}@example.com`, subject: { startsWith: `Đã đổi vé ${v.code}` } } });
  check('có email đổi vé, ghi ghế mới', mail?.html.includes('Ghế mới'), true);

  // Rẻ hơn + có mã giảm giá: hoàn đúng phần chênh lệch
  const [s1] = await free(A, false);
  const code2 = await buy(A, [s1], { couponCode: 'GIAM10' });
  const before = await get(code2);
  await patchTrip(C, { basePrice: C.basePrice - 50_000 });
  const [c1] = await free(C, false);
  await hold(C, [c1]);
  const r2 = (await change(code2, C, [c1])).data;
  check('chuyến rẻ hơn 50.000đ: hoàn 50.000đ, giữ mức giảm giá', [r2.refundAmount, r2.totalAmount, r2.discountAmount], [50_000, before.totalAmount - 50_000, before.discountAmount]);
  const fee = Math.round(r2.totalAmount * 0.1);
  const cc = (await call('POST', `/bookings/${code2}/cancel`, {}, token)).data;
  check('hủy sau khi đổi: tổng hoàn = chênh lệch + tiền hủy', [cc.status, cc.refundAmount], ['CANCELLED', 50_000 + r2.totalAmount - fee]);

  // Đổi 2 lần cùng lúc sang 2 chuyến khác nhau
  const [s3] = await free(A, false);
  const code3 = await buy(A, [s3]);
  const [b3] = (await free(B, false)).filter((x) => !twoB.includes(x)).concat(await free(B, false, 5)).filter((x) => !twoB.includes(x));
  const [c3] = await free(C, false);
  await hold(B, [b3]);
  await hold(C, [c3]);
  const race = await Promise.all([change(code3, B, [b3]), change(code3, C, [c3])]);
  check('đổi 2 lần cùng lúc: 1 được, 1 bị từ chối', race.map((x) => x.status).sort(), [200, 409]);
  const sold = await db.tripSeat.count({ where: { booking: { code: code3 } } });
  const item3 = await db.bookingItem.findMany({ where: { booking: { code: code3 } }, include: { tripSeat: true, booking: true } });
  check('vé chỉ chiếm 1 ghế, đúng chuyến của vé', [sold, item3.length, item3[0].tripSeat.tripId === item3[0].booking.tripId], [1, 1, true]);

  // Còn dưới 12 giờ
  const [s4] = await free(A, false);
  const code4 = await buy(A, [s4]);
  await patchTrip(A, { departAt: new Date(Date.now() + 11 * 3_600_000) });
  await hold(B, twoB.slice(1));
  check('còn dưới 12 giờ: canChange = false', (await get(code4)).canChange, false);
  check('còn dưới 12 giờ → 409', (await change(code4, B, twoB.slice(1))).code, NC);
} finally {
  for (const [id, data] of restore.reverse()) await db.trip.update({ where: { id }, data });
}
await db.$disconnect();
console.log(`\nKết quả: ${pass}/${pass + fail} đạt`);
process.exit(fail ? 1 : 0);
