import Anthropic from '@anthropic-ai/sdk';
import { Body, Controller, Injectable, Ip, Logger, Module, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { BookingModule } from '../booking/booking.module';
import { BookingService } from '../booking/booking.service';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogService } from '../catalog/catalog.service';
import { CITY_LABEL, findCitiesInText, resolveCities } from '../common/cities';
import { AuthUser, CurrentUser, Public } from '../common/decorators/auth.decorators';
import { AppException, ErrorCode } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { ChatLimitService } from './chat-limit.service';

export class ChatDto {
  /** Mã cuộc trò chuyện trả về ở lần hỏi trước; bỏ trống để bắt đầu cuộc mới */
  @IsOptional() @IsUUID() sessionId?: string;
  @IsString() @Length(1, 500) message: string;
}

type TripCard = Awaited<ReturnType<CatalogService['searchTrips']>>[number];
export interface ChatReply {
  sessionId: string;
  reply: string;
  /** Chuyến tìm được (để giao diện vẽ thẻ chuyến), lấy từ CSDL chứ không do mô hình viết */
  trips: TripCard[];
  /** 'ai' = mô hình trả lời; 'rule' = chế độ dự phòng theo từ khóa */
  mode: 'ai' | 'rule';
  /** Đường dẫn gợi ý mở (ví dụ trang tìm chuyến), null nếu không có */
  link: string | null;
  suggestHandoff: boolean;
}
type Answer = Omit<ChatReply, 'sessionId'>;
type Hours = { hourFrom?: number; hourTo?: number };

const MAX_MESSAGES_PER_SESSION = 60;
const MODEL = 'claude-opus-5-5';
const SEARCH_PAGE = '/tim-chuyen';
const STATUS: Record<string, string> = {
  PAID: 'Đã thanh toán',
  PENDING_PAYMENT: 'Chờ thanh toán',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn thanh toán',
  NEEDS_REFUND: 'Chờ hoàn tiền',
};

// ---------- Tiện ích tiếng Việt ----------
const strip = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

/** Có đúng từ/cụm từ này (giữ dấu) trong câu không – "mốt" khác "một", "tối" khác "tôi" */
const hasWord = (lower: string, w: string) => new RegExp(`(^|[^\\p{L}])${w}([^\\p{L}]|$)`, 'u').test(lower);

/** Từ thông dụng, không mang chủ đề (đã bỏ dấu) – bỏ qua khi so từ khóa chính sách */
const STOPWORDS = new Set(
  'co khong duoc cho minh toi ban hoi the nao nay hom la va cua voi mot nhu gi sao oi nhe nha giup xin vay thi de can muon biet em anh chi ah a o di khi nao bao nhieu roi chua dang se da'.split(' '),
);

export const vnToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const fmtTime = (d: Date | string) =>
  new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(d));
const fmtDate = (d: Date | string) => new Date(d).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const fmtDay = (ymd: string) =>
  new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(`${ymd}T00:00:00Z`));
const money = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

/**
 * Ngày đi theo cách nói thường ngày (giờ Việt Nam), trả về YYYY-MM-DD hoặc null nếu câu không nói ngày.
 * Hiểu: hôm nay/tối nay, mai, mốt/ngày kia, thứ 2..thứ 7, chủ nhật (gần nhất, kể cả hôm nay),
 * "thứ 6 tuần sau" (thứ 6 của tuần bắt đầu từ thứ 2 tới), dd/mm hoặc dd/mm/yyyy (dd/mm đã qua thì hiểu là năm sau).
 */
