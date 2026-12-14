import { HttpStatus, Injectable } from '@nestjs/common';
import { BookingStatus, Prisma, TripSeatStatus } from '@prisma/client';
import { Matches } from 'class-validator';
import ExcelJS from 'exceljs';
import { AppException, ErrorCode } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Khoảng ngày thống kê (giờ Việt Nam), tính theo ngày khởi hành của chuyến */
export class StatsQuery {
  @Matches(YMD, { message: 'Từ ngày phải có dạng YYYY-MM-DD' }) from: string;
  @Matches(YMD, { message: 'Đến ngày phải có dạng YYYY-MM-DD' }) to: string;
}

const DAY_MS = 86_400_000;
/** Tối đa 1 năm mỗi lần xem, tránh truy vấn quá nặng */
export const MAX_STATS_DAYS = 366;
const vnStart = (ymd: string) => new Date(`${ymd}T00:00:00+07:00`);
/** Ngày theo giờ Việt Nam, dạng YYYY-MM-DD */
const vnYmd = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
/** Ngày có thật trên lịch (loại 2026-02-30, 2026-13-01) */
const isRealDay = (ymd: string) => !Number.isNaN(vnStart(ymd).getTime()) && vnYmd(vnStart(ymd)) === ymd;
/**
 * Ngày theo giờ Việt Nam của một cột thời gian. Cột lưu giờ UTC không kèm múi giờ nên phải khai báo UTC trước
 * rồi mới đổi sang giờ Việt Nam; bỏ bước đầu thì chuyến chạy trước 7:00 sáng bị tính vào hôm trước.
 */
const VN_DAY = "to_char(t.depart_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')";
/** Tỉ lệ phần trăm, làm tròn 1 chữ số */
export const pct = (part: number, total: number) => (total ? Math.round((part / total) * 1000) / 10 : 0);

const CHANNEL_LABEL: Record<string, string> = { ONLINE: 'Đặt online', COUNTER: 'Bán tại quầy' };
const TRIP_STATUS_LABEL: Record<string, string> = { SCHEDULED: 'Đã lên lịch', COMPLETED: 'Hoàn thành', CANCELLED: 'Đã hủy' };

type GroupRow = { name: string; revenue: bigint; bookings: bigint; tickets: bigint };

