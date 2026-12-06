// Kiểm thử API ngày 13: F22 chatbot chuyển cho nhân viên (dùng API hỗ trợ F34).
// Chạy khi server đang chạy (đã migrate + seed), trong thư mục backend: node scripts/test-chuyen-nhan-vien.mjs
// CHỈ dùng database trên máy dev: script tạo cuộc trò chuyện thử trực tiếp trong bảng chat_sessions.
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
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'Matkhau@123' })).data.accessToken;
const stamp = Date.now();
const reg = async (n) => (await call('POST', '/auth/register', { fullName: `Khách ${n}`, email: `f22-${n}-${stamp}@example.com`, phone: '0911000013', password: 'Matkhau@123' })).data;
const A = await reg('a');
const B = await reg('b');
const staff = await login('staff@example.com');
const admin = await login('admin@example.com');

// Cuộc trò chuyện thử: của khách A và của khách vãng lai (chưa đăng nhập)
async function session(userId) {
  const s = await db.chatSession.create({ data: { userId } });
  await db.chatMessage.createMany({
    data: [
      { sessionId: s.id, role: 'user', content: 'Mình muốn đổi vé sang chuyến sớm hơn' },
      { sessionId: s.id, role: 'tool', content: '{"noi_bo":"khong hien cho nhan vien"}' },
      { sessionId: s.id, role: 'assistant', content: 'Bạn bấm "Gặp nhân viên" để được hỗ trợ đổi vé nhé.' },
    ],
  });
  return s.id;
}
const sA = await session(A.user.id);
const sGuest = await session(null);
const handoff = (sid, extra = {}) => ({ subject: 'Chatbot chuyển nhân viên', message: 'Khách cần hỗ trợ đổi vé', chatSessionId: sid, ...extra });

// 1. Tạo yêu cầu chuyển nhân viên
const r1 = await call('POST', '/support', handoff(sA), A.accessToken);
check('khách đăng nhập chuyển nhân viên kèm cuộc trò chuyện của mình', [r1.status, r1.data?.type, r1.data?.chatSessionId], [201, 'HANDOFF', sA]);
const r2 = await call('POST', '/support', handoff(sA, { type: 'QUESTION' }), A.accessToken);
check('có cuộc trò chuyện thì luôn ghi là HANDOFF', r2.data?.type, 'HANDOFF');
check('không gắn được cuộc trò chuyện của người khác', (await call('POST', '/support', handoff(sA), B.accessToken)).status, 404);
check('cuộc trò chuyện không tồn tại', (await call('POST', '/support', handoff('00000000-0000-4000-8000-000000000000'), A.accessToken)).status, 404);
check('mã cuộc trò chuyện sai dạng', (await call('POST', '/support', handoff('abc'), A.accessToken)).status, 400);
check('HANDOFF mà không kèm cuộc trò chuyện', (await call('POST', '/support', { type: 'HANDOFF', subject: 'Gặp nhân viên', message: 'Cần hỗ trợ' }, A.accessToken)).status, 400);
const r3 = await call('POST', '/support', handoff(sGuest, { contactPhone: '0911222333' }));
check('khách chưa đăng nhập để lại số điện thoại', [r3.status, r3.data?.type, r3.data?.contactPhone], [201, 'HANDOFF', '0911222333']);
check('khách chưa đăng nhập, thiếu số điện thoại', (await call('POST', '/support', handoff(sGuest))).status, 400);
check('khách chưa đăng nhập không gắn được cuộc trò chuyện của khách có tài khoản', (await call('POST', '/support', handoff(sA, { contactPhone: '0911222333' }))).status, 404);

// 2. Nhân viên xem lại đoạn chat
const c = await call('GET', `/admin/support/${r1.data.id}/chat`, undefined, staff);
check('nhân viên xem đoạn chat', c.status, 200);
check('chỉ có tin của khách và chatbot, đúng thứ tự', c.data?.messages.map((m) => m.role), ['user', 'assistant']);
check('tin đầu là câu khách hỏi', c.data?.messages[0]?.content, 'Mình muốn đổi vé sang chuyến sớm hơn');
check('quản trị cũng xem được', (await call('GET', `/admin/support/${r3.data.id}/chat`, undefined, admin)).status, 200);
check('khách không xem được đoạn chat qua API quản trị', (await call('GET', `/admin/support/${r1.data.id}/chat`, undefined, A.accessToken)).status, 403);
check('chưa đăng nhập không xem được', (await call('GET', `/admin/support/${r1.data.id}/chat`)).status, 401);
const plain = await call('POST', '/support', { subject: 'Hỏi hành lý', message: 'Mang xe đạp gấp được không?' }, A.accessToken);
check('yêu cầu thường (không từ chatbot) không có đoạn chat', (await call('GET', `/admin/support/${plain.data.id}/chat`, undefined, staff)).status, 404);
check('yêu cầu không tồn tại', (await call('GET', '/admin/support/999999/chat', undefined, staff)).status, 404);
const list = (await call('GET', '/admin/support?status=OPEN', undefined, staff)).data;
check(
  'danh sách quản trị có các yêu cầu chuyển nhân viên',
  list.filter((x) => [r1.data.id, r2.data.id, r3.data.id].includes(x.id)).map((x) => x.type),
  ['HANDOFF', 'HANDOFF', 'HANDOFF'],
);

await db.$disconnect();
console.log(`\nKết quả: ${pass} đạt, ${fail} sai`);
process.exit(fail ? 1 : 0);
