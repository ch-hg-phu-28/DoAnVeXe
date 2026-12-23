// Kiểm thử API F32: quản trị tri thức chatbot và lịch sử chat.
// Chạy server trước (không có ANTHROPIC_API_KEY, DISABLE_THROTTLE=true), rồi trong thư mục backend:
//   node scripts/test-tri-thuc-chatbot.mjs
// CHỈ dùng database trên máy dev: script tự nâng quyền một tài khoản thử lên ADMIN.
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
const stamp = Date.now();
const password = `Thu-${stamp}`;
const email = (n) => `kb-${n}-${stamp}@example.com`;
for (const n of ['admin', 'khach']) await call('POST', '/auth/register', { fullName: `Thử ${n}`, email: email(n), phone: '0911000032', password });
await db.user.update({ where: { email: email('admin') }, data: { role: 'ADMIN' } });
const login = async (n) => (await call('POST', '/auth/login', { email: email(n), password })).data.accessToken;
const admin = await login('admin');
const guest = await login('khach');

// Phân quyền
check('chưa đăng nhập xem tri thức → 401', (await call('GET', '/admin/kb')).status, 401);
check('khách hàng xem tri thức → 403', (await call('GET', '/admin/kb', undefined, guest)).status, 403);
check('khách hàng xem lịch sử chat → 403', (await call('GET', '/admin/chats', undefined, guest)).status, 403);

// Thêm / sửa / xóa, chatbot dùng nội dung mới ngay
const word = `zebra${stamp}`;
const ask = (token, sessionId) => call('POST', '/chat', { message: `chính sách ${word} là gì`, sessionId }, token);
const before = await ask(guest);
check('chưa có tài liệu → chatbot không có nội dung đó', before.data.reply.includes('Nội dung thử'), false);
check('tiêu đề rỗng → 400', (await call('POST', '/admin/kb', { title: '   ', content: 'abc' }, admin)).status, 400);
const doc = await call('POST', '/admin/kb', { title: ` Chính sách ${word} `, content: 'Nội dung thử A.' }, admin);
check('thêm tài liệu → 201', doc.status, 201);
check('cắt khoảng trắng thừa ở tiêu đề', doc.data.title, `Chính sách ${word}`);
check('chatbot trả lời theo tài liệu mới', (await ask(guest, before.data.sessionId)).data.reply.includes('Nội dung thử A.'), true);
check('sửa tài liệu → 200', (await call('PATCH', `/admin/kb/${doc.data.id}`, { title: `Chính sách ${word}`, content: 'Nội dung thử B.' }, admin)).status, 200);
check('chatbot trả lời theo nội dung đã sửa', (await ask(guest, before.data.sessionId)).data.reply.includes('Nội dung thử B.'), true);
check('xóa tài liệu → 200', (await call('DELETE', `/admin/kb/${doc.data.id}`, undefined, admin)).status, 200);
check('xóa lần hai → 404', (await call('DELETE', `/admin/kb/${doc.data.id}`, undefined, admin)).status, 404);
check('sửa tài liệu không có → 404', (await call('PATCH', `/admin/kb/${doc.data.id}`, { title: 'abc', content: 'abc' }, admin)).status, 404);

// Lịch sử chat
const anon = await ask();
const chats = (await call('GET', '/admin/chats', undefined, admin)).data;
const s = chats.find((x) => x.id === before.data.sessionId);
check('cuộc trò chuyện có đủ 6 tin, đúng thứ tự', s?.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
check('ghi tên người dùng đã đăng nhập', s?.user, 'Thử khach');
check('khách chưa đăng nhập ghi là "Khách"', chats.find((x) => x.id === anon.data.sessionId)?.user, 'Khách');

await db.$disconnect();
console.log(`\nĐạt ${pass}, sai ${fail}`);
process.exit(fail ? 1 : 0);
