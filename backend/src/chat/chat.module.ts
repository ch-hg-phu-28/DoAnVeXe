import Anthropic from '@anthropic-ai/sdk';
import { Body, Controller, Injectable, Logger, Module, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogService } from '../catalog/catalog.service';
import { AuthUser, CurrentUser, Public } from '../common/decorators/auth.decorators';
import { AppException, ErrorCode } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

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

const MAX_MESSAGES_PER_SESSION = 60;
const MODEL = 'claude-opus-5-5';
const SEARCH_PAGE = '/tim-chuyen';

// ---------- Tiện ích tiếng Việt ----------
const strip = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

/** Từ thông dụng, không mang chủ đề (đã bỏ dấu) – bỏ qua khi so từ khóa chính sách */
const STOPWORDS = new Set(
  'co khong duoc cho minh toi ban hoi the nao nay hom la va cua voi mot nhu gi sao oi nhe nha giup xin vay thi de can muon biet em anh chi ah a o di khi nao bao nhieu roi chua dang se da'.split(' '),
);

export const vnToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
const fmtTime = (d: Date | string) =>
  new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(d));
const fmtDay = (ymd: string) =>
  new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(`${ymd}T00:00:00Z`));

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly client: Anthropic | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    config: ConfigService,
  ) {
    // Chỉ bật chế độ AI khi có khóa API; không có thì dùng chế độ dự phòng theo từ khóa.
    const apiKey = config.get<string>('ANTHROPIC_API_KEY');
    this.client = apiKey ? new Anthropic({ apiKey }) : null;
  }

  async chat(dto: ChatDto, user?: AuthUser): Promise<ChatReply> {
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
      result = this.client ? await this.aiReply(this.client, dto.message, history.reverse()) : await this.ruleReply(dto.message);
    } catch (e) {
      // Hết hạn mức, mất mạng, khóa sai… → vẫn trả lời bằng chế độ dự phòng
      this.logger.warn(`Chatbot AI lỗi, chuyển sang chế độ dự phòng: ${e instanceof Error ? e.message : e}`);
      result = await this.ruleReply(dto.message);
    }
    await this.prisma.chatMessage.create({ data: { sessionId: s.id, role: 'assistant', content: result.reply } });
    return { sessionId: s.id, ...result };
  }

  // ---------------- Chế độ dự phòng (không cần mô hình) ----------------

  async ruleReply(message: string): Promise<Answer> {
    const t = strip(message);
    const base = { trips: [] as TripCard[], mode: 'rule' as const, link: null, suggestHandoff: false };

    // 1. Chính sách: chọn tài liệu trùng nhiều từ có nghĩa nhất (bỏ từ thông dụng), phải trùng ít nhất 2 từ
    const docs = await this.prisma.kbDocument.findMany({ orderBy: { id: 'asc' } });
    const words = [...new Set(t.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOPWORDS.has(w)))];
    const best = docs
      .map((d) => {
        const title = ` ${strip(d.title).replace(/[^a-z0-9 ]/g, ' ')} `;
        const body = ` ${strip(d.content).replace(/[^a-z0-9 ]/g, ' ')} `;
        const inTitle = words.filter((w) => title.includes(` ${w} `)).length;
        const inBody = words.filter((w) => !title.includes(` ${w} `) && body.includes(` ${w} `)).length;
        return { d, matched: inTitle + inBody, score: inTitle * 2 + inBody };
      })
      .sort((a, b) => b.score - a.score)[0];
    if (best && best.matched >= 2 && best.score >= 3) return { ...base, reply: `${best.d.title}: ${best.d.content}` };

    // 2. Hỏi về chuyến, giờ chạy, giá vé: chế độ dự phòng không tự trả lời số liệu, chỉ gợi ý mở trang tìm chuyến
    if (/\b(chuyen|xe|ve|gio|gia|con cho|con ghe|di)\b/.test(t)) {
      return {
        ...base,
        link: SEARCH_PAGE,
        reply: 'Hiện trợ lý đang ở chế độ đơn giản nên chưa tra được chuyến trong khung chat. Bạn mở trang Tìm chuyến, chọn điểm đi, điểm đến và ngày để xem giờ chạy, giá vé và số chỗ còn trống nhé.',
      };
    }

    if (/\b(chao|hello|hi|xin chao)\b/.test(t)) {
      return { ...base, reply: 'Chào bạn! Mình trả lời được về chính sách hủy vé, giữ ghế, hành lý. Muốn xem chuyến thì bạn mở trang Tìm chuyến nhé.', link: SEARCH_PAGE };
    }
    return {
      ...base,
      suggestHandoff: true,
      reply: 'Xin lỗi, mình chưa hiểu câu hỏi này. Bạn thử hỏi về chính sách hủy vé, hành lý, hoặc bấm "Gặp nhân viên" để được hỗ trợ trực tiếp.',
    };
  }

  // ---------------- Chế độ AI: mô hình gọi công cụ tra cứu thật ----------------

  private readonly tools: Anthropic.Beta.Messages.BetaTool[] = [
    {
      name: 'search_trips',
      description: 'Tìm chuyến xe còn chỗ theo điểm đi, điểm đến và ngày (giờ Việt Nam). Dùng cho MỌI câu hỏi về giờ chạy, giá vé, số chỗ trống.',
      strict: true,
      input_schema: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'Thành phố đi, viết như trong dữ liệu, ví dụ "TP. Hồ Chí Minh"' },
          to: { type: 'string', description: 'Thành phố đến, ví dụ "Đà Lạt"' },
          date: { type: 'string', description: 'Ngày đi YYYY-MM-DD' },
          hourFrom: { type: ['integer', 'null'], description: 'Giờ khởi hành sớm nhất 0–23, null nếu không lọc' },
          hourTo: { type: ['integer', 'null'], description: 'Giờ khởi hành muộn nhất 0–23, null nếu không lọc' },
        },
        required: ['from', 'to', 'date', 'hourFrom', 'hourTo'],
        additionalProperties: false,
      },
    },
  ];

  /** Cùng cách lọc với GET /api/tools/trips: chỉ chuyến còn ghế */
  private async searchAvailable(q: { from: string; to: string; date: string; hourFrom?: number; hourTo?: number }) {
    return (await this.catalog.searchTrips(q)).filter((x) => x.availableSeats > 0);
  }

  private async runTool(name: string, input: Record<string, unknown>, trips: TripCard[]): Promise<string> {
    if (name === 'search_trips') {
      const q = input as { from: string; to: string; date: string; hourFrom: number | null; hourTo: number | null };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(q.date))) return 'Lỗi: ngày phải có dạng YYYY-MM-DD';
      const found = await this.searchAvailable({ from: q.from, to: q.to, date: q.date, hourFrom: q.hourFrom ?? undefined, hourTo: q.hourTo ?? undefined });
      trips.splice(0, trips.length, ...found.slice(0, 5));
      if (!found.length) return 'Không có chuyến nào còn chỗ.';
      return JSON.stringify(
        found.slice(0, 8).map((x) => ({ gioDi: fmtTime(x.departAt), gioDen: fmtTime(x.arriveAt), tuyen: `${x.originCity} → ${x.destinationCity}`, nhaXe: x.operatorName, loaiXe: x.busType, gia: x.basePrice, conCho: x.availableSeats })),
      );
    }
    return `Lỗi: không có công cụ ${name}`;
  }

  private systemPrompt() {
    const today = vnToday();
    return `Bạn là trợ lý đặt vé của website Đặt vé xe. Trả lời bằng tiếng Việt, ngắn gọn, thân thiện.
Hôm nay là ${fmtDay(today)} (${today}), giờ Việt Nam.
Quy tắc bắt buộc:
- Mọi thông tin về chuyến xe, giờ chạy, giá vé, số chỗ phải lấy từ công cụ search_trips. Tuyệt đối không tự đoán hoặc bịa số liệu; công cụ không trả về thì nói là không có.
- Tên thành phố: "Sài Gòn", "SG", "TP.HCM" đều là "TP. Hồ Chí Minh".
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

  /** F21: hỏi chatbot. Giới hạn 20 tin nhắn/phút mỗi IP. */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  send(@Body() dto: ChatDto, @CurrentUser() user?: AuthUser) {
    return this.chat.chat(dto, user);
  }
}

@Module({ imports: [CatalogModule], controllers: [ChatController], providers: [ChatService] })
export class ChatModule {}
