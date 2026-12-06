// Kiểm thử API ngày 15: F33 email dùng chung lưu vào mail_logs, email hủy vé, nhắc lịch trước giờ chạy 3 tiếng.
// Chạy server với SMTP_HOST để trống (email chỉ lưu vào mail_logs), rồi trong thư mục backend:
//   node scripts/test-email-nhac-lich.mjs
// CHỈ dùng database trên máy dev: script tạo đơn thử và dời giờ chạy của 2 chuyến. Mất khoảng 2–3 phút vì chờ tác vụ chạy mỗi phút.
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
  return { status: r.status, data: j?.data };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now();
const token = (await call('POST', '/auth/register', { fullName: 'Khách Thử Nhắc Lịch', email: `nhac-${stamp}@example.com`, phone: '0911000015', password: 'Matkhau@123' })).data.accessToken;
const admin = (await call('POST', '/auth/login', { email: 'admin@example.com', password: 'Matkhau@123' })).data.accessToken;
const mails = (to) => db.mailLog.findMany({ where: { to }, orderBy: { id: 'asc' } });

// 3 chuyến khác nhau còn chỗ, khởi hành sau ít nhất 1 ngày
const trips = await db.trip.findMany({
  where: { status: 'SCHEDULED', departAt: { gt: new Date(Date.now() + 86_400_000) } },
  orderBy: { departAt: 'asc' },
  take: 3,
  include: { route: { include: { stops: { orderBy: { orderNo: 'asc' } } } } },
});
async function book(trip, email, pay = true) {
  const seatId = (await call('GET', `/trips/${trip.id}/seats`)).data.seats.find((s) => s.status === 'AVAILABLE').seatId;
  await call('POST', `/trips/${trip.id}/holds`, { seatIds: [seatId] }, token);
  const b = (await call('POST', '/bookings', { tripId: trip.id, seatIds: [seatId], pickupStopId: trip.route.stops[0].id, dropoffStopId: trip.route.stops.at(-1).id, contactName: 'Khách <b>Thử</b>', contactPhone: '0911000015', contactEmail: email }, token)).data;
  if (pay) {
    const p = (await call('POST', '/payments', { bookingCode: b.code }, token)).data;
    await call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${p.amount}&result=success`);
  }
  return b;
}
const moveTrip = (trip, ms) => db.trip.update({ where: { id: trip.id }, data: { departAt: new Date(Date.now() + ms), arriveAt: new Date(Date.now() + ms + 6 * 3_600_000) } });

// 1. Email vé được lưu vào mail_logs (chưa cấu hình SMTP → OUTBOX), ảnh QR đổi thành base64
const e1 = `ve-${stamp}@example.com`;
const b1 = await book(trips[0], e1);
await sleep(1500);
const m1 = await mails(e1);
check('email vé điện tử được lưu vào mail_logs', m1.map((m) => m.via), ['OUTBOX']);
check('ảnh QR trong bản lưu là ảnh base64, không còn cid', [m1[0]?.html.includes('data:image/png;base64,'), m1[0]?.html.includes('cid:qr')], [true, false]);

// 2. Khách hủy vé đã thanh toán → email xác nhận hủy, ghi số tiền hoàn
const c = await call('POST', `/bookings/${b1.code}/cancel`, {}, token);
await sleep(1500);
const m2 = (await mails(e1)).filter((m) => m.subject.startsWith('Đã hủy vé'));
check('hủy vé đã thanh toán → có 1 email xác nhận hủy', m2.length, 1);
check('email hủy ghi đúng số tiền hoàn', m2[0]?.html.includes(`${c.data.refundAmount.toLocaleString('vi-VN')}đ`), true);
check('tên khách trong email được chống chèn HTML', m2[0]?.html.includes('Khách &lt;b&gt;Thử&lt;/b&gt;'), true);
const e2 = `cho-${stamp}@example.com`;
const b2 = await book(trips[1], e2, false);
await call('POST', `/bookings/${b2.code}/cancel`, {}, token);
await sleep(1000);
check('hủy đơn chưa thanh toán → không gửi email hủy', (await mails(e2)).length, 0);

// 3. Nhắc lịch: chuyến còn 2 giờ thì nhắc, chuyến còn 5 giờ chưa nhắc, đơn chưa thanh toán không nhắc
const eNear = `gan-${stamp}@example.com`;
const eFar = `xa-${stamp}@example.com`;
const eUnpaid = `chua-tra-${stamp}@example.com`;
const bNear = await book(trips[1], eNear);
const bUnpaid = await book(trips[1], eUnpaid, false);
const bFar = await book(trips[2], eFar);
await moveTrip(trips[1], 2 * 3_600_000);
await moveTrip(trips[2], 5 * 3_600_000);
let near = [];
for (let i = 0; i < 80 && !near.length; i++) {
  await sleep(1000);
  near = (await mails(eNear)).filter((m) => m.subject.startsWith('Nhắc lịch'));
}
check('chuyến còn 2 giờ → có email nhắc lịch (chờ tối đa 80 giây)', near.length, 1);
check('email nhắc có điểm đón và mã vé', [near[0]?.html.includes(trips[1].route.stops[0].name), near[0]?.subject.endsWith(bNear.code)], [true, true]);
check('đơn được đánh dấu đã nhắc', !!(await db.booking.findUnique({ where: { code: bNear.code } })).reminderSentAt, true);
console.log('   (chờ thêm 65 giây để chắc tác vụ không gửi lặp)');
await sleep(65_000);
check('chạy lại tác vụ không nhắc lần 2', (await mails(eNear)).filter((m) => m.subject.startsWith('Nhắc lịch')).length, 1);
check('chuyến còn 5 giờ chưa nhắc', (await mails(eFar)).filter((m) => m.subject.startsWith('Nhắc lịch')).length, 0);
check('đơn chưa thanh toán không nhắc', (await mails(eUnpaid)).length, 0);

// 4. Hộp thư thử nghiệm cho quản trị
const list = await call('GET', '/admin/mails', undefined, admin);
check('quản trị xem hộp thư, mới nhất trước', [list.status, list.data.length > 0, list.data[0].id >= (list.data.at(-1)?.id ?? 0)], [200, true, true]);
check('khách không xem được hộp thư', (await call('GET', '/admin/mails', undefined, token)).status, 403);

for (const code of [bNear.code, bUnpaid.code, bFar.code]) await call('POST', `/bookings/${code}/cancel`, {}, token);
await db.$disconnect();
console.log(`\nKết quả: ${pass} đạt, ${fail} sai`);
process.exit(fail ? 1 : 0);
