import { bookingCancelledEmail, reminderEmail, ticketChangedEmail, tripCancelledEmail } from './mail-templates';

// 19:30 ngày 10/12/2026 giờ Việt Nam
const t = { code: 'VEABC123', contactName: 'An <b>Nguyễn</b>', originCity: 'TP. Hồ Chí Minh', destinationCity: 'Đà Lạt', departAt: new Date('2026-12-10T12:30:00Z') };

describe('Mẫu email dùng chung (F33)', () => {
  it('chống chèn HTML ở tên khách, lý do, điểm đón', () => {
    const all = [
      bookingCancelledEmail(t, 280_000, 70_000).html,
      tripCancelledEmail(t, 350_000, '<script>x</script>').html,
      ticketChangedEmail(t, new Date('2026-12-09T12:30:00Z'), 0).html,
      reminderEmail(t, { name: 'Bến <i>xe</i>', address: '1 Đường "A"' }).html,
    ].join('');
    expect(all).not.toContain('<b>Nguyễn</b>');
    expect(all).not.toContain('<script>');
    expect(all).not.toContain('<i>xe</i>');
    expect(all).toContain('An &lt;b&gt;Nguyễn&lt;/b&gt;');
  });

  it('giờ khởi hành theo giờ Việt Nam', () => {
    expect(reminderEmail(t, { name: 'Bến xe Miền Đông', address: 'TP. Thủ Đức' }).subject).toBe('Nhắc lịch: xe chạy lúc 19:30 – vé VEABC123');
  });

  it('hủy vé ghi phí hủy và số tiền hoàn', () => {
    const m = bookingCancelledEmail(t, 280_000, 70_000);
    expect(m.subject).toBe('Đã hủy vé VEABC123 – TP. Hồ Chí Minh → Đà Lạt');
    expect(m.html).toContain('70.000đ');
    expect(m.html).toContain('280.000đ');
    expect(bookingCancelledEmail(t, 0, 350_000).html).toContain('không có khoản tiền hoàn');
  });

  it('hủy chuyến có hoặc không có lý do', () => {
    expect(tripCancelledEmail(t, 350_000, 'Xe hỏng').html).toContain('Lý do: Xe hỏng');
    expect(tripCancelledEmail(t, 350_000).html).not.toContain('Lý do');
  });

  it('đổi vé: trả thêm, được hoàn chênh lệch, hoặc không chênh', () => {
    const old = new Date('2026-12-09T12:30:00Z');
    expect(ticketChangedEmail(t, old, 50_000).html).toContain('Số tiền trả thêm: <b>50.000đ</b>');
    expect(ticketChangedEmail(t, old, -30_000).html).toContain('Phần chênh lệch được hoàn: <b>30.000đ</b>');
    expect(ticketChangedEmail(t, old, 0).html).not.toMatch(/trả thêm|được hoàn/);
  });
});
