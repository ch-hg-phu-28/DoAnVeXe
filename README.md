# DoAnVeXe – Website đặt vé xe khách liên tỉnh có chọn ghế, tích hợp Chatbot AI

- Backend: NestJS + Prisma (PostgreSQL) + Redis (giữ ghế) + Socket.IO (cập nhật ghế realtime).
- Frontend: React + Vite + Ant Design, bản đồ Leaflet/OpenStreetMap.

## Chạy trên máy dev

Cần: Node.js 22, Docker.

Cửa sổ dòng lệnh 1, chạy backend:

```bash
docker compose up -d
cd backend
cp .env.example .env
npm install
npx prisma migrate deploy
npm run db:seed
npm run start:dev
```

Cửa sổ dòng lệnh 2, chạy trang web:

```bash
cd frontend
npm install
npm run dev
```

- `npm run db:seed` nạp lại dữ liệu mẫu và **xóa dữ liệu đang có**, chỉ dùng trên máy dev.
- Backend không chạy ở cổng 3000 thì tạo `frontend/.env` với `VITE_API_URL=http://localhost:<cổng>/api`.
- Sau khi kéo code mới có migration: chạy lại `npx prisma migrate deploy` và `npx prisma generate` trong `backend`.

Nếu máy chưa có Docker Compose (`docker compose` báo "unknown command"), thay `docker compose up -d` bằng 2 lệnh:

```bash
docker run -d --name datve-pg -e POSTGRES_USER=datve -e POSTGRES_PASSWORD=datve -e POSTGRES_DB=datve -p 5432:5432 -v datve-pgdata:/var/lib/postgresql/data postgres:16
docker run -d --name datve-redis -p 6379:6379 redis:7
```

- Trang web: http://localhost:5173
- API: http://localhost:3000/api
- Tài liệu API (Swagger, thử gọi trực tiếp): http://localhost:3000/api/docs
- Kiểm tra server + database: http://localhost:3000/api/health
- Tài khoản mẫu sau khi seed: `admin@example.com`, `staff@example.com`, `khach@example.com` – mật khẩu là `SEED_PASSWORD` trong `.env`.

## Cấu trúc backend

```
backend/
├── prisma/
│   ├── schema.prisma        # Toàn bộ bảng CSDL
│   ├── migrations/          # Lịch sử thay đổi bảng (commit lên git)
│   └── seed.ts              # Dữ liệu mẫu
├── scripts/                 # Kiểm thử qua API từng chức năng, kiểm thử N người cùng giữ 1 ghế
└── src/
    ├── main.ts              # Khởi động, Swagger, validate, định dạng phản hồi
    ├── app.module.ts        # Ghép module, guard toàn cục, /api/health
    ├── common/              # Dùng chung: mã lỗi, filter, interceptor, guard, decorator
    ├── config/              # Kiểm tra biến môi trường
    ├── prisma/  redis/      # Kết nối PostgreSQL, Redis
    ├── auth/                # Đăng ký, đăng nhập, quên mật khẩu, hồ sơ, hành khách thường đi
    ├── catalog/             # Tuyến, điểm đón/trả, xe, sơ đồ ghế, chuyến, tìm chuyến
    ├── booking/             # Giữ ghế, đặt vé, vé PDF, tra cứu, hủy, đổi vé, đánh giá, quầy nhân viên
    ├── coupons/             # Mã giảm giá
    ├── payment/             # Tạo thanh toán, callback, cổng giả lập (mock)
    ├── mail/                # Mẫu email và gửi email (lưu vào bảng mail_logs)
    ├── support/             # Yêu cầu hỗ trợ, khiếu nại
    ├── chat/                # Chatbot, hạn mức AI mỗi ngày
    ├── admin/               # Thống kê, người dùng, tri thức chatbot, lịch sử chat, hộp thư thử nghiệm
    ├── realtime/            # Socket.IO namespace /seats
    └── chatbot-tools/       # API chỉ đọc: tra chuyến, tra vé, chính sách
```

## Quy ước chung (cả nhóm phải theo)

**Phản hồi API**

- Thành công: `{ "success": true, "data": ... }`
- Lỗi: `{ "success": false, "error": { "code": "SEAT_TAKEN", "message": "...", "details": ... } }`
- Frontend/chatbot xử lý theo `error.code`. Danh sách mã: `backend/src/common/errors.ts`. Ném lỗi bằng `new AppException(ErrorCode.X, 'thông báo tiếng Việt', HttpStatus.Y)`.

**Xác thực**

- Mọi API mặc định cần đăng nhập (header `Authorization: Bearer <token>`).
- API công khai thêm `@Public()`; API chỉ cho admin thêm `@Roles(Role.ADMIN)`.
- API mới thêm `@ApiOperation({ summary: '...' })` để Swagger có mô tả; ghi `[ADMIN]` hoặc `[ADMIN, STAFF]` nếu giới hạn vai trò.
- API cho chatbot gửi header `x-tool-key`.

