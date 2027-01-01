// Kiểm thử trang quản trị tuyến, xe, chuyến, đơn vé (F25, F26, F27, F28).
// Chạy server trước với DISABLE_THROTTLE=true, PAYMENT_PROVIDER=mock, để trống SMTP_HOST, rồi trong thư mục backend:
//   node scripts/test-quan-tri-chuyen.mjs
// CHỈ dùng database trên máy dev, vừa chạy seed: script thêm tuyến, xe, chuyến, đơn thử và hủy chuyến do chính nó tạo.
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:3000/api';
const PASSWORD = 'Matkhau@123';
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
  return { status: r.status, data: j?.data, code: j?.error?.code, msg: j?.error?.message };
}
const stamp = Date.now();
const ad = (await call('POST', '/auth/login', { email: 'admin@example.com', password: PASSWORD })).data.accessToken;
let n = 0;
async function guest() {
  const email = `qt${++n}-${stamp}@example.com`;
  const r = await call('POST', '/auth/register', { fullName: 'Khách Thử', email, phone: '0911000027', password: PASSWORD });
  return { token: r.data.accessToken, email };
}
const vnDay = (add) => new Date(Date.now() + 7 * 3_600_000 + add * 86_400_000).toISOString().slice(0, 10);
const at = (day, time) => new Date(`${vnDay(day)}T${time}:00+07:00`).toISOString();

