// Kiểm thử API ngày 17: F20 đánh giá chuyến đi.
// Chạy server trước, rồi trong thư mục backend:
//   node scripts/test-danh-gia.mjs
// CHỈ dùng database trên máy dev: script tạo đơn thử, tạm dời giờ của 1 chuyến về quá khứ rồi trả lại như cũ.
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
const register = async (name) =>
  (await call('POST', '/auth/register', { fullName: name, email: `dg-${name.length}-${stamp}@example.com`, phone: '0911000017', password: 'Matkhau@123' })).data.accessToken;
const token = await register('Nguyễn Thị Đánh Giá');
const other = await register('Khách Khác');

// 1 chuyến còn chỗ, khởi hành sau ít nhất 1 ngày
const trip = await db.trip.findFirstOrThrow({
  where: { status: 'SCHEDULED', departAt: { gt: new Date(Date.now() + 86_400_000) } },
  orderBy: { departAt: 'asc' },
  include: { route: { include: { stops: { orderBy: { orderNo: 'asc' } } } } },
});
const original = { departAt: trip.departAt, arriveAt: trip.arriveAt };
async function book(pay) {
  const seatId = (await call('GET', `/trips/${trip.id}/seats`)).data.seats.find((s) => s.status === 'AVAILABLE').seatId;
  await call('POST', `/trips/${trip.id}/holds`, { seatIds: [seatId] }, token);
  const b = (await call('POST', '/bookings', { tripId: trip.id, seatIds: [seatId], pickupStopId: trip.route.stops[0].id, dropoffStopId: trip.route.stops.at(-1).id, contactName: 'Khách Đánh Giá', contactPhone: '0911000017', contactEmail: `dg-${stamp}@example.com` }, token)).data;
  if (pay) {
    const p = (await call('POST', '/payments', { bookingCode: b.code }, token)).data;
    await call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${p.amount}&result=success`);
  }
  return b.code;
}
const paid = await book(true);
const unpaid = await book(false);
const mine = async (code) => (await call('GET', '/bookings/me', undefined, token)).data.find((b) => b.code === code);
const avgBefore = (await call('GET', `/trips/${trip.id}/reviews`)).data;

try {
  // 1. Chuyến chưa chạy: không đánh giá được
  check('vé chưa đi: canReview = false', (await mine(paid)).canReview, false);
  const early = await call('POST', `/bookings/${paid}/review`, { rating: 5 }, token);
  check('đánh giá trước khi chuyến kết thúc → 409 REVIEW_NOT_ALLOWED', [early.status, early.code], [409, 'REVIEW_NOT_ALLOWED']);

  // 2. Dời chuyến về quá khứ (đã đến nơi 1 giờ trước)
  await db.trip.update({ where: { id: trip.id }, data: { departAt: new Date(Date.now() - 7 * 3_600_000), arriveAt: new Date(Date.now() - 3_600_000) } });
  check('chuyến đã đi: canReview = true', (await mine(paid)).canReview, true);
  check('đơn chưa thanh toán: canReview = false', (await mine(unpaid)).canReview, false);

  // 3. Dữ liệu sai
  for (const [body, name] of [[{ rating: 0 }, '0 sao'], [{ rating: 6 }, '6 sao'], [{ rating: 4.5 }, '4,5 sao'], [{ rating: '5' }, 'chuỗi'], [{}, 'thiếu rating'], [{ rating: 5, comment: 'x'.repeat(1001) }, 'nhận xét 1001 ký tự']]) {
    check(`dữ liệu sai (${name}) → 400`, (await call('POST', `/bookings/${paid}/review`, body, token)).status, 400);
  }

  // 4. Người khác, đơn chưa thanh toán, chưa đăng nhập
  check('vé của người khác → 404', (await call('POST', `/bookings/${paid}/review`, { rating: 5 }, other)).status, 404);
  check('chưa đăng nhập → 401', (await call('POST', `/bookings/${paid}/review`, { rating: 5 })).status, 401);
  const up = await call('POST', `/bookings/${unpaid}/review`, { rating: 5 }, token);
  check('đơn chưa thanh toán → 409', [up.status, up.code], [409, 'REVIEW_NOT_ALLOWED']);

  // 5. Đánh giá hợp lệ, gửi 2 lần cùng lúc thì chỉ 1 lần được ghi
  const [r1, r2] = await Promise.all([
    call('POST', `/bookings/${paid}/review`, { rating: 4, comment: '  Xe sạch, tài xế đúng giờ  ' }, token),
    call('POST', `/bookings/${paid}/review`, { rating: 1 }, token),
  ]);
  check('gửi 2 lần cùng lúc: 1 lần 201, 1 lần 409', [r1.status, r2.status].sort(), [201, 409]);
  check('chỉ có 1 đánh giá trong DB', await db.review.count({ where: { booking: { code: paid } } }), 1);
  const saved = await db.review.findFirst({ where: { booking: { code: paid } } });
  const again = await call('POST', `/bookings/${paid}/review`, { rating: 5 }, token);
  check('đánh giá lần nữa → 409', [again.status, again.code], [409, 'REVIEW_NOT_ALLOWED']);
  const m = await mine(paid);
  check('Vé của tôi: canReview = false, hiện đánh giá đã gửi', [m.canReview, m.review], [false, { rating: saved.rating, comment: saved.comment }]);

  // 6. Xem đánh giá của tuyến (không cần đăng nhập), tên che bớt; điểm trung bình hiện ở kết quả tìm chuyến
  const list = (await call('GET', `/trips/${trip.id}/reviews`)).data;
  check('số đánh giá của tuyến tăng 1', list.count, avgBefore.count + 1);
  const mineRv = list.reviews.find((r) => r.id === saved.id);
  check('tên người đánh giá bị che', mineRv?.author, 'Giá ***');
  if (saved.rating === 4) check('nhận xét đã bỏ khoảng trắng thừa', mineRv?.comment, 'Xe sạch, tài xế đúng giờ');
  const agg = await db.review.aggregate({ where: { trip: { routeId: trip.routeId } }, _avg: { rating: true }, _count: true });
  check('điểm trung bình đúng (làm tròn 1 chữ số)', list.average, Math.round(agg._avg.rating * 10) / 10);
  check('đánh giá của chuyến không tồn tại → 404', (await call('GET', '/trips/999999999/reviews')).status, 404);
} finally {
  await db.trip.update({ where: { id: trip.id }, data: original });
}

// Kết quả tìm chuyến có rating, ratingCount (chuyến đã trả về giờ cũ)
const d = new Date(original.departAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const found = (await call('GET', `/trips?${new URLSearchParams({ from: trip.route.originCity, to: trip.route.destinationCity, date: d })}`)).data.find((t) => t.id === trip.id);
const agg = await db.review.aggregate({ where: { trip: { routeId: trip.routeId } }, _avg: { rating: true }, _count: true });
check('tìm chuyến trả về điểm trung bình và số đánh giá của tuyến', [found?.rating, found?.ratingCount], [Math.round(agg._avg.rating * 10) / 10, agg._count]);

await db.$disconnect();
console.log(`\nKết quả: ${pass}/${pass + fail} đạt`);
process.exit(fail ? 1 : 0);