export function parseDate(text: string, today = vnToday()): string | null {
  const lower = text.toLowerCase();
  const t = strip(text);
  const dm = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/);
  if (dm) {
    const [d, m] = [Number(dm[1]), Number(dm[2])];
    const real = (y: string | number) => {
      const ymd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const date = new Date(`${ymd}T00:00:00Z`);
      return !isNaN(+date) && date.toISOString().startsWith(ymd) ? ymd : null; // loại 31/2, 40/13…
    };
    if (dm[3]) return real(dm[3]);
    const year = Number(today.slice(0, 4));
    const ymd = real(year);
    return ymd && ymd >= today ? ymd : real(year + 1);
  }
  if (/\b(ngay kia|ngay mot)\b/.test(t) || hasWord(lower, 'mốt')) return addDays(today, 2);
  if (hasWord(lower, 'mai') || /\bngay mai\b/.test(t)) return addDays(today, 1);
  if (/\b(hom nay|toi nay|chieu nay|sang nay|trua nay|dem nay|bay gio)\b/.test(t)) return today;
  const weekday = t.match(/\b(thu (hai|ba|tu|nam|sau|bay)|thu ([2-7])|chu nhat|cn)\b/);
  if (weekday) {
    const words: Record<string, number> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6 };
    const target = weekday[1] === 'chu nhat' || weekday[1] === 'cn' ? 0 : weekday[2] ? words[weekday[2]] : Number(weekday[3]) - 1; // 0 = CN
    const now = new Date(`${today}T00:00:00Z`).getUTCDay();
    if (/\btuan (sau|toi)\b/.test(t)) {
      const nextMonday = addDays(today, 7 - ((now + 6) % 7));
      return addDays(nextMonday, (target + 6) % 7);
    }
    return addDays(today, (target - now + 7) % 7);
  }
  return null;
}