**Database**

- Không sửa bảng bằng tay. Sửa `schema.prisma` rồi chạy `npx prisma migrate dev --name ten-thay-doi`, commit cả thư mục migration.
- Bảng/cột trong PostgreSQL dạng `snake_case`, trong code dạng `camelCase`.
- Thời gian lưu UTC, hiển thị giờ Việt Nam. Tiền là số nguyên VNĐ.
- PR có migration phải được người phụ trách database duyệt.

**Đặt tên nhánh và commit**

- Nhánh: `feature/<số-issue>-<mô-tả>`, `fix/<số-issue>-<mô-tả>`. Ví dụ `feature/12-giu-ghe`.
- Commit: `feat(booking): giữ ghế bằng Redis`, `fix(auth): ...`, `docs: ...`.

## Quy trình làm việc với Git

```bash
git switch develop
git pull
git switch -c feature/12-ten-tinh-nang
# ... code, commit ...
git fetch origin
git rebase origin/develop
git push -u origin feature/12-ten-tinh-nang
```

Mở Pull Request vào `develop`, điền mẫu PR, chờ CI xanh và 1 người duyệt → **Squash and merge**. Cuối mỗi tuần gộp `develop` vào `main` và gắn tag `v0.x`.

## Luồng đặt vé (cho frontend)

1. `GET /api/trips?from=Hồ Chí Minh&to=Đà Lạt&date=2026-12-01` – tìm chuyến
2. `GET /api/trips/:id/seats` – sơ đồ ghế (AVAILABLE / HELD / HELD_BY_ME / SOLD)
3. Socket.IO: kết nối `/seats`, `emit('join', { tripId })`, nghe `seats:update`
4. `POST /api/trips/:id/holds` `{ seatIds }` – giữ ghế (10 phút)
5. `POST /api/bookings` – tạo đơn (8 phút để thanh toán)
6. `POST /api/payments` `{ bookingCode }` → `paymentUrl` → chuyển khách sang trang thanh toán
7. Cổng thanh toán gọi `GET /api/payments/callback` → ghế chuyển SOLD, đơn PAID
8. `GET /api/bookings/me`, `POST /api/bookings/lookup`, `POST /api/bookings/:code/cancel`, `GET /api/bookings/:code/pdf`
9. Đổi vé: giữ ghế ở chuyến mới (bước 4) rồi gọi `POST /api/bookings/:code/change`

Ghế có `femaleOnly = true` chỉ dành cho hành khách nữ: gửi `passengerGenders` khi tạo đơn.

Khi `PAYMENT_PROVIDER=mock`, mở `paymentUrl` và thêm `&result=success` (hoặc `fail`) để giả lập thanh toán.

## Kiểm thử

```bash
cd backend
npm test
```

Kiểm thử qua API từng chức năng: chạy server với `DISABLE_THROTTLE=true` trên database máy dev đã seed, rồi chạy file `scripts/test-*` tương ứng, ví dụ `node scripts/test-ghe-nu-doi-ve.mjs`. Đầu mỗi file có ghi cách chạy riêng.

Kiểm thử trang quản trị tuyến, xe, chuyến, đơn vé (F25–F28): `node scripts/test-quan-tri-chuyen.mjs`.

Kiểm thử bảo mật và phân quyền: `node scripts/test-bao-mat.mjs` thử mọi API với 4 loại người dùng, token giả, dữ liệu của người khác, thanh toán giả mạo và thao tác cùng lúc. Thêm API mới thì khai quyền của API đó trong bảng `RULES` của file này.

Khi chạy với `NODE_ENV=production`, server từ chối khởi động nếu còn dùng khóa mẫu hoặc cổng thanh toán giả lập; bản demo muốn giữ cổng giả lập thì đặt `ALLOW_MOCK_PAYMENT=true`.

Kiểm thử đồng thời (server chạy với `DISABLE_THROTTLE=true`, đã seed):

```bash
npm run test:concurrency
```

## Việc còn để ngỏ (TODO)

- Cổng thanh toán thật (VNPay sandbox): viết class cài `PaymentProvider` trong `payment/providers/`.
- Đổi vé sang chuyến đắt hơn (chưa có bước trả thêm tiền).
- Hoàn tiền: hệ thống ghi số tiền cần hoàn, việc chuyển tiền vẫn làm bằng tay.
- Nhật ký thao tác (F35).
- Refresh token; tìm kiếm không dấu.
- Dọn đơn chờ thanh toán đã hết hạn (hiện chỉ hiển thị EXPIRED khi đọc).
