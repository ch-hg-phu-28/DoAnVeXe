import { validateEnv } from './env.validation';

const long = 'a1'.repeat(16);
const env = (r = {}) => ({ DATABASE_URL: 'x', REDIS_URL: 'x', JWT_SECRET: long, PAYMENT_SECRET: long, CHATBOT_TOOL_KEY: long, ...r });

describe('Kiểm tra biến môi trường', () => {
  it('thiếu biến bắt buộc thì dừng', () => {
    expect(() => validateEnv(env({ JWT_SECRET: '' }))).toThrow('JWT_SECRET');
  });

  it('máy dev dùng được khóa mẫu và cổng giả lập', () => {
    expect(() => validateEnv(env({ JWT_SECRET: 'doi-thanh-chuoi-bi-mat' }))).not.toThrow();
  });

  it('chạy thật: từ chối khóa mẫu, khóa ngắn', () => {
    const prod = { NODE_ENV: 'production', ALLOW_MOCK_PAYMENT: 'true' };
    expect(() => validateEnv(env({ ...prod, JWT_SECRET: 'doi-thanh-chuoi-bi-mat' }))).toThrow('JWT_SECRET');
    expect(() => validateEnv(env({ ...prod, PAYMENT_SECRET: 'ngan' }))).toThrow('PAYMENT_SECRET');
    expect(() => validateEnv(env(prod))).not.toThrow();
  });

  it('chạy thật: cổng thanh toán giả lập phải được cho phép rõ ràng', () => {
    expect(() => validateEnv(env({ NODE_ENV: 'production' }))).toThrow('ALLOW_MOCK_PAYMENT');
  });
});
