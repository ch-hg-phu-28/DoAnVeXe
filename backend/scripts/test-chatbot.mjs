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

// 2. Tìm chuyến trong khung chat (chế độ dự phòng): tên thành phố có/không dấu, viết tắt, ngày tương đối
const vnDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(d));
const vnHour = (d) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(d));
const tomorrow = vnDate(Date.now() + 86_400_000);
const routeOf = (r) => [...new Set(r.data.trips.map((x) => `${x.originCity} → ${x.destinationCity}`))];

const d = await chat({ message: 'mai có xe Sài Gòn đi Đà Lạt không?' });
check('Sài Gòn → Đà Lạt ngày mai: có chuyến', d.data.trips?.length === 3, JSON.stringify(d.data));
check('đúng tuyến TP. Hồ Chí Minh → Đà Lạt', JSON.stringify(routeOf(d)) === JSON.stringify(['TP. Hồ Chí Minh → Đà Lạt']), routeOf(d));
check('đúng ngày mai (giờ Việt Nam)', d.data.trips.every((x) => vnDate(x.departAt) === tomorrow), d.data.trips.map((x) => x.departAt));
check('giờ, giá trong câu trả lời lấy từ dữ liệu', /07:00/.test(d.data.reply) && /300\.000đ/.test(d.data.reply), d.data.reply);

const e1 = await chat({ message: 'mai co xe sg di da lat buoi toi khong' });
check('không dấu + viết tắt "sg" + buổi tối → 1 chuyến 22h', e1.data.trips?.length === 1 && vnHour(e1.data.trips[0].departAt) === '22', JSON.stringify(e1.data.trips));
const e2 = await chat({ message: 'tôi muốn đi Cần Thơ ngày mai' });
check('chỉ nói nơi đến → tìm từ mọi điểm đi; "tôi" không bị hiểu là buổi tối', e2.data.trips?.length === 3 && JSON.stringify(routeOf(e2)) === JSON.stringify(['TP. Hồ Chí Minh → Cần Thơ']), JSON.stringify(e2.data));
const e3 = await chat({ message: 'mai về tây đô' });
check('tên gọi khác "tây đô" = Cần Thơ', e3.data.trips?.length === 3, e3.data.reply);
const e4 = await chat({ message: 'chủ nhật tuần sau có xe hcm đi đà lạt không' });
check('"chủ nhật tuần sau" (ngoài 7 ngày có chuyến) → báo không có, gợi ý trang tìm chuyến', e4.data.trips?.length === 0 && /không có chuyến/.test(e4.data.reply) && e4.data.link === '/tim-chuyen', e4.data.reply);
const e5 = await chat({ message: 'mai có xe đi Vũng Tàu không' });
check('thành phố chưa có tuyến (Vũng Tàu) → không bịa chuyến', e5.data.trips?.length === 0 && /Vũng Tàu/.test(e5.data.reply), e5.data.reply);
const e6 = await chat({ message: 'còn chuyến nào không, giá bao nhiêu?' });
check('hỏi chuyến không nói nơi đến → hỏi lại + gợi ý /tim-chuyen, không tự đưa số', e6.data.link === '/tim-chuyen' && !/\d+\.\d{3}\s?đ|\d{1,2}:\d{2}/.test(e6.data.reply), e6.data.reply);
const e7 = await chat({ message: 'hủy vé đi Đà Lạt thì mất phí bao nhiêu' });
check('câu hỏi hủy vé có tên thành phố vẫn trả lời chính sách', /24 giờ/.test(e7.data.reply), e7.data.reply);

// 2b. Tra vé: tạo một đơn thử (đăng ký khách mới, giữ ghế, tạo đơn) rồi hỏi chatbot
async function call(method, path, body, token) {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
  return (await r.json().catch(() => ({}))).data;
}
const token = (await call('POST', '/auth/register', { fullName: 'Khách Thử Chatbot', email: `chat-${Date.now()}@example.com`, phone: '0911000003', password: 'Matkhau@123' })).accessToken;
const trip = d.data.trips[0];
const stops = (await call('GET', `/trips/${trip.id}`)).route.stops;
const seatId = (await call('GET', `/trips/${trip.id}/seats`)).seats.find((x) => x.status === 'AVAILABLE').seatId;
await call('POST', `/trips/${trip.id}/holds`, { seatIds: [seatId] }, token);
const phone = '0944' + String(Date.now()).slice(-6);
const booking = await call('POST', '/bookings', { tripId: trip.id, seatIds: [seatId], pickupStopId: stops[0].id, dropoffStopId: stops.at(-1).id, contactName: 'Khách Thử Chatbot', contactPhone: phone, contactEmail: 'chat@example.com' }, token);
check('tạo được đơn thử để tra', /^VE[A-Z0-9]{8}$/.test(booking?.code ?? ''), JSON.stringify(booking));

const t1 = await chat({ message: `tra giúp vé ${booking.code.toLowerCase()} số ${phone}` });
check('tra vé đúng mã + SĐT (mã viết thường) → tình trạng và chuyến', t1.data.reply.includes(booking.code) && /Chờ thanh toán/.test(t1.data.reply) && /Đà Lạt/.test(t1.data.reply), t1.data.reply);
const t2 = await chat({ message: `vé ${booking.code} của tôi sao rồi` });
check('chỉ có mã vé → hỏi thêm SĐT, không lộ thông tin', /số điện thoại/.test(t2.data.reply) && !/Đà Lạt/.test(t2.data.reply), t2.data.reply);
const t3 = await chat({ message: `vé ${booking.code} sđt 0900000000` });
check('sai SĐT → không tìm thấy, không lộ thông tin', /không tìm thấy/.test(t3.data.reply) && !/Đà Lạt/.test(t3.data.reply), t3.data.reply);
await call('POST', `/bookings/${booking.code}/cancel`, {}, token);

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