try {
  // ---------- F25: tuyến ----------
  const stop = (type, orderNo, offsetMinutes, name = `Điểm ${orderNo}`) => ({ type, orderNo, offsetMinutes, name, address: `Địa chỉ ${orderNo}` });
  const base = { originCity: `Đi ${stamp}`, destinationCity: `Đến ${stamp}`, durationMinutes: 300 };
  const made = await call('POST', '/routes', { ...base, stops: [stop('PICKUP', 1, 0), stop('PICKUP', 2, 30), stop('DROPOFF', 3, 300)] }, ad);
  check('thêm tuyến có 3 điểm', [made.status, made.data?.stops.length], [201, 3]);
  let route = made.data;
  const bad = async (stops, extra = {}) => (await call('POST', '/routes', { ...base, stops, ...extra }, ad)).status;
  check('tuyến sai bị từ chối: trả trước đón, phút lùi, trùng thứ tự, đi trùng đến', [
    await bad([stop('DROPOFF', 1, 0), stop('PICKUP', 2, 30)]),
    await bad([stop('PICKUP', 1, 40), stop('DROPOFF', 2, 30)]),
    await bad([stop('PICKUP', 1, 0), stop('DROPOFF', 1, 30)]),
    await bad([stop('PICKUP', 1, 0), stop('DROPOFF', 2, 30)], { destinationCity: base.originCity }),
  ], [400, 400, 400, 400]);
  const keep = (s) => ({ id: s.id, name: s.name, address: s.address, type: s.type, orderNo: s.orderNo, offsetMinutes: s.offsetMinutes });
  const [s1, s2, s3] = route.stops.map(keep);
  const edit = await call('PATCH', `/routes/${route.id}`, { stops: [s1, { ...s2, orderNo: 3, name: 'Điểm hai mới' }, stop('PICKUP', 2, 10, 'Điểm chèn'), { ...s3, orderNo: 4 }] }, ad);
  check('chèn điểm ở giữa: điểm cũ giữ id, đúng thứ tự', edit.data?.stops.map((s) => [s.id === s1.id || s.id === s2.id || s.id === s3.id, s.name]), [[true, 'Điểm 1'], [false, 'Điểm chèn'], [true, 'Điểm hai mới'], [true, 'Điểm 3']]);
  route = edit.data;
  await call('PATCH', `/routes/${route.id}`, { isActive: false }, ad);
  const seen = async (path, t) => (await call('GET', path, undefined, t)).data.some((r) => r.id === route.id);
  check('tuyến ngừng bán: khách không thấy (kể cả ?all=1), quản trị thấy', [await seen('/routes'), await seen('/routes?all=1'), await seen('/routes?all=1', ad)], [false, false, true]);
  await call('PATCH', `/routes/${route.id}`, { isActive: true }, ad);

  // ---------- F26: xe, sơ đồ ghế ----------
  const layout = (await call('POST', '/seat-layouts', { name: `Sơ đồ ${stamp}`, floors: 1, rows: 4, cols: 3 }, ad)).data;
  const plate = `99X-${String(stamp).slice(-5)}`;
  const bus = (await call('POST', '/buses', { plateNumber: plate, busType: 'Xe thử', seatLayoutId: layout.id }, ad)).data;
  check('thêm sơ đồ 12 ghế và xe', [layout.seats.length, bus.plateNumber], [12, plate]);
  check('trùng biển số dù viết khác kiểu → 409; sơ đồ không có → 404', [
    (await call('POST', '/buses', { plateNumber: plate.toLowerCase().replace('-', ' '), busType: 'Xe thử', seatLayoutId: layout.id }, ad)).status,
    (await call('POST', '/buses', { plateNumber: '99Y-00000', busType: 'Xe thử', seatLayoutId: 999999 }, ad)).status,
  ], [409, 404]);
  check('sửa loại xe, gửi lại đúng biển số cũ', (await call('PATCH', `/buses/${bus.id}`, { busType: 'Xe thử 12 chỗ', plateNumber: plate }, ad)).data?.busType, 'Xe thử 12 chỗ');

  // ---------- F27: chuyến, lịch chạy ----------
  const newTrip = (day, from, to, busId = bus.id) => call('POST', '/trips', { routeId: route.id, busId, departAt: at(day, from), arriveAt: at(day, to), basePrice: 200000 }, ad);
  const t1 = (await newTrip(3, '08:00', '13:00')).data;
  check('thêm chuyến tạo đủ ghế', await db.tripSeat.count({ where: { tripId: t1.id } }), 12);
  check('cùng xe chồng giờ → 409, chạy nối tiếp được, giờ đã qua → 400', [(await newTrip(3, '12:00', '15:00')).status, (await newTrip(3, '13:00', '18:00')).status, (await newTrip(-1, '08:00', '13:00')).status], [409, 201, 400]);
  check('4 yêu cầu tạo cùng lúc cho một xe chỉ được 1 chuyến', (await Promise.all([1, 2, 3, 4].map(() => newTrip(4, '08:00', '13:00')))).map((r) => r.status).sort(), [201, 409, 409, 409]);
  check('xe còn chuyến chưa chạy: không đổi sơ đồ ghế', (await call('PATCH', `/buses/${bus.id}`, { seatLayoutId: (await db.seatLayout.findFirst({ where: { id: { not: layout.id } } })).id }, ad)).status, 409);

  const sch = await call('POST', '/schedules', { routeId: route.id, busId: bus.id, departTime: '08:00', durationMinutes: 300, basePrice: 200000 }, ad);
  check('thêm lịch; lịch chồng giờ của cùng xe → 409', [sch.status, (await call('POST', '/schedules', { routeId: route.id, busId: bus.id, departTime: '12:00', durationMinutes: 60, basePrice: 200000 }, ad)).status], [201, 409]);
  await db.tripSchedule.updateMany({ where: { id: { not: sch.data.id } }, data: { isActive: false } });
  const future = at(0, '08:00') > new Date().toISOString() ? 7 : 6; // hôm nay chỉ tính nếu chưa qua 8 giờ
  const gen = async () => { const r = (await call('POST', '/schedules/generate', { days: 7 }, ad)).data; return [r.created, r.skipped, r.conflicts]; };
  check('tạo chuyến 7 ngày: hai ngày xe đã có chuyến thì không tạo', await gen(), [future - 2, 0, 2]);
  check('bấm lần nữa không bị trùng', await gen(), [0, future - 2, 2]);
  await call('PATCH', `/schedules/${sch.data.id}`, { isActive: false }, ad);
  check('lịch tắt thì không sinh chuyến', (await call('POST', '/schedules/generate', { days: 30 }, ad)).data.created, 0);

  // ---------- F26: khóa ghế trên chuyến ----------
  const stops = { pickupStopId: route.stops[0].id, dropoffStopId: route.stops.at(-1).id };
  const seats = (await call('GET', `/trips/${t1.id}/seats`)).data.seats.map((s) => s.seatId);
  const hold = (trip, ids, t) => call('POST', `/trips/${trip}/holds`, { seatIds: ids }, t);
  async function order(trip, ids, u, extra = {}) {
    await hold(trip, ids, u.token);
    return (await call('POST', '/bookings', { tripId: trip, seatIds: ids, ...stops, contactName: 'Khách Thử', contactPhone: '0911000027', contactEmail: u.email, ...extra }, u.token)).data;
  }
  const link = async (b, u) => (await call('POST', '/payments', { bookingCode: b.code }, u.token)).data;
  const pay = (l) => call('GET', `/payments/mock/pay?txnRef=${l.txnRef}&amount=${l.amount}&result=success`);
  const block = async (seatId, blocked = true, trip = t1.id) => (await call('POST', `/trips/${trip}/seats/${seatId}/block`, { blocked }, ad)).status;
  const u = await guest();
  check('khóa ghế trống được, khách không giữ được ghế đó', [await block(seats[0]), (await hold(t1.id, [seats[0]], u.token)).status], [200, 409]);
  check('mở lại thì giữ được; ghế khách đang giữ không khóa được', [await block(seats[0], false), (await hold(t1.id, [seats[0]], u.token)).status, await block(seats[0])], [200, 201, 409]);
  const p1 = await order(t1.id, [seats[1]], u);
  await call('DELETE', `/trips/${t1.id}/holds`, { seatIds: [seats[1]] }, u.token);
  check('ghế trong đơn chờ thanh toán không khóa được', await block(seats[1]), 409);
  const paid = await order(t1.id, [seats[2], seats[3]], u, { couponCode: 'GIAM10' });
  await pay(await link(paid, u));
  check('ghế đã bán không khóa, cũng không mở được', [await block(seats[2]), await block(seats[2], false)], [409, 409]);
  await block(seats[5]);
  const row = (await call('GET', `/staff/trips?date=${vnDay(3)}`, undefined, ad)).data.find((t) => t.id === t1.id);
  check('danh sách chuyến: 2 ghế bán, 1 ghế khóa', [row.soldSeats, row.blockedSeats], [2, 1]);

  // ---------- F25: điểm đã có vé ----------
  const now = (await call('GET', `/routes/${route.id}`)).data.stops.map(keep);
  const patch = async (list) => (await call('PATCH', `/routes/${route.id}`, { stops: list }, ad)).status;
  check('điểm đã có vé: không xóa được; xóa điểm chưa có vé thì được', [await patch(now.slice(1)), await patch(now.filter((s) => s.name !== 'Điểm chèn'))], [409, 200]);

  // ---------- F28: đơn ----------
  const list = async (q) => (await call('GET', `/bookings?${new URLSearchParams(q)}`, undefined, ad)).data.map((b) => b.code);
  check('tìm theo mã viết thường, theo trạng thái và chuyến', [await list({ q: paid.code.toLowerCase() }), await list({ tripId: t1.id, status: 'PENDING_PAYMENT' })], [[paid.code], [p1.code]]);
  check('lọc theo ngày đặt và kênh', [(await list({ q: paid.code, from: vnDay(0), to: vnDay(0) })).length, (await list({ q: paid.code, to: vnDay(-1) })).length, (await list({ q: paid.code, channel: 'COUNTER' })).length], [1, 0, 0]);
  const exp = await order(t1.id, [seats[6]], u);
  await db.booking.update({ where: { code: exp.code }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const sum = Object.fromEntries((await call('GET', `/bookings/summary?tripId=${t1.id}`, undefined, ad)).data.filter((x) => x.count).map((x) => [x.status, [x.count, x.amount]]));
  check('tổng theo trạng thái, đơn quá hạn tính riêng', sum, { PENDING_PAYMENT: [1, 200000], PAID: [1, paid.totalAmount], EXPIRED: [1, 200000] });

  // ---------- F27: hủy chuyến ----------
  const coupon = async () => (await db.coupon.findUnique({ where: { code: 'GIAM10' } })).usedCount;
  const used = await coupon();
  const l1 = await link(p1, u);
  const c = await call('PATCH', `/trips/${t1.id}/cancel`, { reason: 'Xe hỏng <b>máy</b>' }, ad);
  check('hủy chuyến: 1 đơn hoàn đủ tiền, 1 đơn chưa trả', [c.status, c.data?.refundedBookings, c.data?.refundAmount, c.data?.unpaidBookings, c.data?.emails], [200, 1, paid.totalAmount, 1, 2]);
  const after = await db.booking.findMany({ where: { tripId: t1.id }, orderBy: { id: 'asc' }, select: { status: true, refundAmount: true } });
  check('mọi đơn đã hủy, chỉ đơn đã trả tiền có số tiền hoàn', after, [{ status: 'CANCELLED', refundAmount: null }, { status: 'CANCELLED', refundAmount: paid.totalAmount }, { status: 'CANCELLED', refundAmount: null }]);
  check('không còn ghế bán, trả lại lượt mã giảm giá', [await db.tripSeat.count({ where: { tripId: t1.id, status: 'SOLD' } }), used - (await coupon())], [0, 1]);
  let mails = [];
  for (let i = 0; i < 40 && mails.length < 2; i++) {
    await new Promise((r) => setTimeout(r, 100));
    mails = await db.mailLog.findMany({ where: { to: u.email, subject: { contains: 'hủy chuyến' } } });
  }
  check('2 email báo hủy, có lý do và không chèn được HTML', [mails.length, mails.every((m) => m.html.includes('Xe hỏng &lt;b&gt;'))], [2, true]);
  check('hủy lần hai → 409; đặt vé chuyến đã hủy → 409', [(await call('PATCH', `/trips/${t1.id}/cancel`, {}, ad)).status, (await hold(t1.id, [seats[8]], u.token)).status], [409, 409]);
  await pay(l1);
  const st = async (code) => (await db.booking.findUnique({ where: { code } })).status;
  check('tiền về sau khi chuyến bị hủy → chờ hoàn tiền', await st(p1.code), 'NEEDS_REFUND');
  const rf = await call('POST', `/bookings/${p1.code}/refunded`, {}, ad);
  check('ghi nhận đã hoàn: đơn đóng lại, giao dịch thành đã hoàn', [rf.data?.status, rf.data?.refundAmount, (await db.payment.findUnique({ where: { txnRef: l1.txnRef } })).status], ['CANCELLED', 200000, 'REFUNDED']);
  check('ghi nhận hoàn lần hai → 409', (await call('POST', `/bookings/${p1.code}/refunded`, {}, ad)).status, 409);

  // Hủy chuyến đúng lúc khách đang trả tiền, đang đặt và đang đổi vé
  const wrong = [];
  const u2 = await guest();
  const other = (await newTrip(5, '20:00', '23:30')).data; // chuyến giữ vé sẽ đổi sang chuyến bị hủy
  for (let i = 0; i < 6; i++) {
    const t = (await newTrip(8 + i, '20:00', '23:30')).data;
    const a = await order(t.id, [seats[0]], u2);
    const la = await link(a, u2);
    const m = await order(other.id, [seats[i]], u2);
    await pay(await link(m, u2));
    await hold(t.id, [seats[1], seats[2]], u2.token);
    await Promise.all([
      call('PATCH', `/trips/${t.id}/cancel`, {}, ad),
      pay(la),
      call('POST', '/bookings', { tripId: t.id, seatIds: [seats[1]], ...stops, contactName: 'Khách Thử', contactPhone: '0911000027', contactEmail: u2.email }, u2.token),
      call('POST', `/bookings/${m.code}/change`, { tripId: t.id, seatIds: [seats[2]] }, u2.token),
    ]);
    const left = await db.booking.findMany({ where: { tripId: t.id, status: { in: ['PAID', 'PENDING_PAYMENT'] } }, select: { status: true } });
    const sold = await db.tripSeat.count({ where: { tripId: t.id, status: 'SOLD' } });
    const x = await db.booking.findUnique({ where: { code: a.code }, include: { payments: true } });
    const money = !x.payments.some((p) => p.status === 'SUCCESS') || x.status === 'NEEDS_REFUND' || x.refundAmount === x.totalAmount;
    if (left.length || sold || !money) wrong.push([left.map((b) => b.status), sold, x.status, x.refundAmount]);
  }
  check('hủy chuyến đúng lúc khách trả tiền, đặt vé, đổi vé: không sót đơn, không mất tiền (6 lượt)', wrong, []);
} finally {
  await db.$disconnect();
}
console.log(`\nKết quả: ${pass} đạt, ${fail} sai`);
process.exit(fail ? 1 : 0);
