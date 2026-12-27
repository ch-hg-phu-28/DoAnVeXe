import { vnDate, vnd, vnTime } from '../booking/ticket.util';
import { esc, mailLayout } from './mail.service';

/**
 * F33: mẫu email dùng chung cho các nghiệp vụ sau thanh toán.
 * - Hủy vé (khách tự hủy, F18) – dùng ngay ở BookingService.cancel
 * - Báo hủy chuyến (admin hủy chuyến, F27 – TV1 ngày 16)
 * - Xác nhận đổi vé (F19 – TV1 ngày 17)
 * - Nhắc lịch trước giờ chạy 3 tiếng (tác vụ tự động)
 * Mỗi hàm trả về { subject, html } để đưa thẳng vào MailService.send.
 */
export interface MailTrip {
  code: string;
  contactName: string;
  originCity: string;
  destinationCity: string;
  departAt: Date;
}
export interface Mail {
  subject: string;
  html: string;
}

const route = (t: MailTrip) => `${esc(t.originCity)} → ${esc(t.destinationCity)}`;
const when = (d: Date) => `<b>${vnTime(d)}</b>, ${vnDate(d)}`;
const hello = (t: MailTrip) => `<p>Xin chào ${esc(t.contactName)},</p>`;
const refundLine = (amount: number) =>
  amount > 0
    ? `<p>Số tiền hoàn: <b>${vnd(amount)}</b>. Tiền sẽ được hoàn về phương thức bạn đã thanh toán.</p>`
    : '<p>Vé này không có khoản tiền hoàn.</p>';

/** Khách tự hủy vé đã thanh toán */
export function bookingCancelledEmail(t: MailTrip, refund: number, fee: number): Mail {
  return {
    subject: `Đã hủy vé ${t.code} – ${t.originCity} → ${t.destinationCity}`,
    html: mailLayout(
      'Xác nhận hủy vé',
      `${hello(t)}<p>Vé <b>${esc(t.code)}</b> (${route(t)}, khởi hành ${when(t.departAt)}) đã được hủy theo yêu cầu của bạn.</p>
<p>Phí hủy: ${vnd(fee)}.</p>${refundLine(refund)}`,
    ),
  };
}

/** Nhà xe hủy chuyến: hoàn toàn bộ tiền vé */
export function tripCancelledEmail(t: MailTrip, refund: number, reason?: string): Mail {
  return {
    subject: `Nhà xe hủy chuyến ${t.originCity} → ${t.destinationCity} – vé ${t.code}`,
    html: mailLayout(
      'Thông báo hủy chuyến',
      `${hello(t)}<p>Rất tiếc, chuyến <b>${route(t)}</b> khởi hành ${when(t.departAt)} đã bị nhà xe hủy${reason ? `. Lý do: ${esc(reason)}` : ''}.</p>
<p>Vé <b>${esc(t.code)}</b> của bạn đã được hủy.</p>${refundLine(refund)}
<p>Nhà xe xin lỗi vì sự bất tiện này. Bạn có thể đặt chuyến khác trên website.</p>`,
    ),
  };
}

/** Xác nhận đổi vé sang chuyến khác. diff > 0: khách trả thêm; diff < 0: được hoàn phần chênh lệch */
export function ticketChangedEmail(t: MailTrip, oldDepartAt: Date, diff: number, seats: string[] = []): Mail {
  const money =
    diff > 0 ? `<p>Số tiền trả thêm: <b>${vnd(diff)}</b>.</p>` : diff < 0 ? `<p>Phần chênh lệch được hoàn: <b>${vnd(-diff)}</b>.</p>` : '';
  return {
    subject: `Đã đổi vé ${t.code} sang chuyến ${vnTime(t.departAt)}`,
    html: mailLayout(
      'Xác nhận đổi vé',
      `${hello(t)}<p>Vé <b>${esc(t.code)}</b> (${route(t)}) đã được đổi.</p>
<p>Chuyến cũ: ${when(oldDepartAt)}<br/>Chuyến mới: ${when(t.departAt)}${seats.length ? `<br/>Ghế mới: <b>${esc(seats.join(', '))}</b>` : ''}</p>${money}
<p>Mã vé và mã QR giữ nguyên. Bạn tải lại vé PDF ở trang Vé của tôi để có giờ và ghế mới.</p>`,
    ),
  };
}

/** Nhắc lịch trước giờ chạy */
export function reminderEmail(t: MailTrip, pickup: { name: string; address: string }): Mail {
  return {
    subject: `Nhắc lịch: xe chạy lúc ${vnTime(t.departAt)} – vé ${t.code}`,
    html: mailLayout(
      'Nhắc lịch khởi hành',
      `${hello(t)}<p>Chuyến <b>${route(t)}</b> của bạn khởi hành lúc ${when(t.departAt)}.</p>
<p>Điểm đón: <b>${esc(pickup.name)}</b> – ${esc(pickup.address)}. Vui lòng có mặt trước 30 phút và mang theo mã vé <b>${esc(t.code)}</b>.</p>`,
    ),
  };
}
