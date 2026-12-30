const REQUIRED = ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'PAYMENT_SECRET', 'CHATBOT_TOOL_KEY'] as const;
/** Giá trị mẫu trong .env.example */
const EXAMPLE_SECRET = 'doi-thanh-chuoi-bi-mat';

/** Dừng server ngay khi khởi động nếu thiếu biến môi trường bắt buộc. */
export function validateEnv(config: Record<string, unknown>) {
  const missing = REQUIRED.filter((k) => !config[k]);
  if (missing.length) {
    throw new Error(`Thiếu biến môi trường: ${missing.join(', ')}. Sao chép .env.example thành .env rồi điền giá trị.`);
  }
  if (config.NODE_ENV === 'production') {
    const weak = ['JWT_SECRET', 'PAYMENT_SECRET', 'CHATBOT_TOOL_KEY'].filter((k) => String(config[k]).length < 24 || config[k] === EXAMPLE_SECRET);
    if (weak.length) throw new Error(`Khi chạy thật phải đổi ${weak.join(', ')} thành chuỗi ngẫu nhiên dài ít nhất 24 ký tự.`);
    // Cổng giả lập cho ai cũng tự "trả tiền" được: chỉ bật trên bản demo khi đã cố ý cho phép
    if ((config.PAYMENT_PROVIDER ?? 'mock') === 'mock' && config.ALLOW_MOCK_PAYMENT !== 'true') {
      throw new Error('PAYMENT_PROVIDER=mock không dùng khi chạy thật. Bản demo thì đặt thêm ALLOW_MOCK_PAYMENT=true.');
    }
  }
  return config;
}
