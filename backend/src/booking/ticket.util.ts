import * as path from 'path';
import PDFDocument from 'pdfkit';
import * as QRCode from 'qrcode';

/** Nội dung mã QR trên vé (nhân viên quét khi khách lên xe – F24) */
export const qrContent = (code: string) => `DVX|${code}`;
/** Ngược lại với qrContent: nhận mã vé gõ tay hoặc nội dung QR quét được */
export const parseTicketCode = (raw: string) => raw.trim().toUpperCase().replace(/^DVX\|/, '');

/** Ảnh PNG mã QR của vé (dùng cho email và PDF) */
export const qrPng = (code: string, width = 300) => QRCode.toBuffer(qrContent(code), { margin: 1, width });

const TZ = 'Asia/Ho_Chi_Minh';
export const vnTime = (d: Date) => new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(d);
export const vnDate = (d: Date) =>
  new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ }).format(d);
export const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export interface TicketView {
  code: string;
  status: string;
  totalAmount: number;
  contactName: string;
  contactPhone: string;
  trip: { departAt: Date; arriveAt: Date; originCity: string; destinationCity: string; operatorName?: string; busType: string; plateNumber: string };
  pickupStop: { name: string; address: string };
  dropoffStop: { name: string; address: string };
  seats: { code: string; passengerName: string | null; price: number }[];
}

/** Chống chèn HTML: tên khách, tên điểm đón… do người dùng hoặc quản trị nhập */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Nội dung email vé điện tử (F14). Ảnh QR gửi kèm với cid "qr". */
export function ticketEmailHtml(t: TicketView): string {
  const row = (k: string, v: string) => `<tr><td style="color:#5f6f6c;padding:4px 12px 4px 0;white-space:nowrap">${k}</td><td>${v}</td></tr>`;
  const seats = t.seats.map((s) => esc(s.code) + (s.passengerName ? ` (${esc(s.passengerName)})` : '')).join(', ');
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #dfe6e4;border-radius:10px;overflow:hidden">
<div style="background:#0b7a5e;color:#fff;padding:14px 18px;font-size:18px;font-weight:bold">Đặt vé xe · Vé điện tử</div>
<div style="padding:18px;color:#1c2a28;font-size:14px;line-height:1.6">
<p>Cảm ơn ${esc(t.contactName)} đã đặt vé. Vé của bạn đã được thanh toán.</p>
<table style="border-collapse:collapse;font-size:14px">
${row('Mã vé', `<b style="font-size:18px;letter-spacing:2px">${esc(t.code)}</b>`)}
${row('Nhà xe', `<b>${esc(t.trip.operatorName ?? '')}</b>`)}
${row('Tuyến', `${esc(t.trip.originCity)} → ${esc(t.trip.destinationCity)}`)}
${row('Khởi hành', `<b>${vnTime(t.trip.departAt)}</b>, ${vnDate(t.trip.departAt)}`)}
${row('Dự kiến đến', `${vnTime(t.trip.arriveAt)}, ${vnDate(t.trip.arriveAt)}`)}
${row('Xe', `${esc(t.trip.busType)} · ${esc(t.trip.plateNumber)}`)}
${row('Ghế', seats)}
${row('Điểm đón', `${esc(t.pickupStop.name)} – ${esc(t.pickupStop.address)}`)}
${row('Điểm trả', `${esc(t.dropoffStop.name)} – ${esc(t.dropoffStop.address)}`)}
${row('Tổng tiền', `<b>${vnd(t.totalAmount)}</b>`)}
</table>
<p style="text-align:center;margin:16px 0"><img src="cid:qr" width="180" height="180" alt="Mã QR vé ${esc(t.code)}"/><br/><small>Đưa mã QR này cho nhân viên khi lên xe</small></p>
<p style="color:#5f6f6c">Vui lòng có mặt tại điểm đón trước 30 phút.</p>
</div></div>`;
}

// Chạy từ src/booking (ts-node, jest) hay dist/booking (build) đều trỏ về backend/assets/fonts
const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');

/** Vé điện tử dạng PDF (F15). Dùng phông DejaVu để hiển thị đúng tiếng Việt. */
export async function renderTicketPdf(t: TicketView): Promise<Buffer> {
  const qr = await qrPng(t.code);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 36, info: { Title: `Vé ${t.code}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('r', path.join(FONT_DIR, 'DejaVuSans.ttf'));
    doc.registerFont('b', path.join(FONT_DIR, 'DejaVuSans-Bold.ttf'));

    const W = doc.page.width - 72;
    doc.rect(0, 0, doc.page.width, 64).fill('#0b7a5e');
    doc.fill('#ffffff').font('b').fontSize(18).text('ĐẶT VÉ XE · VÉ ĐIỆN TỬ', 36, 22);
    doc.fill('#1c2a28').font('b').fontSize(22).text(t.code, 36, 84, { characterSpacing: 2 });
    doc.font('r').fontSize(10).fill('#5f6f6c').text(`Trạng thái: ${t.status === 'PAID' ? 'Đã thanh toán' : t.status}`, 36, 112);
    doc.image(qr, 36 + W - 110, 76, { width: 110 });

    let y = 200;
    const row = (label: string, value: string, bold = false) => {
      doc.font('r').fontSize(10).fill('#5f6f6c').text(label, 36, y, { width: 90 });
      doc.font(bold ? 'b' : 'r').fontSize(11).fill('#1c2a28').text(value, 130, y, { width: W - 94 });
      y = doc.y + 8;
    };
    row('Tuyến', `${t.trip.originCity} → ${t.trip.destinationCity}`, true);
    row('Khởi hành', `${vnTime(t.trip.departAt)} · ${vnDate(t.trip.departAt)}`, true);
    row('Dự kiến đến', `${vnTime(t.trip.arriveAt)} · ${vnDate(t.trip.arriveAt)}`);
    if (t.trip.operatorName) row('Nhà xe', t.trip.operatorName);
    row('Xe', `${t.trip.busType} · Biển số ${t.trip.plateNumber}`);
    row('Ghế', t.seats.map((s) => `${s.code}${s.passengerName ? ` – ${s.passengerName}` : ''}`).join('\n'), true);
    row('Điểm đón', `${t.pickupStop.name}\n${t.pickupStop.address}`);
    row('Điểm trả', `${t.dropoffStop.name}\n${t.dropoffStop.address}`);
    row('Người liên hệ', `${t.contactName} · ${t.contactPhone}`);
    row('Tổng tiền', vnd(t.totalAmount), true);
    doc
      .font('r')
      .fontSize(9)
      .fill('#5f6f6c')
      .text('Có mặt tại điểm đón trước 30 phút và đưa mã QR cho nhân viên. Vé không chuyển nhượng. Dữ liệu trong đồ án là dữ liệu mẫu.', 36, y + 10, { width: W });
    doc.end();
  });
}
