// Kiểm thử API ngày 10: F15 tải vé PDF.
// Chạy trong thư mục backend khi server đang chạy với DISABLE_THROTTLE=true (đã migrate + seed):
//   node scripts/test-ve-pdf.mjs
// CHỈ dùng database trên máy dev: script tạo tài khoản và đơn thử.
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
/** Tải PDF: trả mã HTTP, loại nội dung, tên file, 5 byte đầu và kích thước */
async function pdf(code, { token, phone } = {}) {
  const r = await fetch(`${API}/bookings/${code}/pdf${phone ? `?phone=${phone}` : ''}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type'), file: r.headers.get('content-disposition'), head: buf.subarray(0, 5).toString(), size: buf.length, code: r.ok ? undefined : JSON.parse(buf.toString()).error?.code };
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: process.env.SEED_PASSWORD ?? 'Matkhau@123' })).data.accessToken;
const newUser = async () =>
  (await call('POST', '/auth/register', { fullName: 'Khách Thử Vé', email: `pdf-${rnd()}@example.com`, phone: '0911000002', password: 'Matkhau@123' })).data.accessToken;

const [admin, staff, owner, other] = [await login('admin@example.com'), await login('staff@example.com'), await newUser(), await newUser()];
const trip = await db.trip.findFirst({ where: { status: 'SCHEDULED', departAt: { gt: new Date(Date.now() + 3 * 86_400_000) } }, orderBy: { departAt: 'desc' }, include: { route: { include: { stops: { orderBy: { orderNo: 'asc' } } } } } });
const free = (await call('GET', `/trips/${trip.id}/seats`)).data.seats.filter((s) => s.status === 'AVAILABLE').map((s) => s.seatId);
const phone = '0933' + String(Date.now()).slice(-6);
async function book() {
  const seatId = free.pop();
  await call('POST', `/trips/${trip.id}/holds`, { seatIds: [seatId] }, owner);
  const b = await call('POST', '/bookings', { tripId: trip.id, seatIds: [seatId], pickupStopId: trip.route.stops[0].id, dropoffStopId: trip.route.stops.at(-1).id, contactName: 'Khách Thử Vé', contactPhone: phone, contactEmail: 'pdf@example.com' }, owner);
  return b.data;
}
const pay = async (code) => {
  const p = (await call('POST', '/payments', { bookingCode: code }, owner)).data;
  return (await call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${p.amount}&result=success`)).data?.bookingStatus;
};

const b = await book();
check('Đơn chưa thanh toán: báo lỗi, không tải được', [(await pdf(b.code, { token: owner })).status, (await pdf(b.code, { token: owner })).code], [409, 'CONFLICT']);
check('Thanh toán giả lập thành công', await pay(b.code), 'PAID');

const own = await pdf(b.code, { token: owner });
check('Chủ vé tải được file PDF', [own.status, own.type, own.head], [200, 'application/pdf', '%PDF-']);
check('Tên file tải về theo mã vé', own.file, `attachment; filename="ve-${b.code}.pdf"`);
check('File có nội dung (phông tiếng Việt + mã QR)', own.size > 20_000, true);
check('Nhân viên tải được', (await pdf(b.code, { token: staff })).status, 200);
check('Quản trị tải được', (await pdf(b.code, { token: admin })).status, 200);
check('Khách khác đăng nhập, không có SĐT: không thấy vé', (await pdf(b.code, { token: other })).status, 404);
check('Không đăng nhập, đúng mã + SĐT: tải được (mở khi mất sóng ở bến)', [(await pdf(b.code, { phone })).status, (await pdf(b.code.toLowerCase(), { phone })).status], [200, 200]);
check('Không đăng nhập, sai SĐT', (await pdf(b.code, { phone: '0900000000' })).status, 404);
check('Không đăng nhập, không có SĐT', (await pdf(b.code)).status, 404);
check('Mã vé không tồn tại', (await pdf('VEKHONGCO1', { token: admin })).status, 404);
check('Mã vé có ký tự lạ', (await pdf('VE%2F..%2Fabc', { token: admin })).status, 404);

const c = await call('POST', `/bookings/${b.code}/cancel`, {}, owner);
check('Vé đã hủy thì không tải được nữa', [c.data?.status, (await pdf(b.code, { token: owner })).status], ['CANCELLED', 409]);

console.log(`Kết quả: ${pass} đạt, ${fail} sai`);
await db.$disconnect();
process.exit(fail ? 1 : 0);