/** F30: thống kê doanh thu theo ngày/tuyến/nhà xe/kênh bán và tỉ lệ lấp đầy theo chuyến */
@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Đổi khoảng ngày giờ Việt Nam sang mốc UTC [from, to) và kiểm tra hợp lệ */
  range(q: StatsQuery) {
    if (!isRealDay(q.from) || !isRealDay(q.to)) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Ngày không có thật trên lịch');
    const from = vnStart(q.from);
    const to = new Date(vnStart(q.to).getTime() + DAY_MS);
    if (to <= from) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Đến ngày phải sau hoặc bằng từ ngày');
    if ((to.getTime() - from.getTime()) / DAY_MS > MAX_STATS_DAYS) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, `Mỗi lần xem tối đa ${MAX_STATS_DAYS} ngày`, HttpStatus.BAD_REQUEST);
    }
    return { from, to };
  }

  /** Số liệu tổng: doanh thu là tiền khách đã trả (đã trừ giảm giá) của đơn đã thanh toán */
  private async totals(from: Date, to: Date) {
    const trip = { departAt: { gte: from, lt: to } };
    const paid = { status: BookingStatus.PAID, trip };
    const [agg, tickets, cancelled, seats, sold, trips] = await Promise.all([
      this.prisma.booking.aggregate({ where: paid, _sum: { totalAmount: true, discountAmount: true }, _count: true }),
      this.prisma.bookingItem.count({ where: { booking: paid } }),
      // Chỉ tính đơn hủy sau khi đã trả tiền (có ghi số tiền hoàn)
      this.prisma.booking.aggregate({ where: { status: BookingStatus.CANCELLED, refundAmount: { not: null }, trip }, _count: true, _sum: { refundAmount: true } }),
      this.prisma.tripSeat.count({ where: { trip } }),
      this.prisma.tripSeat.count({ where: { trip, status: TripSeatStatus.SOLD } }),
      this.prisma.trip.count({ where: trip }),
    ]);
    return {
      revenue: agg._sum.totalAmount ?? 0,
      discount: agg._sum.discountAmount ?? 0,
      bookings: agg._count,
      tickets,
      trips,
      seats,
      sold,
      /** Tỉ lệ lấp đầy chung = ghế đã bán / tổng ghế của các chuyến trong kỳ */
      occupancy: pct(sold, seats),
      cancelled: cancelled._count,
      refunded: cancelled._sum.refundAmount ?? 0,
      cancelRate: pct(cancelled._count, cancelled._count + agg._count),
    };
  }

  /** Gộp đơn đã thanh toán theo một biểu thức SQL; tổng các dòng bằng doanh thu */
  private async groupBy(expr: string, from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
      SELECT ${Prisma.raw(expr)} AS name, SUM(b.total_amount) AS revenue, COUNT(*) AS bookings,
             SUM((SELECT COUNT(*) FROM booking_items bi WHERE bi.booking_id = b.id)) AS tickets
      FROM bookings b
        JOIN trips t ON t.id = b.trip_id
        JOIN routes r ON r.id = t.route_id
        JOIN operators o ON o.id = r.operator_id
      WHERE b.status = 'PAID' AND t.depart_at >= ${from} AND t.depart_at < ${to}
      GROUP BY 1 ORDER BY 2 DESC, 1`);
    return rows.map((x) => ({ name: x.name, revenue: Number(x.revenue), bookings: Number(x.bookings), tickets: Number(x.tickets) }));
  }

  async stats(q: StatsQuery) {
    const { from, to } = this.range(q);
    const [total, byDay, byRoute, byOperator, byChannel, trips] = await Promise.all([
      this.totals(from, to),
      this.groupBy(VN_DAY, from, to),
      this.groupBy("r.origin_city || ' → ' || r.destination_city", from, to),
      this.groupBy('o.name', from, to),
      this.groupBy('b.channel::text', from, to),
      this.prisma.trip.findMany({
        where: { departAt: { gte: from, lt: to } },
        include: { route: true, bus: true, tripSeats: { select: { status: true } } },
        orderBy: { departAt: 'asc' },
      }),
    ]);

    // Đủ mọi ngày trong kỳ (ngày không có đơn = 0) để biểu đồ không bị hụt cột
    const dayMap = new Map(byDay.map((d) => [d.name, d]));
    const days: { day: string; revenue: number; bookings: number; tickets: number }[] = [];
    for (let t = from.getTime(); t < to.getTime(); t += DAY_MS) {
      const day = vnYmd(new Date(t));
      const d = dayMap.get(day);
      days.push({ day, revenue: d?.revenue ?? 0, bookings: d?.bookings ?? 0, tickets: d?.tickets ?? 0 });
    }

    return {
      from: q.from,
      to: q.to,
      ...total,
      byDay: days,
      byRoute: byRoute.map(({ name, ...x }) => ({ route: name, ...x })),
      byOperator,
      byChannel,
      tripRows: trips.map((t) => {
        const seats = t.tripSeats.length;
        const sold = t.tripSeats.filter((s) => s.status === TripSeatStatus.SOLD).length;
        return {
          id: t.id,
          departAt: t.departAt,
          route: `${t.route.originCity} → ${t.route.destinationCity}`,
          busType: t.bus.busType,
          status: t.status,
          sold,
          total: seats,
          occupancy: pct(sold, seats),
        };
      }),
    };
  }

  /** F30: xuất thống kê ra file Excel, mỗi nhóm số liệu một trang tính */
  async excel(q: StatsQuery): Promise<Buffer> {
    const s = await this.stats(q);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'DatVeXe';
    const sheet = (name: string, columns: Partial<ExcelJS.Column>[], rows: Record<string, unknown>[], moneyCols: string[] = []) => {
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = columns;
      ws.addRows(rows);
      const head = ws.getRow(1);
      head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B7A5E' } };
      for (const k of moneyCols) ws.getColumn(k).numFmt = '#,##0';
      return ws;
    };
    const dmy = (ymd: string) => ymd.split('-').reverse().join('/');
    sheet(
      'Tổng quan',
      [{ header: 'Chỉ số', key: 'k', width: 34 }, { header: 'Giá trị', key: 'v', width: 20 }],
      [
        { k: 'Từ ngày', v: dmy(s.from) },
        { k: 'Đến ngày', v: dmy(s.to) },
        { k: 'Doanh thu (VNĐ)', v: s.revenue },
        { k: 'Tổng giảm giá (VNĐ)', v: s.discount },
        { k: 'Số đơn đã thanh toán', v: s.bookings },
        { k: 'Số vé (ghế) đã bán', v: s.tickets },
        { k: 'Số chuyến', v: s.trips },
        { k: 'Ghế đã bán / tổng ghế', v: `${s.sold}/${s.seats}` },
        { k: 'Tỉ lệ lấp đầy (%)', v: s.occupancy },
        { k: 'Đơn hủy sau khi thanh toán', v: s.cancelled },
        { k: 'Tiền hoàn cho đơn hủy (VNĐ)', v: s.refunded },
        { k: 'Tỉ lệ hủy (%)', v: s.cancelRate },
      ],
      ['v'],
    );
    const groupCols = (head: string): Partial<ExcelJS.Column>[] => [
      { header: head, key: 'name', width: 34 },
      { header: 'Doanh thu (VNĐ)', key: 'revenue', width: 18 },
      { header: 'Số đơn', key: 'bookings', width: 10 },
      { header: 'Số vé', key: 'tickets', width: 10 },
    ];
    sheet('Theo ngày', groupCols('Ngày'), s.byDay.map((d) => ({ ...d, name: dmy(d.day) })), ['revenue']);
    sheet('Theo tuyến', groupCols('Tuyến'), s.byRoute.map((r) => ({ ...r, name: r.route })), ['revenue']);
    sheet('Theo nhà xe', groupCols('Nhà xe'), s.byOperator, ['revenue']);
    sheet('Theo kênh bán', groupCols('Kênh bán'), s.byChannel.map((c) => ({ ...c, name: CHANNEL_LABEL[c.name] ?? c.name })), ['revenue']);
    const when = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
    sheet(
      'Lấp đầy theo chuyến',
      [
        { header: 'Mã chuyến', key: 'id', width: 10 },
        { header: 'Khởi hành', key: 'when', width: 18 },
        { header: 'Tuyến', key: 'route', width: 34 },
        { header: 'Loại xe', key: 'busType', width: 22 },
        { header: 'Trạng thái', key: 'statusText', width: 12 },
        { header: 'Đã bán', key: 'sold', width: 9 },
        { header: 'Tổng ghế', key: 'total', width: 9 },
        { header: 'Lấp đầy (%)', key: 'occupancy', width: 11 },
      ],
      s.tripRows.map((t) => ({ ...t, when: when.format(t.departAt), statusText: TRIP_STATUS_LABEL[t.status] ?? t.status })),
    );
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
