import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, StopType, TripSeatStatus, TripStatus } from '@prisma/client';
import { AppException, ErrorCode, notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBusDto,
  CreateRouteDto,
  CreateSeatLayoutDto,
  CreateTripDto,
  ScheduleDto,
  SearchTripsDto,
  UpdateBusDto,
  UpdateRouteDto,
  UpdateScheduleDto,
  UpdateSeatDto,
} from './dto/catalog.dto';
import { checkStopOrder, dailyOverlap } from './schedule.util';
import { generateSeats, vnDayRange } from './seat-layout.util';

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  /** Mô hình 1 nhà xe: nếu không truyền operatorId thì dùng nhà xe đầu tiên. */
  private async operatorId(given?: number): Promise<number> {
    if (given) return given;
    const op = await this.prisma.operator.findFirst({ orderBy: { id: 'asc' } });
    if (!op) throw notFound('nhà xe (hãy chạy seed hoặc tạo nhà xe trước)');
    return op.id;
  }

  // ---------- Tuyến ----------

  listRoutes(includeInactive = false) {
    return this.prisma.route.findMany({
      where: includeInactive ? {} : { isActive: true },
      include: { stops: { orderBy: { orderNo: 'asc' } } },
      orderBy: { id: 'asc' },
    });
  }

  async getRoute(id: number) {
    const route = await this.prisma.route.findUnique({
      where: { id },
      include: { stops: { orderBy: { orderNo: 'asc' } } },
    });
    if (!route) throw notFound('tuyến');
    return route;
  }

  private assertRoute(originCity: string, destinationCity: string, stops?: { type: StopType; name: string; orderNo: number; offsetMinutes?: number }[]) {
    if (originCity.toLowerCase() === destinationCity.toLowerCase()) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Điểm đi và điểm đến phải khác nhau');
    const wrong = stops && checkStopOrder(stops);
    if (wrong) throw new AppException(ErrorCode.VALIDATION_FAILED, wrong);
  }

  async createRoute(dto: CreateRouteDto) {
    const { stops, operatorId, ...data } = dto;
    this.assertRoute(dto.originCity, dto.destinationCity, stops);
    return this.prisma.route.create({
      data: { ...data, operatorId: await this.operatorId(operatorId), stops: { create: stops.map(({ id: _id, ...st }) => st) } },
      include: { stops: { orderBy: { orderNo: 'asc' } } },
    });
  }

  /**
   * F25: sửa tuyến. Có gửi stops thì ghép theo id: có id là sửa điểm cũ, không id là thêm, thiếu là xóa.
   * Điểm đã có vé đặt thì không xóa và không đảo thứ tự với nhau, để vé đã bán vẫn đúng điểm đón/trả.
   */
  async updateRoute(id: number, dto: UpdateRouteDto) {
    const route = await this.getRoute(id);
    const { stops, ...data } = dto;
    if (dto.originCity !== undefined || dto.destinationCity !== undefined) this.assertRoute(dto.originCity ?? route.originCity, dto.destinationCity ?? route.destinationCity);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM routes WHERE id = ${id} FOR UPDATE`;
      await tx.route.update({ where: { id }, data });
      if (stops) {
        const existing = await tx.stop.findMany({ where: { routeId: id }, orderBy: { orderNo: 'asc' } });
        const left = new Map(existing.map((x) => [x.id, x]));
        const rows = stops.map(({ id: stopId, ...row }) => {
          const old = stopId ? left.get(stopId) : undefined;
          if (stopId && !old) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Điểm dừng không thuộc tuyến này hoặc bị gửi trùng');
          if (old) left.delete(old.id);
          return { old, data: { ...row, offsetMinutes: row.offsetMinutes ?? old?.offsetMinutes ?? 0 } };
        });
        const wrong = checkStopOrder(rows.map((r) => r.data));
        if (wrong) throw new AppException(ErrorCode.VALIDATION_FAILED, wrong);
        const booked = await tx.booking.findMany({ where: { trip: { routeId: id } }, select: { pickupStopId: true, dropoffStopId: true } });
        const used = new Set(booked.flatMap((x) => [x.pickupStopId, x.dropoffStopId]));
        const before = existing.filter((x) => used.has(x.id));
        const after = rows
          .filter((r) => r.old && used.has(r.old.id))
          .sort((x, y) => x.data.orderNo - y.data.orderNo);
        if (before.map((x) => x.id).join() !== after.map((r) => r.old!.id).join()) {
          throw new AppException(ErrorCode.CONFLICT, 'Điểm đã có vé đặt thì không xóa hoặc đảo thứ tự được', HttpStatus.CONFLICT);
        }
        if (after.some((r) => r.old!.type !== r.data.type)) {
          throw new AppException(ErrorCode.CONFLICT, 'Điểm đã có vé đặt thì không đổi giữa đón và trả được', HttpStatus.CONFLICT);
        }
        await tx.stop.deleteMany({ where: { id: { in: [...left.keys()] } } });
        // Số thứ tự là duy nhất trong tuyến nên dời tạm sang số âm rồi mới ghi số mới
        await tx.stop.updateMany({ where: { routeId: id }, data: { orderNo: { multiply: -1 } } });
        for (const { old, data: row } of rows) {
          if (old) await tx.stop.update({ where: { id: old.id }, data: row });
          else await tx.stop.create({ data: { ...row, routeId: id } });
        }
      }
      return tx.route.findUniqueOrThrow({ where: { id }, include: { stops: { orderBy: { orderNo: 'asc' } } } });
    });
  }

  async deleteRoute(id: number) {
    await this.getRoute(id);
    // Tuyến đã có chuyến thì không xóa được (khóa ngoại) → nên dùng isActive = false.
    await this.prisma.route.delete({ where: { id } });
    return { id };
  }

  // ---------- Sơ đồ ghế & xe ----------

  listSeatLayouts() {
    return this.prisma.seatLayout.findMany({ include: { seats: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } });
  }

  createSeatLayout(dto: CreateSeatLayoutDto) {
    return this.prisma.seatLayout.create({
      data: { ...dto, seats: { create: generateSeats(dto.floors, dto.rows, dto.cols) } },
      include: { seats: true },
    });
  }

  listBuses() {
    return this.prisma.bus.findMany({ include: { layout: true }, orderBy: { id: 'asc' } });
  }

  /** Biển số so theo chữ và số: "51B-123.45" và "51b 12345" là cùng một xe */
  private async checkPlate(plate: string, exceptId = 0) {
    const key = plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (key.length < 4) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Biển số cần ít nhất 4 chữ hoặc số');
    const same = await this.prisma.$queryRaw<{ plate: string }[]>`
      SELECT plate_number AS plate FROM buses
      WHERE regexp_replace(upper(plate_number), '[^A-Z0-9]', '', 'g') = ${key} AND id <> ${exceptId} LIMIT 1`;
    if (same.length) throw new AppException(ErrorCode.CONFLICT, `Biển số ${same[0].plate} đã có trong đội xe`, HttpStatus.CONFLICT);
    return plate.toUpperCase();
  }

  private async assertLayout(id: number) {
    if (!(await this.prisma.seatLayout.findUnique({ where: { id } }))) throw notFound('sơ đồ ghế');
  }

  async createBus(dto: CreateBusDto) {
    const { operatorId, ...data } = dto;
    await this.assertLayout(dto.seatLayoutId);
    const plateNumber = await this.checkPlate(dto.plateNumber);
    return this.prisma.bus.create({ data: { ...data, plateNumber, operatorId: await this.operatorId(operatorId) }, include: { layout: true } });
  }

  /** F26: sửa xe. Xe còn chuyến sắp chạy thì không đổi sơ đồ ghế, vì chuyến đã tạo bán theo sơ đồ cũ */
  async updateBus(id: number, dto: UpdateBusDto) {
    const bus = await this.prisma.bus.findUnique({ where: { id } });
    if (!bus) throw notFound('xe');
    if (dto.seatLayoutId !== undefined && dto.seatLayoutId !== bus.seatLayoutId) {
      await this.assertLayout(dto.seatLayoutId);
      const left = await this.prisma.trip.count({ where: { busId: id, status: TripStatus.SCHEDULED, arriveAt: { gt: new Date() } } });
      if (left) throw new AppException(ErrorCode.CONFLICT, `Xe còn ${left} chuyến chưa chạy xong, chưa đổi sơ đồ ghế được`, HttpStatus.CONFLICT);
    }
    const plateNumber = dto.plateNumber !== undefined ? await this.checkPlate(dto.plateNumber, id) : undefined;
    return this.prisma.bus.update({ where: { id }, data: { ...dto, plateNumber }, include: { layout: true } });
  }

  /** F10, F26: đánh dấu ghế dành cho nữ trên sơ đồ; áp dụng cho các lượt đặt sau, vé đã bán giữ nguyên */
  async updateSeat(id: number, dto: UpdateSeatDto) {
    if (!(await this.prisma.seat.findUnique({ where: { id } }))) throw notFound('ghế');
    return this.prisma.seat.update({ where: { id }, data: { femaleOnly: dto.femaleOnly } });
  }

  // ---------- Chuyến ----------

  /** Khóa dòng xe tới hết transaction: nhiều yêu cầu xếp cùng một xe phải lần lượt kiểm tra trùng giờ */
  private async lockBus(tx: Prisma.TransactionClient, busId: number) {
    await tx.$queryRaw`SELECT id FROM buses WHERE id = ${busId} FOR UPDATE`;
    const bus = await tx.bus.findUnique({ where: { id: busId }, include: { layout: { include: { seats: { select: { id: true } } } } } });
    if (!bus) throw notFound('xe');
    return bus;
  }

  /** Chuyến chưa hủy của cùng xe có giờ chạy chồng lên [departAt, arriveAt). Tới nơi rồi chạy tiếp ngay thì được. */
  private overlapping(tx: Prisma.TransactionClient, busId: number, departAt: Date, arriveAt: Date) {
    return tx.trip.findFirst({ where: { busId, status: { not: TripStatus.CANCELLED }, departAt: { lt: arriveAt }, arriveAt: { gt: departAt } }, select: { id: true } });
  }

  private assertSameOperator(route: { operatorId: number }, bus: { operatorId: number }) {
    if (route.operatorId !== bus.operatorId) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Xe này thuộc nhà xe khác, không chạy tuyến này được');
  }

  /** Tạo chuyến và toàn bộ ghế của chuyến */
  private async insertTrip(tx: Prisma.TransactionClient, data: Prisma.TripUncheckedCreateInput, seats: { id: number }[]) {
    const trip = await tx.trip.create({ data });
    await tx.tripSeat.createMany({ data: seats.map((s) => ({ tripId: trip.id, seatId: s.id })) });
    return trip;
  }

  async createTrip(dto: CreateTripDto) {
    const departAt = new Date(dto.departAt);
    const arriveAt = new Date(dto.arriveAt);
    if (arriveAt <= departAt) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Giờ đến phải sau giờ khởi hành');
    if (departAt <= new Date()) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Giờ khởi hành phải ở tương lai');
    const route = await this.getRoute(dto.routeId);
    return this.prisma.$transaction(async (tx) => {
      const bus = await this.lockBus(tx, dto.busId);
      this.assertSameOperator(route, bus);
      const other = await this.overlapping(tx, bus.id, departAt, arriveAt);
      if (other) throw new AppException(ErrorCode.CONFLICT, `Xe ${bus.plateNumber} đã có chuyến #${other.id} chạy chồng giờ này`, HttpStatus.CONFLICT);
      return this.insertTrip(tx, { routeId: dto.routeId, busId: bus.id, departAt, arriveAt, basePrice: dto.basePrice }, bus.layout.seats);
    });
  }

  // ---------- F27: lịch chạy và tạo chuyến hàng loạt ----------

  listSchedules() {
    return this.prisma.tripSchedule.findMany({
      include: { route: { select: { originCity: true, destinationCity: true } }, bus: { select: { busType: true, plateNumber: true } } },
      orderBy: [{ routeId: 'asc' }, { departTime: 'asc' }],
    });
  }

  /** Một xe không chạy hai lịch chồng giờ nhau */
  private async assertScheduleFree(tx: Prisma.TransactionClient, s: { busId: number; departTime: string; durationMinutes: number }, plate: string, exceptId?: number) {
    const others = await tx.tripSchedule.findMany({ where: { busId: s.busId, isActive: true, id: { not: exceptId } } });
    const hit = others.find((o) => dailyOverlap(s, o));
    if (hit) throw new AppException(ErrorCode.CONFLICT, `Xe ${plate} đang chạy lịch ${hit.departTime}, chồng giờ với lịch này`, HttpStatus.CONFLICT);
  }

  async createSchedule(dto: ScheduleDto) {
    const route = await this.getRoute(dto.routeId);
    return this.prisma.$transaction(async (tx) => {
      const bus = await this.lockBus(tx, dto.busId);
      this.assertSameOperator(route, bus);
      await this.assertScheduleFree(tx, dto, bus.plateNumber);
      return tx.tripSchedule.create({ data: dto });
    });
  }

  async updateSchedule(id: number, dto: UpdateScheduleDto) {
    const old = await this.prisma.tripSchedule.findUnique({ where: { id } });
    if (!old) throw notFound('lịch chạy');
    return this.prisma.$transaction(async (tx) => {
      const bus = await this.lockBus(tx, old.busId);
      if (dto.isActive && !old.isActive) await this.assertScheduleFree(tx, old, bus.plateNumber, id);
      return tx.tripSchedule.update({ where: { id }, data: dto });
    });
  }

  /**
   * Tạo chuyến cho `days` ngày tới từ các lịch đang bật (tuyến còn mở bán). Bấm nhiều lần không bị trùng:
   * chuyến đã tạo từ lịch thì bỏ qua (skipped), xe đã có chuyến khác chồng giờ thì không tạo và đếm vào conflicts.
   */
  async generateTrips(days: number) {
    const schedules = await this.prisma.tripSchedule.findMany({ where: { isActive: true, route: { isActive: true } }, orderBy: { id: 'asc' } });
    const today = vnDayRange(new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)).start.getTime();
    const result = { created: 0, skipped: 0, conflicts: 0, schedules: schedules.length };
    for (const s of schedules) {
      const [hh, mm] = s.departTime.split(':').map(Number);
      await this.prisma.$transaction(async (tx) => {
        const bus = await this.lockBus(tx, s.busId);
        for (let d = 0; d < days; d++) {
          const departAt = new Date(today + d * 86_400_000 + (hh * 60 + mm) * 60_000);
          if (departAt <= new Date()) continue;
          const arriveAt = new Date(departAt.getTime() + s.durationMinutes * 60_000);
          if (await tx.trip.findUnique({ where: { scheduleId_departAt: { scheduleId: s.id, departAt } }, select: { id: true } })) result.skipped++;
          else if (await this.overlapping(tx, bus.id, departAt, arriveAt)) result.conflicts++;
          else {
            await this.insertTrip(tx, { routeId: s.routeId, busId: bus.id, scheduleId: s.id, departAt, arriveAt, basePrice: s.basePrice }, bus.layout.seats);
            result.created++;
          }
        }
      }, { maxWait: 10_000, timeout: 30_000 });
    }
    return result;
  }

  /**
   * Tìm chuyến theo điểm đi/đến (không phân biệt hoa thường) và ngày theo giờ Việt Nam.
   * availableSeats chỉ trừ ghế đã bán, chưa trừ ghế đang được giữ tạm trong Redis.
   * TODO: tìm không dấu (cài extension unaccent của PostgreSQL) và bảng tên gọi khác của địa danh.
   */
  async searchTrips(q: SearchTripsDto) {
    const { start, end } = vnDayRange(q.date);
    const now = new Date();
    const trips = await this.prisma.trip.findMany({
      where: {
        status: TripStatus.SCHEDULED,
        departAt: { gte: start > now ? start : now, lt: end },
        route: {
          isActive: true,
          originCity: { contains: q.from.trim(), mode: 'insensitive' },
          destinationCity: { contains: q.to.trim(), mode: 'insensitive' },
        },
      },
      include: {
        route: { select: { originCity: true, destinationCity: true, operator: { select: { name: true } } } },
        bus: { select: { busType: true } },
        _count: { select: { tripSeats: { where: { status: TripSeatStatus.AVAILABLE } } } },
      },
      orderBy: { departAt: 'asc' },
    });
    const ratings = await this.ratingsByRoute(trips.map((t) => t.routeId));

    return trips
      .filter((t) => {
        const hour = (t.departAt.getUTCHours() + 7) % 24; // Việt Nam UTC+7, không đổi giờ theo mùa
        return (q.hourFrom === undefined || hour >= q.hourFrom) && (q.hourTo === undefined || hour <= q.hourTo);
      })
      .map((t) => ({
        id: t.id,
        routeId: t.routeId,
        departAt: t.departAt,
        arriveAt: t.arriveAt,
        basePrice: t.basePrice,
        busType: t.bus.busType,
        operatorName: t.route.operator.name,
        originCity: t.route.originCity,
        destinationCity: t.route.destinationCity,
        availableSeats: t._count.tripSeats,
        // F20: điểm đánh giá trung bình của tuyến (null = chưa có đánh giá)
        rating: ratings.get(t.routeId)?.avg ?? null,
        ratingCount: ratings.get(t.routeId)?.count ?? 0,
      }));
  }

  /** F20: điểm trung bình (làm tròn 1 chữ số) và số đánh giá theo tuyến */
  private async ratingsByRoute(routeIds: number[]): Promise<Map<number, { avg: number; count: number }>> {
    const ids = [...new Set(routeIds)];
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ route_id: number; avg: number; count: bigint }[]>(Prisma.sql`
      SELECT t.route_id, AVG(r.rating)::float AS avg, COUNT(*) AS count
      FROM reviews r JOIN trips t ON t.id = r.trip_id
      WHERE t.route_id IN (${Prisma.join(ids)})
      GROUP BY t.route_id`);
    return new Map(rows.map((r) => [r.route_id, { avg: Math.round(r.avg * 10) / 10, count: Number(r.count) }]));
  }

  /** F20: 20 đánh giá gần nhất của tuyến mà chuyến này chạy, kèm điểm trung bình; tên người đánh giá được che bớt */
  async tripReviews(tripId: number) {
    const trip = await this.prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw notFound('chuyến');
    const where = { trip: { routeId: trip.routeId } };
    const [reviews, agg] = await Promise.all([
      this.prisma.review.findMany({
        where,
        include: { user: { select: { fullName: true } }, trip: { select: { departAt: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.review.aggregate({ where, _avg: { rating: true }, _count: true }),
    ]);
    return {
      average: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : null,
      count: agg._count,
      reviews: reviews.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
        tripDate: r.trip.departAt,
        author: `${r.user.fullName.trim().split(/\s+/).slice(-1)[0]} ***`,
      })),
    };
  }

  async getTrip(id: number) {
    const trip = await this.prisma.trip.findUnique({
      where: { id },
      include: {
        route: { include: { stops: { orderBy: { orderNo: 'asc' } } } },
        bus: { select: { busType: true, plateNumber: true } },
      },
    });
    if (!trip) throw notFound('chuyến');
    return trip;
  }
}
