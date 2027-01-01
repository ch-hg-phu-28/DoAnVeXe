// Kiểm thử bảo mật và phân quyền (WBS 5.3.3).
// Chạy server trước với DISABLE_THROTTLE=true, PAYMENT_PROVIDER=mock, để trống SMTP_HOST, rồi trong thư mục backend:
//   node scripts/test-bao-mat.mjs
// CHỈ dùng database trên máy dev, vừa chạy seed: script tạo tài khoản, đơn thử và khóa vài tài khoản do chính nó tạo.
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
  return { status: r.status, data: j?.data, code: j?.error?.code };
}

const stamp = Date.now();
let n = 0;
/** Tài khoản mới; vai trò đổi thẳng trong database rồi đăng nhập lại */
async function user(role = 'CUSTOMER', fullName = 'Khách Thử') {
  const email = `bm${++n}-${stamp}@example.com`;
  const r = (await call('POST', '/auth/register', { fullName, email, phone: '0911000053', password: PASSWORD })).data;
  if (role !== 'CUSTOMER') await db.user.update({ where: { id: r.user.id }, data: { role } });
  const token = role === 'CUSTOMER' ? r.accessToken : (await login(email)).data.accessToken;
  return { id: r.user.id, email, token };
}
const login = (email, password = PASSWORD) => call('POST', '/auth/login', { email, password });
const me = async (u) => (await call('GET', '/auth/me', undefined, u.token)).status;

const trips = await db.trip.findMany({
  where: { status: 'SCHEDULED', departAt: { gt: new Date(Date.now() + 48 * 3_600_000) } },
  orderBy: { departAt: 'asc' },
  include: { route: { include: { stops: { orderBy: { orderNo: 'asc' } } } } },
  take: 20,
});
const trip = trips[0];
const stops = { pickupStopId: trip.route.stops[0].id, dropoffStopId: trip.route.stops.at(-1).id };
const freeSeats = async (k) =>
  (await call('GET', `/trips/${trip.id}/seats`)).data.seats.filter((s) => s.status === 'AVAILABLE' && !s.femaleOnly).slice(0, k).map((s) => s.seatId);
const hold = (seatIds, t) => call('POST', `/trips/${trip.id}/holds`, { seatIds }, t);
const order = (seatIds, t, extra = {}) =>
  call('POST', '/bookings', { tripId: trip.id, seatIds, ...stops, contactName: 'Khách Thử', contactPhone: '0911000053', contactEmail: `bm-${stamp}@example.com`, ...extra }, t);