/** Khung giờ: sáng, trưa, chiều, tối/đêm. "tôi" (ngôi thứ nhất) không phải "tối". */
export function parseHours(text: string): Hours {
  const lower = text.toLowerCase();
  const t = strip(text);
  if (hasWord(lower, 'sáng') || /\b(buoi sang|sang nay|sang mai)\b/.test(t)) return { hourFrom: 4, hourTo: 10 };
  if (hasWord(lower, 'trưa') || /\b(buoi trua|trua nay|trua mai)\b/.test(t)) return { hourFrom: 11, hourTo: 12 };
  if (hasWord(lower, 'chiều') || /\b(buoi chieu|chieu nay|chieu mai)\b/.test(t)) return { hourFrom: 13, hourTo: 17 };
  if (hasWord(lower, 'tối') || hasWord(lower, 'đêm') || /\b(buoi toi|toi nay|toi mai|ban dem|dem nay)\b/.test(t)) return { hourFrom: 18, hourTo: 23 };
  return {};
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly client: Anthropic | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly booking: BookingService,
    private readonly limit: ChatLimitService,
    config: ConfigService,
  ) {
    // Chỉ bật chế độ AI khi có khóa API; không có thì dùng chế độ dự phòng theo từ khóa.
    const apiKey = config.get<string>('ANTHROPIC_API_KEY');
    this.client = apiKey ? new Anthropic({ apiKey }) : null;
  }

  async chat(dto: ChatDto, user?: AuthUser, ip = ''): Promise<ChatReply> {
    const count = { include: { _count: { select: { messages: true } } } } as const;
    const found = dto.sessionId ? await this.prisma.chatSession.findUnique({ where: { id: dto.sessionId }, ...count }) : null;
    const s = found ?? (await this.prisma.chatSession.create({ data: { userId: user?.id }, ...count }));
    if (s._count.messages >= MAX_MESSAGES_PER_SESSION) {
      throw new AppException(ErrorCode.RATE_LIMITED, 'Cuộc trò chuyện đã quá dài, vui lòng bắt đầu cuộc mới hoặc gặp nhân viên', 429);
    }
    const history = await this.prisma.chatMessage.findMany({ where: { sessionId: s.id }, orderBy: { id: 'desc' }, take: 10 });
    await this.prisma.chatMessage.create({ data: { sessionId: s.id, role: 'user', content: dto.message } });

    let result: Answer;
    try {
      // Hết hạn mức AI trong ngày thì trả lời bằng chế độ dự phòng, khách vẫn hỏi được
      const useAi = this.client && (await this.limit.takeAiTurn(user ? `u:${user.id}` : `ip:${ip}`));
      result = this.client && useAi ? await this.aiReply(this.client, dto.message, history.reverse()) : await this.ruleReply(dto.message);
    } catch (e) {
      // Hết hạn mức, mất mạng, khóa sai… → vẫn trả lời bằng chế độ dự phòng
      this.logger.warn(`Chatbot AI lỗi, chuyển sang chế độ dự phòng: ${e instanceof Error ? e.message : e}`);
      result = await this.ruleReply(dto.message);
    }
    await this.prisma.chatMessage.create({ data: { sessionId: s.id, role: 'assistant', content: result.reply } });
    return { sessionId: s.id, ...result };
  }

  // ---------------- Truy vấn dùng chung cho cả hai chế độ ----------------

  /**
   * Tìm chuyến còn ghế, chữ khách gõ ("sg", "Sài Gòn", "da lat") được đổi ra tên thành phố có thật trong dữ liệu
   * trước khi gọi CatalogService.searchTrips (cách lọc giống GET /api/tools/trips). Điểm đi để trống = mọi điểm đi.
   */
  async findTrips(fromText: string, toText: string, date: string, hours: Hours = {}): Promise<TripCard[]> {
    const routes = await this.prisma.route.findMany({ where: { isActive: true }, select: { originCity: true, destinationCity: true } });
    const froms = fromText.trim() ? resolveCities(fromText, [...new Set(routes.map((r) => r.originCity))]) : [''];
    const tos = toText.trim() ? resolveCities(toText, [...new Set(routes.map((r) => r.destinationCity))]) : [''];
    const lists = await Promise.all(froms.flatMap((from) => tos.map((to) => this.catalog.searchTrips({ from, to, date, ...hours }))));
    const byId = new Map(lists.flat().filter((x) => x.availableSeats > 0).map((x) => [x.id, x]));
    return [...byId.values()].sort((a, b) => +new Date(a.departAt) - +new Date(b.departAt));
  }

  private async policies() {
    return this.prisma.kbDocument.findMany({ orderBy: { id: 'asc' } });
  }

  // ---------------- Chế độ dự phòng (không cần mô hình) ----------------

  async ruleReply(message: string): Promise<Answer> {
    const t = strip(message);
    const base = { trips: [] as TripCard[], mode: 'rule' as const, link: null, suggestHandoff: false };

    // 1. Tra vé: có mã vé + số điện thoại
    const code = message.toUpperCase().match(/\bVE[A-Z0-9]{8}\b/)?.[0];
    const phone = message.match(/\b0\d{9}\b/)?.[0];
    if (code) {
      if (!phone) return { ...base, reply: `Để tra vé ${code}, bạn gửi thêm số điện thoại đã dùng khi đặt vé nhé.` };
      try {
        const b = await this.booking.lookup(code, phone);
        return {
          ...base,
          reply: `Vé ${b.code}: ${STATUS[b.status] ?? b.status}.\nChuyến ${b.trip.originCity} → ${b.trip.destinationCity}, khởi hành ${fmtTime(b.trip.departAt)} ngày ${fmtDate(b.trip.departAt)}.\nGhế: ${b.seats.map((x) => x.code).join(', ')}. Điểm đón: ${b.pickupStop.name}.`,
        };
      } catch {
        return { ...base, reply: 'Mình không tìm thấy vé với mã và số điện thoại này. Bạn kiểm tra lại giúp mình nhé.' };
      }
    }

    // 2. Tìm chuyến: có nhắc tên thành phố và không phải câu hỏi hủy/đổi/hành lý
    const cities = findCitiesInText(message);
    if (cities.length && !/\b(huy|hoan|doi ve|hanh ly|giu ghe)\b/.test(t)) {
      // Chỉ nói một nơi: coi là nơi đến, tìm từ mọi điểm đi
      const [from, to] = cities.length >= 2 ? [cities[0], cities[1]] : ['', cities[0]];
      if (from === to) return { ...base, reply: 'Bạn muốn đi từ đâu đến đâu? Ví dụ: "mai có xe Sài Gòn đi Đà Lạt buổi tối không?"' };
      const date = parseDate(message) ?? vnToday();
      const hours = parseHours(message);
      const trips = await this.findTrips(from, to, date, hours);
      const route = from ? `${CITY_LABEL[from] ?? from} → ${CITY_LABEL[to] ?? to}` : `đi ${CITY_LABEL[to] ?? to}`;
      const when = `${fmtDay(date)}${hours.hourFrom !== undefined ? ` (${hours.hourFrom}h–${hours.hourTo! + 1}h)` : ''}`;
      if (!trips.length) {
        return { ...base, link: SEARCH_PAGE, reply: `Hiện không có chuyến ${route} còn chỗ vào ${when}. Bạn thử ngày khác hoặc khung giờ khác nhé.` };
      }
      const lines = trips.slice(0, 5).map((x) => `• ${fmtTime(x.departAt)} ${x.originCity} → ${x.destinationCity}, ${x.busType}, ${money(x.basePrice)}, còn ${x.availableSeats} chỗ`);
      return {
        ...base,
        trips: trips.slice(0, 5),
        reply: `Có ${trips.length} chuyến ${route} còn chỗ vào ${when}:\n${lines.join('\n')}\nBấm "Chọn ghế" ở chuyến bạn muốn nhé.`,
      };
    }

    // 3. Chính sách: chọn tài liệu trùng nhiều từ có nghĩa nhất (bỏ từ thông dụng), phải trùng ít nhất 2 từ
    const words = [...new Set(t.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOPWORDS.has(w)))];
    const best = (await this.policies())
      .map((d) => {
        const title = ` ${strip(d.title).replace(/[^a-z0-9 ]/g, ' ')} `;
        const body = ` ${strip(d.content).replace(/[^a-z0-9 ]/g, ' ')} `;
        const inTitle = words.filter((w) => title.includes(` ${w} `)).length;
        const inBody = words.filter((w) => !title.includes(` ${w} `) && body.includes(` ${w} `)).length;
        return { d, matched: inTitle + inBody, score: inTitle * 2 + inBody };
      })
      .sort((a, b) => b.score - a.score)[0];
    if (best && best.matched >= 2 && best.score >= 3) return { ...base, reply: `${best.d.title}: ${best.d.content}` };

    // 4. Hỏi chuyến nhưng không nhận ra thành phố: không tự nói số liệu, gợi ý mở trang tìm chuyến
    if (/\b(chuyen|xe|ve|gio|gia|con cho|con ghe|di)\b/.test(t)) {
      return {
        ...base,
        link: SEARCH_PAGE,
        reply: 'Bạn cho mình biết đi từ đâu đến đâu và ngày nào nhé (ví dụ "mai có xe Sài Gòn đi Đà Lạt không?"), hoặc mở trang Tìm chuyến để chọn.',
      };
    }

    if (/\b(chao|hello|hi|xin chao)\b/.test(t)) {
      return { ...base, reply: 'Chào bạn! Mình có thể tìm chuyến còn chỗ, tra vé (gửi mã vé + số điện thoại) và trả lời về chính sách hủy vé, giữ ghế, hành lý.' };
    }
    return {
      ...base,
      suggestHandoff: true,
      reply: 'Xin lỗi, mình chưa hiểu câu hỏi này. Bạn thử hỏi kiểu "mai có xe Sài Gòn đi Đà Lạt tối không?", hoặc bấm "Gặp nhân viên" để được hỗ trợ trực tiếp.',
    };
  }

  // ---------------- Chế độ AI: mô hình gọi công cụ tra cứu thật ----------------

  private readonly tools: Anthropic.Beta.Messages.BetaTool[] = [
    {
      name: 'search_trips',
      description:
        'Tìm chuyến xe còn chỗ theo điểm đi, điểm đến và ngày (giờ Việt Nam). Dùng cho MỌI câu hỏi về giờ chạy, giá vé, số chỗ trống. Tên thành phố viết thế nào cũng được (có/không dấu, viết tắt như sg, hcm, vt, hp).',
      strict: true,
      input_schema: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'Thành phố đi; để chuỗi rỗng nếu khách chỉ nói nơi đến (tìm từ mọi điểm đi)' },
          to: { type: 'string', description: 'Thành phố đến, ví dụ "Đà Lạt"' },
          date: { type: 'string', description: 'Ngày đi YYYY-MM-DD, tự đổi "mai", "thứ 6 tuần sau"… theo ngày hôm nay' },
          hourFrom: { type: ['integer', 'null'], description: 'Giờ khởi hành sớm nhất 0–23, null nếu không lọc' },
          hourTo: { type: ['integer', 'null'], description: 'Giờ khởi hành muộn nhất 0–23, null nếu không lọc' },
        },
        required: ['from', 'to', 'date', 'hourFrom', 'hourTo'],
        additionalProperties: false,
      },
    },
    {
      name: 'lookup_ticket',
      description: 'Tra tình trạng vé. Chỉ gọi khi khách đã đưa CẢ mã vé (dạng VE + 8 ký tự) và số điện thoại đặt vé.',
      strict: true,
      input_schema: {
        type: 'object',
        properties: { code: { type: 'string' }, phone: { type: 'string' } },
        required: ['code', 'phone'],
        additionalProperties: false,
      },
    },
    {
      name: 'get_policies',
      description: 'Lấy toàn bộ chính sách của nhà xe do quản trị viên nhập: hủy vé, giữ ghế, hành lý, thanh toán…',
      strict: true,
      input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    },
  ];

  private async runTool(name: string, input: Record<string, unknown>, trips: TripCard[]): Promise<string> {
    if (name === 'search_trips') {
      const q = input as { from: string; to: string; date: string; hourFrom: number | null; hourTo: number | null };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(q.date))) return 'Lỗi: ngày phải có dạng YYYY-MM-DD';
      if (!String(q.to).trim()) return 'Lỗi: cần biết thành phố đến';
      const found = await this.findTrips(String(q.from), String(q.to), q.date, { hourFrom: q.hourFrom ?? undefined, hourTo: q.hourTo ?? undefined });
      trips.splice(0, trips.length, ...found.slice(0, 5));
      if (!found.length) return 'Không có chuyến nào còn chỗ.';
      return JSON.stringify(
        found.slice(0, 8).map((x) => ({ gioDi: fmtTime(x.departAt), gioDen: fmtTime(x.arriveAt), tuyen: `${x.originCity} → ${x.destinationCity}`, nhaXe: x.operatorName, loaiXe: x.busType, gia: x.basePrice, conCho: x.availableSeats })),
      );
    }
    if (name === 'lookup_ticket') {
      try {
        const b = await this.booking.lookup(String(input.code), String(input.phone));
        return JSON.stringify({
          ma: b.code,
          trangThai: STATUS[b.status] ?? b.status,
          tuyen: `${b.trip.originCity} → ${b.trip.destinationCity}`,
          khoiHanh: `${fmtTime(b.trip.departAt)} ${fmtDate(b.trip.departAt)}`,
          ghe: b.seats.map((x) => x.code),
          diemDon: b.pickupStop.name,
          diemTra: b.dropoffStop.name,
          tongTien: b.totalAmount,
        });
      } catch {
        return 'Không tìm thấy vé với mã và số điện thoại này.';
      }
    }
    if (name === 'get_policies') {
      const docs = await this.policies();
      return docs.length ? docs.map((d) => `## ${d.title}\n${d.content}`).join('\n\n') : 'Chưa có tài liệu chính sách.';
    }
    return `Lỗi: không có công cụ ${name}`;
  }

  private systemPrompt() {
    const today = vnToday();
    return `Bạn là trợ lý đặt vé của website Đặt vé xe. Trả lời bằng tiếng Việt, ngắn gọn, thân thiện.
Hôm nay là ${fmtDay(today)} (${today}), giờ Việt Nam. Tự đổi "mai", "mốt", "thứ 6 tuần sau"… ra ngày YYYY-MM-DD.
Quy tắc bắt buộc:
- Mọi thông tin về chuyến xe, giờ chạy, giá vé, số chỗ phải lấy từ công cụ search_trips. Tuyệt đối không tự đoán hoặc bịa số liệu; công cụ không trả về thì nói là không có.
- Chính sách (hủy vé, giữ ghế, hành lý, thanh toán) phải lấy từ công cụ get_policies, không tự đặt ra.
- Chỉ tra vé khi khách đưa cả mã vé và số điện thoại; không tiết lộ thông tin vé của người khác.
- Khách chỉ nói nơi đến thì tìm với điểm đi là chuỗi rỗng.
- Câu hỏi ngoài phạm vi đặt vé xe, hoặc không chắc chắn: nói rõ và gợi ý bấm nút "Gặp nhân viên".`;
  }

  private async aiReply(client: Anthropic, message: string, history: { role: string; content: string }[]): Promise<Answer> {
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
      ...history.map((h) => ({ role: h.role === 'user' ? ('user' as const) : ('assistant' as const), content: h.content })),
      { role: 'user', content: message },
    ];
    const trips: TripCard[] = [];
    const answer = (reply: string, suggestHandoff = false): Answer => ({ reply, trips, mode: 'ai', link: null, suggestHandoff });

    for (let i = 0; i < 4; i++) {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 4000,
        system: this.systemPrompt(),
        tools: this.tools,
        messages,
        output_config: { effort: 'low' },
        // Mô hình từ chối vì lý do an toàn thì máy chủ tự chạy lại bằng mô hình dự phòng
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      const u = res.usage;
      await this.limit.addTokens(u.input_tokens + u.output_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0));
      if (res.stop_reason === 'refusal') {
        return answer('Xin lỗi, mình không thể trả lời câu này. Bạn có thể bấm "Gặp nhân viên" để được hỗ trợ.', true);
      }
      const toolUses = res.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !toolUses.length) {
        const text = res.content
          .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim();
        return answer(text || 'Mình chưa có câu trả lời phù hợp.', /gặp nhân viên/i.test(text));
      }
      messages.push({ role: 'assistant', content: res.content });
      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        results.push({ type: 'tool_result', tool_use_id: tu.id, content: await this.runTool(tu.name, tu.input as Record<string, unknown>, trips) });
      }
      messages.push({ role: 'user', content: results });
    }
    return answer('Mình cần thêm thông tin để trả lời. Bạn có thể nói rõ hơn không?', true);
  }
}

@ApiTags('Chatbot')
@ApiBearerAuth()
@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  /** F21: hỏi chatbot. Giới hạn 20 tin nhắn/phút mỗi IP, 60 tin mỗi cuộc; hết hạn mức AI trong ngày thì trả lời theo từ khóa (mode = rule). */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'F21: hỏi chatbot (mode = ai hoặc rule)' })
  @Post()
  send(@Body() dto: ChatDto, @Ip() ip: string, @CurrentUser() user?: AuthUser) {
    return this.chat.chat(dto, user, ip);
  }
}

@Module({ imports: [CatalogModule, BookingModule], controllers: [ChatController], providers: [ChatService, ChatLimitService] })
export class ChatModule {}
