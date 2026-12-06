import { qrContent, renderTicketPdf, vnd } from './ticket.util';

const ticket = {
  code: 'VEABCD1234',
  status: 'PAID',
  totalAmount: 650000,
  contactName: 'Nguyễn Thị Lan',
  contactPhone: '0911000001',
  trip: {
    departAt: new Date('2026-12-10T15:30:00Z'),
    arriveAt: new Date('2026-12-10T22:00:00Z'),
    originCity: 'TP. Hồ Chí Minh',
    destinationCity: 'Đà Lạt',
    operatorName: 'Nhà xe mẫu',
    busType: 'Giường nằm 40 chỗ',
    plateNumber: '51B-000.01',
  },
  pickupStop: { name: 'Bến xe Miền Đông', address: 'TP. Thủ Đức' },
  dropoffStop: { name: 'Bến xe Liên tỉnh Đà Lạt', address: '01 Tô Hiến Thành' },
  seats: [
    { code: 'A01', passengerName: 'Nguyễn Thị Lan', price: 325000 },
    { code: 'A02', passengerName: null, price: 325000 },
  ],
};

describe('vé PDF (F15)', () => {
  it('mã QR chứa mã vé theo dạng DVX|<mã>', () => {
    expect(qrContent('VEABCD1234')).toBe('DVX|VEABCD1234');
  });

  it('định dạng tiền Việt', () => {
    expect(vnd(650000)).toBe('650.000đ');
  });

  it('tạo được file PDF có phông tiếng Việt và ảnh QR', async () => {
    const pdf = await renderTicketPdf(ticket);
    const raw = pdf.toString('latin1');
    expect(raw.startsWith('%PDF-')).toBe(true);
    expect(raw).toContain('DejaVuSans'); // phông được nhúng, không dùng Helvetica (không có dấu tiếng Việt)
    expect(raw).toContain('/Subtype /Image');
    expect(pdf.length).toBeGreaterThan(5000);
  });
});