const payLink = async (code, t) => (await call('POST', '/payments', { bookingCode: code }, t)).data;
const mockPay = (p, amount = p.amount) => call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${amount}&result=success`);
async function pending(u) {
  const seats = await freeSeats(1);
  await hold(seats, u.token);
  return { ...(await order(seats, u.token)).data, seatIds: seats };
}

try {
  const [khach, khac, nv, qt] = [await user(), await user(), await user('STAFF'), await user('ADMIN')];

  // ---------- 1. Phân quyền: mọi API trong Swagger ----------
  // P: công khai, U: phải đăng nhập, S: nhân viên và quản trị, A: chỉ quản trị, K: khóa công cụ chatbot
  const RULES = {
    'GET /health': 'P', 'POST /auth/register': 'P', 'POST /auth/login': 'P', 'POST /auth/forgot-password': 'P', 'POST /auth/reset-password': 'P',
    'GET /auth/me': 'U', 'PATCH /auth/me': 'U', 'POST /auth/change-password': 'U',
    'GET /auth/me/passengers': 'U', 'POST /auth/me/passengers': 'U', 'PATCH /auth/me/passengers/{id}': 'U', 'DELETE /auth/me/passengers/{id}': 'U',
    'GET /routes': 'P', 'GET /routes/{id}': 'P', 'POST /routes': 'A', 'PATCH /routes/{id}': 'A', 'DELETE /routes/{id}': 'A',
    'GET /seat-layouts': 'S', 'POST /seat-layouts': 'A', 'GET /buses': 'S', 'POST /buses': 'A', 'PATCH /buses/{id}': 'A', 'PATCH /seats/{id}': 'A',
    'GET /schedules': 'A', 'POST /schedules': 'A', 'POST /schedules/generate': 'A', 'PATCH /schedules/{id}': 'A',
    'GET /trips': 'P', 'GET /trips/{id}': 'P', 'GET /trips/{id}/reviews': 'P', 'POST /trips': 'A', 'PATCH /trips/{tripId}/cancel': 'A', 'POST /trips/{tripId}/seats/{seatId}/block': 'A',
    'GET /trips/{tripId}/seats': 'P', 'POST /trips/{tripId}/holds': 'U', 'DELETE /trips/{tripId}/holds': 'U',
    'POST /bookings': 'U', 'GET /bookings/me': 'U', 'POST /bookings/lookup': 'P', 'GET /bookings': 'S', 'GET /bookings/summary': 'S', 'POST /bookings/{code}/refunded': 'A', 'GET /bookings/{code}': 'U', 'GET /bookings/{code}/pdf': 'P',
    'POST /bookings/{code}/cancel': 'U', 'POST /bookings/{code}/change': 'U', 'POST /bookings/{code}/review': 'U',
    'GET /staff/trips': 'S', 'POST /staff/bookings': 'S', 'GET /staff/trips/{tripId}/passengers': 'S', 'POST /staff/checkin': 'S',
    'POST /payments': 'U', 'GET /payments/callback': 'P', 'GET /payments/mock/pay': 'P',
    'POST /coupons/check': 'P', 'GET /admin/coupons': 'A', 'POST /admin/coupons': 'A', 'PATCH /admin/coupons/{id}': 'A',
    'POST /support': 'P', 'GET /support/me': 'U', 'GET /admin/support': 'S', 'GET /admin/support/{id}/chat': 'S', 'POST /admin/support/{id}/reply': 'S',
    'POST /chat': 'P', 'GET /tools/trips': 'K', 'POST /tools/tickets/lookup': 'K', 'GET /tools/policies': 'K',
    'GET /admin/stats': 'A', 'GET /admin/stats/export': 'A', 'GET /admin/mails': 'A', 'GET /admin/users': 'A', 'PATCH /admin/users/{id}': 'A',
    'GET /admin/kb': 'A', 'POST /admin/kb': 'A', 'PATCH /admin/kb/{id}': 'A', 'DELETE /admin/kb/{id}': 'A', 'GET /admin/chats': 'A',
  };
  const doc = await (await fetch(`${API}/docs-json`)).json();
  const routes = Object.entries(doc.paths).flatMap(([p, ms]) => Object.keys(ms).map((m) => `${m.toUpperCase()} ${p.replace(/^\/api/, '')}`));
  check('mọi API trong Swagger đều đã khai quyền trong bài kiểm thử này', routes.filter((r) => !RULES[r]), []);
  check('không có quyền khai thừa cho API không còn tồn tại', Object.keys(RULES).filter((r) => !routes.includes(r)), []);
  const who = { 'chưa đăng nhập': null, khách: khach.token, 'nhân viên': nv.token, 'quản trị': qt.token };
  const allow = { P: [1, 1, 1, 1], U: [0, 1, 1, 1], S: [0, 0, 1, 1], A: [0, 0, 0, 1], K: [0, 0, 0, 0] };
  const wrong = [];
  let calls = 0;
  for (const [route, rule] of Object.entries(RULES)) {
    const [method, path] = route.split(' ');
    for (const [i, [name, token]] of Object.entries(who).entries()) {
      // Mã không tồn tại và dữ liệu rỗng: người có quyền đi qua lớp phân quyền rồi dừng ở 400/404, không đổi dữ liệu
      const r = await call(method, path.replace('{code}', 'KHONGCO1').replace(/\{\w+\}/g, '999999999'), method === 'GET' ? undefined : {}, token);
      calls++;
      const blocked = (r.status === 401 && r.code !== 'INVALID_CREDENTIALS') || r.status === 403;
      const code = rule === 'K' || !token ? 401 : 403;
      if (blocked === !!allow[rule][i] || (blocked && r.status !== code) || r.status >= 500) wrong.push(`${name}: ${route} → ${r.status}`);
    }
  }
  check(`phân quyền đúng ở ${Object.keys(RULES).length} API × 4 loại người dùng (${calls} lượt gọi)`, wrong, []);

  // ---------- 2. Token ----------
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const [h, , sig] = khach.token.split('.');
  const claim = { sub: qt.id, email: qt.email, role: 'ADMIN', exp: Math.floor(Date.now() / 1000) + 3600 };
  check('token sửa nội dung thành quản trị, giữ chữ ký cũ → 401', (await call('GET', '/admin/users', undefined, `${h}.${b64(claim)}.${sig}`)).status, 401);
  check('token alg=none → 401', (await call('GET', '/admin/users', undefined, `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claim)}.`)).status, 401);

  const lk = await user();
  check('quản trị khóa tài khoản', (await call('PATCH', `/admin/users/${lk.id}`, { isLocked: true }, qt.token)).status, 200);
  check('tài khoản bị khóa: token cũ hết dùng được ngay', await me(lk), 401);
  check('tài khoản bị khóa: không đăng nhập được', (await login(lk.email)).code, 'ACCOUNT_LOCKED');
  const cu = await user('ADMIN');
  await call('PATCH', `/admin/users/${cu.id}`, { role: 'CUSTOMER' }, qt.token);
  check('quản trị bị hạ quyền: token cũ không vào được trang quản trị nữa', (await call('GET', '/admin/users', undefined, cu.token)).status, 403);
  const dm = await user();
  const other = (await login(dm.email)).data.accessToken;
  const changed = await call('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Matkhau@456' }, dm.token);
  check('đổi mật khẩu: phiên trên máy khác bị đăng xuất', await me({ token: other }), 401);
  check('đổi mật khẩu: máy đang dùng nhận token mới và dùng tiếp được', await me({ token: changed.data?.accessToken ?? 'khong-co' }), 200);

  // ---------- 3. Dữ liệu của người khác ----------
  const b = await pending(khach);
  check('xem đơn của người khác → 404', (await call('GET', `/bookings/${b.code}`, undefined, khac.token)).status, 404);
  check('hủy đơn của người khác → 404', (await call('POST', `/bookings/${b.code}/cancel`, {}, khac.token)).status, 404);
  check('thanh toán đơn của người khác → 404', (await call('POST', '/payments', { bookingCode: b.code }, khac.token)).status, 404);
  check('tải PDF vé người khác → 404', (await call('GET', `/bookings/${b.code}/pdf`, undefined, khac.token)).status, 404);
  check('tra cứu đúng mã, sai số điện thoại → 404', (await call('POST', '/bookings/lookup', { code: b.code, phone: '0911999999' })).status, 404);
  const look = (await call('POST', '/bookings/lookup', { code: b.code, phone: '0911000053' })).data;
  check('tra cứu công khai: che số điện thoại, không trả email', [look.contactPhone.includes('*'), 'contactEmail' in look], [true, false]);
  const p1 = (await call('POST', '/auth/me/passengers', { fullName: 'Người Nhà' }, khach.token)).data;
  check('sửa, xóa hành khách của người khác → 404', [
    (await call('PATCH', `/auth/me/passengers/${p1.id}`, { fullName: 'Đổi Tên' }, khac.token)).status,
    (await call('DELETE', `/auth/me/passengers/${p1.id}`, undefined, khac.token)).status,
  ], [404, 404]);
  const chat = (await call('POST', '/chat', { message: 'xin chào' }, khach.token)).data;
  check('gửi hỗ trợ kèm cuộc chat của người khác → 404', (await call('POST', '/support', { subject: 'Thử xem chat', message: 'xem chat người khác', chatSessionId: chat.sessionId }, khac.token)).status, 404);

  // ---------- 4. Dữ liệu gửi lên ----------
  check('đăng ký kèm role=ADMIN → 400', (await call('POST', '/auth/register', { fullName: 'Kẻ Gian', email: `x-${stamp}@example.com`, phone: '0911000053', password: PASSWORD, role: 'ADMIN' })).status, 400);
  check('sửa hồ sơ kèm role=ADMIN → 400', (await call('PATCH', '/auth/me', { role: 'ADMIN' }, khach.token)).status, 400);
  check('chuỗi tiêm SQL ở ô tìm kiếm không làm lộ dữ liệu', (await call('GET', `/admin/users?q=${encodeURIComponent("' OR 1=1 --")}`, undefined, qt.token)).data, []);
  check('quản trị không tự khóa, tự hạ quyền mình', (await call('PATCH', `/admin/users/${qt.id}`, { role: 'CUSTOMER' }, qt.token)).status, 403);
  const xss = await user('CUSTOMER', '<img src=x onerror=alert(1)>');
  await call('POST', '/auth/forgot-password', { email: xss.email });
  const mail = await db.mailLog.findFirst({ where: { to: xss.email }, orderBy: { id: 'desc' } });
  check('email đặt lại mật khẩu không chèn được HTML từ họ tên', [!!mail, mail?.html.includes('<img src=x')], [true, false]);
  const quen = async (email) => { const r = await call('POST', '/auth/forgot-password', { email }); return [r.status, r.data?.message]; };
  check('quên mật khẩu trả lời giống nhau dù email có hay không', await quen(khach.email), await quen(`khong-co-${stamp}@example.com`));
  const users = (await call('GET', '/admin/users', undefined, qt.token)).data;
  check('danh sách người dùng không có mật khẩu đã băm', users.some((u) => 'passwordHash' in u), false);

  // ---------- 5. Thanh toán ----------
  const link = await payLink(b.code, khach.token);
  check('trả thiếu tiền → 400', (await mockPay(link, 1000)).status, 400);
  check('gọi lại từ cổng với chữ ký giả → 400', (await call('GET', `/payments/callback?txnRef=${link.txnRef}&amount=${link.amount}&status=success&signature=${'0'.repeat(64)}`)).status, 400);
  check('sau hai lần giả mạo đơn vẫn chờ thanh toán', (await call('GET', `/bookings/${b.code}`, undefined, khach.token)).data.status, 'PENDING_PAYMENT');

  // ---------- 6. Thao tác cùng lúc ----------
  const dup = [];
  for (let i = 0; i < 5; i++) {
    const u = await user();
    const seats = await freeSeats(1);
    await hold(seats, u.token);
    dup.push((await Promise.all(Array.from({ length: 6 }, () => order(seats, u.token)))).filter((r) => r.status === 201).length);
  }
  check('bấm đặt 6 lần cùng lúc cho một ghế chỉ tạo 1 đơn (5 lượt)', dup, [1, 1, 1, 1, 1]);

  const bad = [];
  for (let i = 0; i < 8; i++) {
    const u = await user();
    const x = await pending(u);
    const l = await payLink(x.code, u.token);
    const [c] = await Promise.all([call('POST', `/bookings/${x.code}/cancel`, {}, u.token), mockPay(l)]);
    const [bk, sold] = [await db.booking.findUnique({ where: { code: x.code } }), await db.tripSeat.count({ where: { booking: { code: x.code } } })];
    const paid = (await db.payment.findUnique({ where: { txnRef: l.txnRef } })).status === 'SUCCESS';
    // Ghế và trạng thái đơn phải khớp nhau; tiền đã vào mà đơn bị hủy thì phải ghi số tiền hoàn hoặc chờ hoàn
    const okSeat = (bk.status === 'PAID') === (sold > 0);
    const okMoney = !paid || bk.status === 'PAID' || bk.status === 'NEEDS_REFUND' || (bk.refundAmount ?? 0) > 0;
    if (!okSeat || !okMoney) bad.push(`${bk.status}, ghế đã bán ${sold}, tiền ${paid ? 'đã vào' : 'chưa'}, hoàn ${bk.refundAmount}, hủy trả ${c.status}`);
  }
  check('hủy đơn đúng lúc tiền về: không mất tiền, không kẹt ghế (8 lượt)', bad, []);

  const u2 = await user();
  const y = await pending(u2);
  const [l1, l2] = [await payLink(y.code, u2.token), await payLink(y.code, u2.token)];
  await call('POST', `/bookings/${y.code}/cancel`, {}, u2.token);
  await mockPay(l1);
  check('tiền về sau khi khách đã hủy đơn → chờ hoàn tiền, không tự xuất vé', (await db.booking.findUnique({ where: { code: y.code } })).status, 'NEEDS_REFUND');
  void l2;
} finally {
  await db.$disconnect();
}
console.log(`\nKết quả: ${pass} đạt, ${fail} sai`);
process.exit(fail ? 1 : 0);
