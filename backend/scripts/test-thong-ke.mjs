// Kiểm thử API ngày 19–20: F30 thống kê doanh thu theo ngày/tuyến, tỉ lệ lấp đầy theo chuyến, xuất Excel.
// Chạy server trước, rồi trong thư mục backend:
//   node scripts/test-thong-ke.mjs
// Số liệu API được so với cách tính độc lập từ database (đọc bằng Prisma). Script tạo vài đơn thử trên database máy dev.
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';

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
const vnYmd = (d) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const stamp = Date.now();
const admin = (await call('POST', '/auth/login', { email: 'admin@example.com', password: 'Matkhau@123' })).data.accessToken;
const token = (await call('POST', '/auth/register', { fullName: 'Khách Thống Kê', email: `tk-${stamp}@example.com`, phone: '0911000019', password: 'Matkhau@123' })).data.accessToken;

// Tạo 2 đơn đã thanh toán và 1 đơn chờ thanh toán trên chuyến sớm nhất còn chỗ (sau ít nhất 1 ngày)
const trip = await db.trip.findFirstOrThrow({
  where: { status: 'SCHEDULED', departAt: { gt: new Date(Date.now() + 86_400_000) } },
  orderBy: { departAt: 'asc' },
  include: { route: { include: { stops: { orderBy: { orderNo: 'asc' } } } } },
});
async function book(n, pay) {
  const free = (await call('GET', `/trips/${trip.id}/seats`)).data.seats.filter((s) => s.status === 'AVAILABLE').slice(0, n).map((s) => s.seatId);
  await call('POST', `/trips/${trip.id}/holds`, { seatIds: free }, token);
  const b = (await call('POST', '/bookings', { tripId: trip.id, seatIds: free, pickupStopId: trip.route.stops[0].id, dropoffStopId: trip.route.stops.at(-1).id, contactName: 'Khách Thống Kê', contactPhone: '0911000019', contactEmail: `tk-${stamp}@example.com` }, token)).data;
  if (pay) {
    const p = (await call('POST', '/payments', { bookingCode: b.code }, token)).data;
    await call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${p.amount}&result=success`);
  }
  return b;
}
await book(2, true);
await book(1, true);
await book(1, false);

const day = vnYmd(trip.departAt);
const from = vnYmd(new Date(trip.departAt.getTime() - 2 * 86_400_000));
const to = vnYmd(new Date(trip.departAt.getTime() + 2 * 86_400_000));
const r = await call('GET', `/admin/stats?from=${from}&to=${to}`, undefined, admin);
check('admin xem thống kê → 200', r.status, 200);
const s = r.data;

// Tính độc lập từ DB
const start = new Date(`${from}T00:00:00+07:00`);
const end = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 86_400_000);
const paid = await db.booking.findMany({ where: { status: 'PAID', trip: { departAt: { gte: start, lt: end } } }, include: { items: true, trip: { include: { route: true } } } });
const trips = await db.trip.findMany({ where: { departAt: { gte: start, lt: end } }, include: { tripSeats: true } });
const seats = trips.reduce((a, t) => a + t.tripSeats.length, 0);
const sold = trips.reduce((a, t) => a + t.tripSeats.filter((x) => x.status === 'SOLD').length, 0);
const revenue = paid.reduce((a, b) => a + b.totalAmount, 0);

check('doanh thu = tổng tiền đơn đã thanh toán', s.revenue, revenue);
check('số đơn, số vé, số chuyến', [s.bookings, s.tickets, s.trips], [paid.length, paid.reduce((a, b) => a + b.items.length, 0), trips.length]);
check('tỉ lệ lấp đầy chung = ghế đã bán / tổng ghế', [s.sold, s.seats, s.occupancy], [sold, seats, pct(sold, seats)]);
check('đủ 5 ngày trong kỳ, kể cả ngày không có đơn', s.byDay.map((d) => d.day), [0, 1, 2, 3, 4].map((i) => vnYmd(new Date(start.getTime() + i * 86_400_000))));
check('tổng doanh thu theo ngày = doanh thu', s.byDay.reduce((a, d) => a + d.revenue, 0), revenue);
const dayRev = paid.filter((b) => vnYmd(b.trip.departAt) === day).reduce((a, b) => a + b.totalAmount, 0);
check(`doanh thu ngày ${day} (theo giờ Việt Nam)`, s.byDay.find((d) => d.day === day).revenue, dayRev);
check('tổng doanh thu theo tuyến = doanh thu', s.byRoute.reduce((a, x) => a + x.revenue, 0), revenue);
const routeName = `${trip.route.originCity} → ${trip.route.destinationCity}`;
check('doanh thu tuyến của chuyến thử', s.byRoute.find((x) => x.route === routeName)?.revenue, paid.filter((b) => b.trip.routeId === trip.routeId).reduce((a, b) => a + b.totalAmount, 0));
check('tổng theo kênh bán = doanh thu, có kênh ONLINE', [s.byChannel.reduce((a, x) => a + x.revenue, 0), s.byChannel.some((x) => x.name === 'ONLINE')], [revenue, true]);
check('tổng theo nhà xe = doanh thu', s.byOperator.reduce((a, x) => a + x.revenue, 0), revenue);
const row = s.tripRows.find((x) => x.id === trip.id);
const t = trips.find((x) => x.id === trip.id);
const soldT = t.tripSeats.filter((x) => x.status === 'SOLD').length;
check('lấp đầy của chuyến thử (đơn chờ thanh toán không tính là đã bán)', [row.sold, row.total, row.occupancy], [soldT, t.tripSeats.length, pct(soldT, t.tripSeats.length)]);
check('mỗi chuyến trong kỳ có 1 dòng lấp đầy', s.tripRows.length, trips.length);

// Kiểm tra quyền và dữ liệu sai
check('chưa đăng nhập → 401', (await call('GET', `/admin/stats?from=${from}&to=${to}`)).status, 401);
check('khách thường → 403', (await call('GET', `/admin/stats?from=${from}&to=${to}`, undefined, token)).status, 403);
for (const [q, name] of [
  ['from=2026-12-10', 'thiếu to'],
  ['from=10/12/2026&to=2026-12-11', 'sai dạng ngày'],
  ['from=2026-02-30&to=2026-03-01', 'ngày không có thật'],
  ['from=2026-12-10&to=2026-12-01', 'đến ngày trước từ ngày'],
  ['from=2025-01-01&to=2026-12-31', 'quá 366 ngày'],
]) {
  const x = await call('GET', `/admin/stats?${q}`, undefined, admin);
  check(`dữ liệu sai (${name}) → 400`, [x.status, x.code], [400, 'VALIDATION_FAILED']);
}
const one = await call('GET', `/admin/stats?from=${day}&to=${day}`, undefined, admin);
check('xem 1 ngày (from = to) → 1 dòng theo ngày', [one.status, one.data?.byDay.length], [200, 1]);

// Ngày 20: xuất Excel cùng số liệu với /admin/stats
const xr = await fetch(`${API}/admin/stats/export?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${admin}` } });
check('xuất Excel → 200, đúng loại file và tên file', [xr.status, xr.headers.get('content-type'), xr.headers.get('content-disposition')], [200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `attachment; filename="thong-ke-${from}_${to}.xlsx"`]);
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(Buffer.from(await xr.arrayBuffer()));
check('đủ 6 trang tính', wb.worksheets.map((w) => w.name), ['Tổng quan', 'Theo ngày', 'Theo tuyến', 'Theo nhà xe', 'Theo kênh bán', 'Lấp đầy theo chuyến']);
const cell = (ws, label) => ws.getColumn(1).values.indexOf(label);
const sum = wb.getWorksheet('Tổng quan');
check('Excel: doanh thu, số vé, tỉ lệ lấp đầy khớp API', [sum.getCell(cell(sum, 'Doanh thu (VNĐ)'), 2).value, sum.getCell(cell(sum, 'Số vé (ghế) đã bán'), 2).value, sum.getCell(cell(sum, 'Tỉ lệ lấp đầy (%)'), 2).value], [s.revenue, s.tickets, s.occupancy]);
check('Excel: số dòng theo ngày và theo chuyến khớp API', [wb.getWorksheet('Theo ngày').rowCount - 1, wb.getWorksheet('Lấp đầy theo chuyến').rowCount - 1], [s.byDay.length, s.tripRows.length]);
check('Excel: kênh bán ghi bằng chữ', wb.getWorksheet('Theo kênh bán').getColumn(1).values.slice(2).includes('Đặt online'), true);
check('xuất Excel: khách thường → 403', (await fetch(`${API}/admin/stats/export?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
check('xuất Excel: ngày sai → 400', (await fetch(`${API}/admin/stats/export?from=2026-02-30&to=2026-03-01`, { headers: { Authorization: `Bearer ${admin}` } })).status, 400);

await db.$disconnect();
console.log(`\nKết quả: ${pass}/${pass + fail} đạt`);
process.exit(fail ? 1 : 0);
