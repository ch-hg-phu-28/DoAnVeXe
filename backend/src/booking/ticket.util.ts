import * as path from 'path';
import PDFDocument from 'pdfkit';
import * as QRCode from 'qrcode';

/** Nội dung mã QR trên vé (nhân viên quét khi khách lên xe – F24) */
export const qrContent = (code: string) => `DVX|${code}`;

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

// Chạy từ src/booking (ts-node, jest) hay dist/booking (build) đều trỏ về backend/assets/fonts
const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');

/** Vé điện tử dạng PDF (F15). Dùng phông DejaVu để hiển thị đúng tiếng Việt. */
export async function renderTicketPdf(t: TicketView): Promise<Buffer> {
  const qr = await QRCode.toBuffer(qrContent(t.code), { margin: 1, width: 300 });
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
