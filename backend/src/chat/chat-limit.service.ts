import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../redis/redis.service';

const DAY_SECONDS = 86_400;

/** Đọc số nguyên không âm từ biến môi trường; để trống hoặc sai thì dùng mặc định */
export function readLimit(value: unknown, fallback: number): number {
  const n = Number(value);
  return value === undefined || value === null || String(value).trim() === '' || !Number.isInteger(n) || n < 0 ? fallback : n;
}

/**
 * Giới hạn chi phí API của chatbot theo ngày (giờ Việt Nam), đếm trong Redis:
 * - mỗi người (tài khoản, hoặc IP nếu chưa đăng nhập) chỉ được mô hình AI trả lời một số tin nhất định;
 * - cả hệ thống có một hạn mức token chung.
 * Hết hạn mức thì chatbot không báo lỗi mà trả lời bằng chế độ dự phòng theo từ khóa.
 */
@Injectable()
export class ChatLimitService {
  private readonly logger = new Logger(ChatLimitService.name);
  private readonly perPerson: number;
  private readonly dailyTokens: number;

  constructor(
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    this.perPerson = readLimit(config.get('CHAT_AI_MESSAGES_PER_DAY'), 30);
    this.dailyTokens = readLimit(config.get('CHAT_AI_TOKENS_PER_DAY'), 500_000);
  }

  private day() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  }

  /** Xin 1 lượt trả lời bằng AI. false = hết hạn mức (hoặc Redis lỗi: không đếm được thì không gọi API trả phí) */
  async takeAiTurn(person: string): Promise<boolean> {
    try {
      const day = this.day();
      const used = Number((await this.redis.client.get(`chat:tokens:${day}`)) ?? 0);
      if (used >= this.dailyTokens) {
        this.logger.warn(`Chatbot đã dùng ${used}/${this.dailyTokens} token hôm nay, chuyển sang chế độ dự phòng`);
        return false;
      }
      return (await this.add(`chat:turns:${day}:${person}`, 1)) <= this.perPerson;
    } catch (e) {
      this.logger.error(`Không kiểm tra được hạn mức chatbot: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  }

  /** Cộng số token của một lần gọi mô hình */
  async addTokens(tokens: number): Promise<void> {
    try {
      await this.add(`chat:tokens:${this.day()}`, Math.max(0, Math.round(tokens)));
    } catch (e) {
      this.logger.error(`Không ghi được số token chatbot: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async add(key: string, n: number): Promise<number> {
    const total = await this.redis.client.incrby(key, n);
    if (total === n) await this.redis.client.expire(key, 2 * DAY_SECONDS);
    return total;
  }
}
