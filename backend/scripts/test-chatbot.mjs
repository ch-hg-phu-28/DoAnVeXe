// Kiểm thử chatbot (F21) qua API ở chế độ dự phòng (không có ANTHROPIC_API_KEY).
// Cách chạy: server đang chạy với DISABLE_THROTTLE=true và CSDL vừa seed, rồi
//   API_URL=http://localhost:3000/api node scripts/test-chatbot.mjs
// Chế độ AI cần khóa API thật nên không kiểm ở đây.
const API = process.env.API_URL ?? 'http://localhost:3000/api';
let ok = 0;
let bad = 0;
const check = (name, cond, extra = '') => {
  if (cond) ok++;
  else bad++;
  console.log(`${cond ? 'DAT' : 'SAI'}  ${name}${cond ? '' : `  ${extra}`}`);
};

async function chat(body) {
  const res = await fetch(`${API}/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data ?? json.error ?? json };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// 1. Chính sách theo từ khóa
const a = await chat({ message: 'Chính sách hủy vé thế nào vậy?' });
check('hỏi chính sách hủy vé → 201', a.status === 201, a.status);
check('có mã cuộc trò chuyện', uuid.test(a.data.sessionId ?? ''), a.data.sessionId);
check('chế độ dự phòng (rule)', a.data.mode === 'rule', a.data.mode);
check('trả lời đúng tài liệu hủy vé', /hủy vé/i.test(a.data.reply) && /24 giờ/.test(a.data.reply), a.data.reply);

const b = await chat({ sessionId: a.data.sessionId, message: 'hành lý được mang bao nhiêu kg' });
check('cùng cuộc trò chuyện', b.data.sessionId === a.data.sessionId, b.data.sessionId);
check('trả lời hành lý 20 kg', /20 kg/.test(b.data.reply), b.data.reply);

const c = await chat({ message: 'giu ghe duoc bao lau' });
check('gõ không dấu vẫn ra chính sách giữ ghế', /10 phút/.test(c.data.reply), c.data.reply);

// 2. Hỏi chuyến khi không có mô hình: không tự nói số liệu, gợi ý trang tìm chuyến
const d = await chat({ message: 'mai có xe đi Đà Lạt không, giá bao nhiêu?' });
check('hỏi chuyến → gợi ý mở /tim-chuyen', d.data.link === '/tim-chuyen', JSON.stringify(d.data));
check('hỏi chuyến → không tự đưa giá/giờ', !/\d+\.\d{3}\s?đ|\d{1,2}:\d{2}/.test(d.data.reply), d.data.reply);

// 3. Chào hỏi và câu không hiểu
const e = await chat({ message: 'xin chào' });
check('chào hỏi', /Chào bạn/.test(e.data.reply) && !e.data.suggestHandoff, e.data.reply);
const f = await chat({ message: 'thời tiết hôm nay ra sao' });
check('câu ngoài phạm vi → gợi ý gặp nhân viên', f.data.suggestHandoff === true, JSON.stringify(f.data));

// 4. Kiểm tra dữ liệu vào
check('tin nhắn rỗng → 400', (await chat({ message: '' })).status === 400);
check('tin nhắn quá 500 ký tự → 400', (await chat({ message: 'a'.repeat(501) })).status === 400);
check('sessionId sai dạng → 400', (await chat({ sessionId: 'abc', message: 'xin chào' })).status === 400);
const g = await chat({ sessionId: '00000000-0000-4000-8000-000000000000', message: 'xin chào' });
check('sessionId không tồn tại → tạo cuộc mới', g.status === 201 && g.data.sessionId !== '00000000-0000-4000-8000-000000000000', JSON.stringify(g));

// 5. Giới hạn độ dài cuộc trò chuyện: 60 tin (30 lượt hỏi-đáp)
const s = (await chat({ message: 'xin chào' })).data.sessionId;
let last;
for (let i = 0; i < 29; i++) last = await chat({ sessionId: s, message: 'xin chào' });
check('lượt hỏi thứ 30 vẫn được', last.status === 201, last.status);
last = await chat({ sessionId: s, message: 'xin chào' });
check('lượt thứ 31 → 429 RATE_LIMITED', last.status === 429 && last.data.code === 'RATE_LIMITED', JSON.stringify(last));

console.log(`\nKết quả: ${ok} đạt, ${bad} sai`);
process.exit(bad ? 1 : 0);
