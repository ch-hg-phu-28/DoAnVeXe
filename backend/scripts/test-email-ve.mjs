// Kiểm thử API ngày 9: F14 email vé có mã QR sau khi thanh toán.
// Script tự mở một máy chủ SMTP giả trên máy (không gửi email ra ngoài) để nhận email server gửi.
// Chạy server với: DISABLE_THROTTLE=true SMTP_HOST=127.0.0.1 SMTP_PORT=2526 SMTP_USER= SMTP_PASS=
// rồi trong thư mục backend:  SMTP_TEST_PORT=2526 node scripts/test-email-ve.mjs
// CHỈ dùng database trên máy dev: script tạo tài khoản và đơn thử.
import { PrismaClient } from '@prisma/client';
import net from 'node:net';

const API = process.env.API_URL ?? 'http://localhost:3000/api';
const SMTP_PORT = Number(process.env.SMTP_TEST_PORT ?? 2526);
const db = new PrismaClient();
let pass = 0;
let fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? 'DAT ' : 'SAI '} ${name}${ok ? '' : ` (mong ${JSON.stringify(want)}, nhận ${JSON.stringify(got)})`}`);
}

// ---------- Máy chủ SMTP giả: nhận và giữ lại email ----------
const inbox = [];
const smtp = net.createServer((sock) => {
  let buf = '';
  let inData = false;
  let rcpt = [];
  sock.write('220 smtp-gia ESMTP\r\n');
  sock.on('data', (chunk) => {
    buf += chunk.toString('latin1');
    while (true) {
      if (inData) {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        inbox.push({ rcpt, raw: Buffer.from(buf.slice(0, end), 'latin1').toString('utf8') });
        buf = buf.slice(end + 5);
        inData = false;
        rcpt = [];
        sock.write('250 OK\r\n');
        continue;
      }
      const nl = buf.indexOf('\r\n');
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-smtp-gia\r\n250 8BITMIME\r\n');
      else if (cmd === 'RCPT') {
        rcpt.push(line.match(/<(.*)>/)?.[1]);
        sock.write('250 OK\r\n');
      } else if (cmd === 'DATA') {
        inData = true;
        sock.write('354 Gui noi dung\r\n');
      } else if (cmd === 'QUIT') sock.end('221 Bye\r\n');
      else sock.write('250 OK\r\n');
    }
  });
});
await new Promise((r) => smtp.listen(SMTP_PORT, '127.0.0.1', r));

// ---------- Giải mã email (MIME) đủ dùng để kiểm tra ----------
const decodeWords = (s) =>
  s.replace(/=\?utf-8\?([BQ])\?([^?]*)\?=\s*/gi, (_, enc, txt) =>
    enc.toUpperCase() === 'B' ? Buffer.from(txt, 'base64').toString('utf8') : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8'),
  );
function parse(raw) {
  const [head, ...rest] = raw.split('\r\n\r\n');
  const headers = head.replace(/\r\n[ \t]+/g, ' ');
  const subject = decodeWords(headers.match(/^Subject: (.*)$/im)?.[1] ?? '');
  const parts = [];
  for (const m of rest.join('\r\n\r\n').split(/\r\n--[^\r\n]+/)) {
    const [ph, ...pb] = m.split('\r\n\r\n');
    const type = ph.match(/Content-Type: ([^;\r\n]+)/i)?.[1];
    if (!type || type.startsWith('multipart')) continue;
    const enc = ph.match(/Content-Transfer-Encoding: (\S+)/i)?.[1]?.toLowerCase();
    const body = pb.join('\r\n\r\n');
    const bytes =
      enc === 'base64' ? Buffer.from(body.replace(/\s/g, ''), 'base64') : enc === 'quoted-printable' ? Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1') : Buffer.from(body);
    parts.push({ type, cid: ph.match(/Content-ID: <([^>]+)>/i)?.[1], bytes });
  }
  return { subject, parts, html: parts.find((p) => p.type === 'text/html')?.bytes.toString('utf8') ?? '' };
}
const waitMail = async (to, ms = 8000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 200))) {
    const m = inbox.filter((x) => x.rcpt.includes(to));
    if (m.length) return m;
  }
  return [];
};

// ---------- Gọi API ----------
async function call(method, path, body, token) {
  const r = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  return { status: r.status, data: j?.data };
}
const stamp = Date.now();
const token = (await call('POST', '/auth/register', { fullName: 'Khách Thử Email', email: `email-${stamp}@example.com`, phone: '0911000004', password: 'Matkhau@123' })).data.accessToken;
const trip = await db.trip.findFirst({
  where: { status: 'SCHEDULED', departAt: { gt: new Date(Date.now() + 86_400_000) } },
  orderBy: { departAt: 'asc' },
  include: { route: { include: { operator: true, stops: { orderBy: { orderNo: 'asc' } } } } },
});
const free = (await call('GET', `/trips/${trip.id}/seats`)).data.seats.filter((s) => s.status === 'AVAILABLE').map((s) => s.seatId);
async function book(email) {
  const seatId = free.pop();
  await call('POST', `/trips/${trip.id}/holds`, { seatIds: [seatId] }, token);
  return (await call('POST', '/bookings', { tripId: trip.id, seatIds: [seatId], pickupStopId: trip.route.stops[0].id, dropoffStopId: trip.route.stops.at(-1).id, contactName: 'Khách <b>Thử</b> Email', contactPhone: '0911000004', contactEmail: email }, token)).data;
}
const payment = async (code) => (await call('POST', '/payments', { bookingCode: code }, token)).data;
const callback = async (p, result) => (await call('GET', `/payments/mock/pay?txnRef=${p.txnRef}&amount=${p.amount}&result=${result}`)).data;

// 1. Thanh toán thất bại: không gửi email vé
const failMail = `that-bai-${stamp}@example.com`;
const b1 = await book(failMail);
check('thanh toán thất bại → đơn vẫn chờ thanh toán', (await callback(await payment(b1.code), 'fail'))?.paymentStatus, 'FAILED');
check('thanh toán thất bại → không có email vé', (await waitMail(failMail, 1500)).length, 0);

// 2. Thanh toán thành công: có email vé
const okMail = `thanh-cong-${stamp}@example.com`;
const b2 = await book(okMail);
const p2 = await payment(b2.code);
check('thanh toán thành công', (await callback(p2, 'success'))?.bookingStatus, 'PAID');
const mails = await waitMail(okMail);
check('có đúng 1 email gửi tới email liên hệ của đơn', mails.length, 1);
const m = parse(mails[0]?.raw ?? '');
check('tiêu đề có mã vé và tuyến', m.subject.includes(b2.code) && m.subject.includes(`${trip.route.originCity} → ${trip.route.destinationCity}`), true);
check('nội dung ghi tên nhà xe', m.html.includes(trip.route.operator.name), true);
check('nội dung có mã vé', m.html.includes(b2.code), true);
check('giờ khởi hành theo giờ Việt Nam', m.html.includes(new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }).format(trip.departAt)), true);
check('tên khách được chống chèn HTML', m.html.includes('Khách &lt;b&gt;Thử&lt;/b&gt; Email') && !m.html.includes('<b>Thử</b>'), true);
check('nội dung trỏ tới ảnh QR nhúng (cid:qr)', m.html.includes('src="cid:qr"'), true);
const qr = m.parts.find((p) => p.cid === 'qr');
check('ảnh QR được đính kèm dạng PNG', [qr?.type, qr?.bytes.subarray(1, 4).toString()], ['image/png', 'PNG']);

// 3. Cổng thanh toán gọi lại lần nữa: không gửi email lần hai
const again = await callback(p2, 'success');
check('callback lặp lại được bỏ qua', again?.duplicate, true);
await new Promise((r) => setTimeout(r, 1500));
check('callback lặp lại → không gửi thêm email', inbox.filter((x) => x.rcpt.includes(okMail)).length, 1);

await call('POST', `/bookings/${b1.code}/cancel`, {}, token);
await call('POST', `/bookings/${b2.code}/cancel`, {}, token);
smtp.close();
await db.$disconnect();
console.log(`\nKết quả: ${pass} đạt, ${fail} sai`);
process.exit(fail ? 1 : 0);
