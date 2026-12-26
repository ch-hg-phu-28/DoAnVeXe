import { ConfigService } from '@nestjs/config';
import { RedisService } from '../redis/redis.service';
import { ChatLimitService, readLimit } from './chat-limit.service';

function make(env: Record<string, string>, broken = false) {
  const store = new Map<string, number>();
  const client = {
    get: async (k: string) => {
      if (broken) throw new Error('mất kết nối');
      return store.has(k) ? String(store.get(k)) : null;
    },
    incrby: async (k: string, n: number) => {
      store.set(k, (store.get(k) ?? 0) + n);
      return store.get(k);
    },
    expire: async () => 1,
  };
  return new ChatLimitService({ client } as unknown as RedisService, new ConfigService(env));
}

describe('Giới hạn chi phí chatbot (F21)', () => {
  it('mỗi người chỉ được số lượt AI đã đặt, người khác không bị ảnh hưởng', async () => {
    const s = make({ CHAT_AI_MESSAGES_PER_DAY: '2' });
    expect([await s.takeAiTurn('u:1'), await s.takeAiTurn('u:1'), await s.takeAiTurn('u:1')]).toEqual([true, true, false]);
    expect(await s.takeAiTurn('u:2')).toBe(true);
  });

  it('hết hạn mức token chung thì mọi người đều chuyển sang dự phòng', async () => {
    const s = make({ CHAT_AI_TOKENS_PER_DAY: '1000' });
    await s.addTokens(999);
    expect(await s.takeAiTurn('u:1')).toBe(true);
    await s.addTokens(1);
    expect(await s.takeAiTurn('u:2')).toBe(false);
  });

  it('Redis lỗi thì không gọi API trả phí', async () => expect(await make({}, true).takeAiTurn('u:1')).toBe(false));

  it.each([
    [undefined, 30],
    ['', 30],
    ['abc', 30],
    ['-1', 30],
    ['0', 0],
    ['12', 12],
  ])('đọc biến môi trường %p → %p', (v, want) => expect(readLimit(v, 30)).toBe(want));
});
