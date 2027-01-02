import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookingChannel, BookingStatus, Gender, PaymentStatus, Prisma, Role, StopType, TripSeatStatus, TripStatus } from '@prisma/client';
import { AuthUser } from '../common/decorators/auth.decorators';
import { AppException, ErrorCode, notFound } from '../common/errors';
import { generateTicketCode, maskPhone } from '../common/ticket-code';
import { CouponsService } from '../coupons/coupons.module';
import { bookingCancelledEmail, ticketChangedEmail, tripCancelledEmail } from '../mail/mail-templates';
import { MailService } from '../mail/mail.service';
import { vnDayRange } from '../catalog/seat-layout.util';
import { PrismaService } from '../prisma/prisma.service';
import { SeatsGateway } from '../realtime/seats.gateway';
import { canChange, CHANGE_MIN_HOURS, quoteCancel } from './cancel-policy';
import { ChangeTripDto, CounterBookingDto, CreateBookingDto, ListBookingsQuery, ReviewDto } from './dto/booking.dto';
import { HoldService } from './hold.service';
import { parseTicketCode, qrPng, renderTicketPdf, ticketEmailHtml, TicketView } from './ticket.util';

export const MAX_SEATS_PER_BOOKING = 5;

const BOOKING_INCLUDE = {
  trip: { include: { route: { include: { operator: true } }, bus: true } },
  pickupStop: true,
  dropoffStop: true,
  items: { include: { tripSeat: { include: { seat: true } } }, orderBy: { id: 'asc' } },
  coupon: { select: { code: true } },
  review: { select: { rating: true, comment: true } },
} satisfies Prisma.BookingInclude;
type BookingFull = Prisma.BookingGetPayload<{ include: typeof BOOKING_INCLUDE }>;

/** actorId: người đang giữ ghế (khách hoặc nhân viên quầy); ownerId: chủ đơn (null với vé bán tại quầy) */
interface CreateOpts {
  actorId: number;
  ownerId: number | null;
  channel: BookingChannel;
  soldById: number | null;
}

/** Đã thu tiền nhưng không giao được vé: ghế không còn hoặc mã giảm giá hết lượt */
class CannotIssueError extends Error {}

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);
  private readonly holdTtl: number;
  private readonly paymentTtl: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly holds: HoldService,
    private readonly gateway: SeatsGateway,
    private readonly mail: MailService,
    private readonly coupons: CouponsService,
    config: ConfigService,
  ) {
    this.holdTtl = Number(config.get('HOLD_TTL_SECONDS') ?? 600);
    this.paymentTtl = Number(config.get('PAYMENT_TTL_SECONDS') ?? 480);
  }

  // ---------------- Sơ đồ ghế & giữ ghế ----------------

  async seatMap(tripId: number, userId?: number) {
    const trip = await this.prisma.trip.findUnique({
      where: { id: tripId },
      include: {
        route: true,
        bus: { include: { layout: true } },
        tripSeats: { include: { seat: true }, orderBy: { seatId: 'asc' } },
      },
    });
    if (!trip) throw notFound('chuyến');
    const holders = await this.holds.holders(tripId, trip.tripSeats.map((ts) => ts.seatId));

    return {
      trip: {
        id: trip.id,
        departAt: trip.departAt,
        arriveAt: trip.arriveAt,
        basePrice: trip.basePrice,
        status: trip.status,
        originCity: trip.route.originCity,
        destinationCity: trip.route.destinationCity,
        busType: trip.bus.busType,
      },
      layout: { floors: trip.bus.layout.floors, rows: trip.bus.layout.rows, cols: trip.bus.layout.cols },
      holdTtlSeconds: this.holdTtl,
      seats: trip.tripSeats.map((ts, i) => {
        let status: string = ts.status;
        if (ts.status === TripSeatStatus.AVAILABLE && holders[i] !== null) {
          status = holders[i] === userId ? 'HELD_BY_ME' : 'HELD';
        }
        return { seatId: ts.seatId, code: ts.seat.code, floor: ts.seat.floor, rowNo: ts.seat.rowNo, colNo: ts.seat.colNo, femaleOnly: ts.seat.femaleOnly, status };
      }),
    };
  }

  async holdSeats(tripId: number, seatIds: number[], userId: number) {
    await this.assertBookableTrip(tripId);
    const tripSeats = await this.prisma.tripSeat.findMany({ where: { tripId } });
    const byId = new Map(tripSeats.map((ts) => [ts.seatId, ts]));
    for (const seatId of seatIds) {
      const ts = byId.get(seatId);
      if (!ts) throw new AppException(ErrorCode.SEAT_NOT_FOUND, 'Ghế không thuộc chuyến này', HttpStatus.NOT_FOUND, { seatId });
      if (ts.status !== TripSeatStatus.AVAILABLE) {
        throw new AppException(ErrorCode.SEAT_TAKEN, 'Ghế đã được bán', HttpStatus.CONFLICT, { seatId });
      }
    }

    // Giới hạn tổng số ghế một người giữ trên một chuyến (chống giữ ghế ảo).
    const allIds = tripSeats.map((ts) => ts.seatId);
    const holders = await this.holds.holders(tripId, allIds);
    const alreadyMine = allIds.filter((id, i) => holders[i] === userId && !seatIds.includes(id)).length;
    if (alreadyMine + seatIds.length > MAX_SEATS_PER_BOOKING) {
      throw new AppException(ErrorCode.TOO_MANY_SEATS, `Mỗi lần chỉ được giữ tối đa ${MAX_SEATS_PER_BOOKING} ghế`);
    }

    await this.holds.holdAll(tripId, seatIds, userId, this.holdTtl);
    this.gateway.emitSeats(tripId, seatIds, 'HELD');
    return { tripId, seatIds, expiresInSeconds: this.holdTtl };
  }

  async releaseSeats(tripId: number, seatIds: number[], userId: number) {
    const released = await this.holds.release(tripId, seatIds, userId);
    this.gateway.emitSeats(tripId, released, 'AVAILABLE');
    return { tripId, releasedSeatIds: released };
  }

  // ---------------- Đặt vé ----------------

  async createBooking(userId: number, dto: CreateBookingDto) {
    return this.createInternal(dto, { actorId: userId, ownerId: userId, channel: BookingChannel.ONLINE, soldById: null });
  }

  /**
   * F23: bán vé tại quầy, thu tiền mặt. Nhân viên giữ ghế trước (POST /trips/:id/holds) như khách,
   * rồi tạo đơn không gắn tài khoản khách, ghi một khoản thanh toán tiền mặt và xuất vé ngay.
   */
  async counterSale(staffId: number, dto: CounterBookingDto) {
    const created = await this.createInternal(
      { ...dto, contactEmail: dto.contactEmail ?? '' },
      { actorId: staffId, ownerId: null, channel: BookingChannel.COUNTER, soldById: staffId },
    );
    const booking = await this.prisma.booking.findUniqueOrThrow({ where: { code: created.code } });
    await this.prisma.payment.create({
      data: { bookingId: booking.id, provider: 'cash', txnRef: `${booking.code}-CASH`, amount: booking.totalAmount, status: 'SUCCESS', paidAt: new Date() },
    });
    return this.confirmPaid(booking.id);
  }

  private async createInternal(dto: CreateBookingDto, opts: CreateOpts) {
    if (dto.seatIds.length > MAX_SEATS_PER_BOOKING) {
      throw new AppException(ErrorCode.TOO_MANY_SEATS, `Mỗi đơn tối đa ${MAX_SEATS_PER_BOOKING} ghế`);
    }
    const trip = await this.assertBookableTrip(dto.tripId);
    await this.assertStops(trip.routeId, dto.pickupStopId, dto.dropoffStopId);

    const holders = await this.holds.holders(dto.tripId, dto.seatIds);
    const notMine = dto.seatIds.filter((_, i) => holders[i] !== opts.actorId);
    if (notMine.length) {
      throw new AppException(ErrorCode.SEAT_NOT_HELD, 'Hết thời gian giữ ghế hoặc ghế không do bạn giữ, vui lòng chọn lại', HttpStatus.CONFLICT, {
        seatIds: notMine,
      });
    }

    const tripSeats = await this.prisma.tripSeat.findMany({ where: { tripId: dto.tripId, seatId: { in: dto.seatIds } }, include: { seat: true } });
    if (tripSeats.length !== dto.seatIds.length || tripSeats.some((ts) => ts.status !== TripSeatStatus.AVAILABLE)) {
      throw new AppException(ErrorCode.SEAT_TAKEN, 'Có ghế đã được bán, vui lòng chọn lại', HttpStatus.CONFLICT);
    }

    const seatOrder = new Map(dto.seatIds.map((id, i) => [id, i]));
    const genderOf = (seatId: number) => dto.passengerGenders?.[seatOrder.get(seatId) ?? -1] ?? null;
    this.assertFemaleSeats(tripSeats.map((ts) => ({ seat: ts.seat, gender: genderOf(ts.seatId) })));

    const subtotal = trip.basePrice * tripSeats.length;
    const quote = dto.couponCode ? await this.coupons.quote(dto.couponCode, subtotal) : null;

    // Giữ ghế lâu hơn thời hạn thanh toán để tiền về rồi ghế vẫn còn (khó khăn #13).
    await this.holds.extend(dto.tripId, dto.seatIds, opts.actorId, this.paymentTtl + 120);

    const expiresAt = new Date(Date.now() + this.paymentTtl * 1000);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const booking = await this.prisma.$transaction(async (tx) => {
          await this.lockOpenTrip(tx, dto.tripId);
          // Khóa các dòng ghế rồi mới kiểm tra: bấm đặt nhiều lần cùng lúc cho một ghế chỉ tạo được một đơn
          const ids = tripSeats.map((ts) => ts.id);
          const locked = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM trip_seats WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
          if (locked.some((s) => s.status !== TripSeatStatus.AVAILABLE)) {
            throw new AppException(ErrorCode.SEAT_TAKEN, 'Có ghế đã được bán, vui lòng chọn lại', HttpStatus.CONFLICT);
          }
          await this.assertNoPendingBooking(ids, tx);
          // Giữ lượt mã ngay khi tạo đơn để khách không bị báo hết lượt sau khi đã trả tiền
          if (quote && !(await this.coupons.reserve(tx, quote.coupon.id))) {
            throw new AppException(ErrorCode.COUPON_INVALID, 'Mã giảm giá đã hết lượt sử dụng', HttpStatus.BAD_REQUEST);
          }
          return tx.booking.create({
            data: {
              code: generateTicketCode(),
              userId: opts.ownerId,
              channel: opts.channel,
              soldById: opts.soldById,
              tripId: dto.tripId,
              pickupStopId: dto.pickupStopId,
              dropoffStopId: dto.dropoffStopId,
              contactName: dto.contactName,
              contactPhone: dto.contactPhone,
              contactEmail: dto.contactEmail.toLowerCase(),
              couponId: quote?.coupon.id,
              couponReserved: !!quote,
              discountAmount: quote?.discount ?? 0,
              totalAmount: subtotal - (quote?.discount ?? 0),
              expiresAt,
              items: {
                create: tripSeats.map((ts) => ({
                  tripSeatId: ts.id,
                  price: trip.basePrice,
                  passengerName: dto.passengerNames?.[seatOrder.get(ts.seatId) ?? -1] ?? null,
                  gender: genderOf(ts.seatId),
                })),
              },
            },
            include: BOOKING_INCLUDE,
          });
        });
        return this.view(booking);
      } catch (e) {
        const isCodeClash = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        if (!isCodeClash || attempt === 2) throw e;
      }
    }
    throw new Error('unreachable');
  }

  /**
   * Gọi khi cổng thanh toán báo thành công. Ghi ghế thành SOLD bằng câu lệnh cập nhật có điều kiện
   * (chỉ ghế còn AVAILABLE) trong transaction; thiếu ghế nào thì hủy cả transaction → NEEDS_REFUND.
   */
  async confirmPaid(bookingId: number) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId }, include: BOOKING_INCLUDE });
    if (!booking) throw notFound('đơn đặt vé');
    if (booking.status === BookingStatus.PAID) return this.view(booking);

    const tripSeatIds = booking.items.map((i) => i.tripSeatId);
    const seatIds = booking.items.map((i) => i.tripSeat.seatId);
    let status: BookingStatus;
    try {
      const issued = await this.prisma.$transaction(async (tx) => {
        // Khóa đơn rồi đọc lại: hai thông báo thanh toán đến cùng lúc chỉ xử lý một lần
        await this.lockBooking(tx, booking.id);
        const current = await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { status: true, couponReserved: true, trip: { select: { status: true } } } });
        if (current.status === BookingStatus.PAID) return false;
        // Khách đã hủy đơn rồi tiền mới về: không tự xuất vé, chuyển sang chờ hoàn tiền
        if (current.status === BookingStatus.CANCELLED) throw new CannotIssueError('đơn đã hủy');
        // F27: nhà xe đã hủy chuyến
        if (current.trip.status === TripStatus.CANCELLED) throw new CannotIssueError('chuyến đã hủy');

        const res = await tx.tripSeat.updateMany({
          where: { id: { in: tripSeatIds }, status: TripSeatStatus.AVAILABLE },
          data: { status: TripSeatStatus.SOLD, bookingId: booking.id },
        });
        if (res.count !== tripSeatIds.length) throw new CannotIssueError('ghế không còn');
        // Tiền về sau khi đơn hết hạn: lượt mã có thể đã bị thu hồi, phải giữ lại được mới giao vé
        if (booking.couponId && !current.couponReserved && !(await this.coupons.reserve(tx, booking.couponId))) {
          throw new CannotIssueError('mã giảm giá hết lượt');
        }
        await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.PAID, couponReserved: !!booking.couponId } });
        return true;
      });
      if (!issued) return this.view({ ...booking, status: BookingStatus.PAID });
      status = BookingStatus.PAID;
    } catch (e) {
      if (!(e instanceof CannotIssueError)) throw e;
      await this.prisma.$transaction(async (tx) => {
        await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.NEEDS_REFUND } });
        await this.coupons.release(tx, booking);
      });
      status = BookingStatus.NEEDS_REFUND;
      this.logger.warn(`Đơn ${booking.code} đã thanh toán nhưng không giao được vé (${e.message}) → cần hoàn tiền`);
    }

    if (status === BookingStatus.PAID) {
      await this.holds.forceRelease(booking.tripId, seatIds);
      this.gateway.emitSeats(booking.tripId, seatIds, 'SOLD');
      // Gửi email không chặn kết quả thanh toán; lỗi chỉ ghi log (MailService cũng tự bắt lỗi SMTP)
      this.sendTicketEmail(booking).catch((e) => this.logger.error(`Không gửi được email vé ${booking.code}: ${e instanceof Error ? e.message : e}`));
    } else if (booking.userId ?? booking.soldById) {
      const released = await this.holds.release(booking.tripId, seatIds, (booking.userId ?? booking.soldById)!);
      this.gateway.emitSeats(booking.tripId, released, 'AVAILABLE');
    }
    return this.view({ ...booking, status });
  }

  // ---------------- Xem, tra cứu, hủy ----------------

  async listMine(userId: number) {
    const rows = await this.prisma.booking.findMany({ where: { userId }, include: BOOKING_INCLUDE, orderBy: { createdAt: 'desc' } });
    return rows.map((b) => this.view(b));
  }

  async getForUser(code: string, user: AuthUser) {
    const booking = await this.prisma.booking.findUnique({ where: { code }, include: BOOKING_INCLUDE });
    if (!booking || !this.canManage(booking, user)) throw notFound('vé'); // không tiết lộ vé của người khác có tồn tại
    return this.view(booking);
  }

  /** Tra cứu không cần đăng nhập: phải đúng cả mã vé và số điện thoại. */
  async lookup(code: string, phone: string) {
    const booking = await this.prisma.booking.findUnique({ where: { code: code.trim().toUpperCase() }, include: BOOKING_INCLUDE });
    if (!booking || booking.contactPhone !== phone) throw notFound('vé với mã và số điện thoại này');
    return this.view(booking, true);
  }

  /** Vé PDF (F15): chủ vé, nhân viên/quản trị, hoặc người biết mã vé + số điện thoại */
  async ticketPdf(code: string, user?: AuthUser, phone?: string) {
    const b = await this.prisma.booking.findUnique({ where: { code: code.trim().toUpperCase() }, include: BOOKING_INCLUDE });
    const allowed = b && ((user && this.canManage(b, user)) || (phone && b.contactPhone === phone));
    if (!b || !allowed) throw notFound('vé'); // không cho biết vé của người khác có tồn tại hay không
    if (b.status !== BookingStatus.PAID) throw new AppException(ErrorCode.CONFLICT, 'Chỉ tải được vé đã thanh toán', HttpStatus.CONFLICT);
    return renderTicketPdf(this.ticketData(b));
  }

  /** Dữ liệu in trên vé (PDF và email) */
  private ticketData(b: BookingFull): TicketView {
    return {
      code: b.code,
      status: b.status,
      totalAmount: b.totalAmount,
      contactName: b.contactName,
      contactPhone: b.contactPhone,
      trip: {
        departAt: b.trip.departAt,
        arriveAt: b.trip.arriveAt,
        originCity: b.trip.route.originCity,
        destinationCity: b.trip.route.destinationCity,
        operatorName: b.trip.route.operator.name,
        busType: b.trip.bus.busType,
        plateNumber: b.trip.bus.plateNumber,
      },
      pickupStop: b.pickupStop,
      dropoffStop: b.dropoffStop,
      seats: b.items.map((i) => ({ code: i.tripSeat.seat.code, passengerName: i.passengerName, price: i.price })),
    };
  }

  /** F14: email vé điện tử có mã QR, gửi sau khi thanh toán thành công */
  private async sendTicketEmail(b: BookingFull) {
    if (!b.contactEmail) return; // vé bán tại quầy, khách không để lại email
    await this.mail.send({
      to: b.contactEmail,
      subject: `Vé điện tử ${b.code} – ${b.trip.route.originCity} → ${b.trip.route.destinationCity}`,
      html: ticketEmailHtml(this.ticketData(b)),
      images: [{ cid: 'qr', filename: `qr-${b.code}.png`, content: await qrPng(b.code) }],
    });
  }

  /** F20: đánh giá chuyến đi – chỉ chủ vé, vé đã thanh toán, chuyến đã đến nơi, mỗi đơn 1 lần */
  async review(code: string, user: AuthUser, dto: ReviewDto) {
    const b = await this.prisma.booking.findUnique({ where: { code }, include: { trip: true, review: true } });
    if (!b || b.userId !== user.id) throw notFound('vé');
    if (b.status !== BookingStatus.PAID || b.trip.arriveAt > new Date()) {
      throw new AppException(ErrorCode.REVIEW_NOT_ALLOWED, 'Chỉ đánh giá được sau khi chuyến đi kết thúc', HttpStatus.CONFLICT);
    }
    if (b.review) throw new AppException(ErrorCode.REVIEW_NOT_ALLOWED, 'Bạn đã đánh giá chuyến này rồi', HttpStatus.CONFLICT);
    try {
      const r = await this.prisma.review.create({
        data: { bookingId: b.id, tripId: b.tripId, userId: user.id, rating: dto.rating, comment: dto.comment?.trim() || null },
      });
      return { rating: r.rating, comment: r.comment, createdAt: r.createdAt };
    } catch (e) {
      // Gửi 2 lần cùng lúc: UNIQUE(booking_id) chặn bản thứ hai
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppException(ErrorCode.REVIEW_NOT_ALLOWED, 'Bạn đã đánh giá chuyến này rồi', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  async cancel(code: string, user: AuthUser) {
    const booking = await this.prisma.booking.findUnique({ where: { code }, include: BOOKING_INCLUDE });
    if (!booking || !this.canManage(booking, user)) throw notFound('vé');
    const seatIds = booking.items.map((i) => i.tripSeat.seatId);

    if (booking.status === BookingStatus.PENDING_PAYMENT) {
      const updated = await this.prisma.$transaction(async (tx) => {
        await this.assertUnchanged(tx, booking);
        await this.coupons.release(tx, booking);
        return tx.booking.update({
          where: { id: booking.id },
          data: { status: BookingStatus.CANCELLED, cancelledAt: new Date() },
          include: BOOKING_INCLUDE,
        });
      });
      if (booking.userId ?? booking.soldById) {
        const released = await this.holds.release(booking.tripId, seatIds, (booking.userId ?? booking.soldById)!);
        this.gateway.emitSeats(booking.tripId, released, 'AVAILABLE');
      }
      return this.view(updated);
    }

    if (booking.status !== BookingStatus.PAID) {
      throw new AppException(ErrorCode.BOOKING_NOT_CANCELLABLE, 'Vé ở trạng thái này không hủy được', HttpStatus.CONFLICT);
    }
    const quote = quoteCancel(booking.totalAmount, booking.trip.departAt);
    if (!quote.allowed) {
      throw new AppException(ErrorCode.BOOKING_NOT_CANCELLABLE, 'Đã quá thời hạn hủy vé theo chính sách', HttpStatus.CONFLICT, quote);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.assertUnchanged(tx, booking);
      await tx.tripSeat.updateMany({
        where: { bookingId: booking.id },
        data: { status: TripSeatStatus.AVAILABLE, bookingId: null },
      });
      await this.coupons.release(tx, booking);
      return tx.booking.update({
        where: { id: booking.id },
        data: { status: BookingStatus.CANCELLED, cancelledAt: new Date(), refundAmount: (booking.refundAmount ?? 0) + quote.refund }, // cộng phần đã hoàn khi đổi vé (F19)
        include: BOOKING_INCLUDE,
      });
    });
    this.gateway.emitSeats(booking.tripId, seatIds, 'AVAILABLE');
    // F33: email xác nhận hủy vé và số tiền hoàn (không chờ, lỗi gửi mail không làm hỏng việc hủy)
    const m = bookingCancelledEmail(
      { code: updated.code, contactName: updated.contactName, originCity: updated.trip.route.originCity, destinationCity: updated.trip.route.destinationCity, departAt: updated.trip.departAt },
      quote.refund,
      quote.fee,
    );
    if (updated.contactEmail) this.mail.send({ to: updated.contactEmail, ...m }).catch((e) => this.logger.error(`Không gửi được email hủy vé ${updated.code}: ${e instanceof Error ? e.message : e}`));
    // TODO: gọi cổng thanh toán hoàn tiền quote.refund và cập nhật Payment → REFUNDED.
    return { ...this.view(updated), cancelFee: quote.fee, feePercent: quote.feePercent };
  }

  /**
   * F19: đổi vé sang chuyến khác cùng tuyến. Quy tắc mẫu: vé đã thanh toán, chưa lên xe, trước giờ chạy ít nhất
   * CHANGE_MIN_HOURS giờ, đúng số ghế và ghế mới do người đổi đang giữ. Chuyến mới rẻ hơn thì ghi phần chênh lệch
   * được hoàn; đắt hơn thì chưa hỗ trợ (cần luồng trả thêm tiền). Mã vé, điểm đón/trả và hành khách giữ nguyên.
   */
  async changeTrip(code: string, user: AuthUser, dto: ChangeTripDto) {
    const reject = (msg: string) => new AppException(ErrorCode.BOOKING_NOT_CHANGEABLE, msg, HttpStatus.CONFLICT);
    const booking = await this.prisma.booking.findUnique({ where: { code }, include: BOOKING_INCLUDE });
    if (!booking || !this.canManage(booking, user)) throw notFound('vé');
    if (booking.status !== BookingStatus.PAID) throw reject('Chỉ đổi được vé đã thanh toán');
    if (booking.items.some((i) => i.checkedInAt)) throw reject('Khách đã lên xe, vé không đổi được');
    if (!canChange(booking.trip.departAt)) throw reject(`Chỉ đổi được vé trước giờ khởi hành ít nhất ${CHANGE_MIN_HOURS} giờ`);
    if (dto.tripId === booking.tripId) throw reject('Hãy chọn một chuyến khác');
    const trip = await this.assertBookableTrip(dto.tripId);
    if (trip.routeId !== booking.trip.routeId) throw reject('Chỉ đổi sang chuyến cùng tuyến');
    if (dto.seatIds.length !== booking.items.length) throw reject(`Vui lòng chọn đúng ${booking.items.length} ghế ở chuyến mới`);

    const holders = await this.holds.holders(dto.tripId, dto.seatIds);
    if (holders.some((h) => h !== user.id)) {
      throw new AppException(ErrorCode.SEAT_NOT_HELD, 'Hết thời gian giữ ghế ở chuyến mới, vui lòng chọn lại', HttpStatus.CONFLICT);
    }
    const found = await this.prisma.tripSeat.findMany({ where: { tripId: dto.tripId, seatId: { in: dto.seatIds } }, include: { seat: true } });
    if (found.length !== dto.seatIds.length) throw new AppException(ErrorCode.SEAT_NOT_FOUND, 'Ghế không thuộc chuyến này', HttpStatus.NOT_FOUND);
    // Ghế dành cho nữ xếp cho hành khách nữ trước, các ghế còn lại theo thứ tự đã chọn
    const picked = dto.seatIds.map((id) => found.find((ts) => ts.seatId === id)!);
    const forFemale = picked.filter((ts) => ts.seat.femaleOnly);
    const others = picked.filter((ts) => !ts.seat.femaleOnly);
    const seats = booking.items
      .map((item) => (item.gender === Gender.FEMALE ? forFemale.shift() : undefined))
      .map((ts) => ts ?? others.shift() ?? forFemale.shift()!);
    this.assertFemaleSeats(seats.map((ts, i) => ({ seat: ts.seat, gender: booking.items[i].gender })));
    await this.assertNoPendingBooking(seats.map((ts) => ts.id));

    const oldSubtotal = booking.items.reduce((sum, i) => sum + i.price, 0);
    const newSubtotal = trip.basePrice * seats.length;
    if (newSubtotal > oldSubtotal) throw reject('Chuyến mới đắt hơn vé cũ. Hiện chỉ đổi được sang chuyến cùng giá hoặc rẻ hơn.');
    const discount = Math.min(booking.discountAmount, newSubtotal);
    const total = newSubtotal - discount;
    const refund = booking.totalAmount - total;

    const oldSeatIds = booking.items.map((i) => i.tripSeat.seatId);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockOpenTrip(tx, dto.tripId);
      // Khóa đơn rồi đọc lại: đổi hai lần hoặc vừa đổi vừa hủy cùng lúc thì chỉ một thao tác thành công
      await this.lockBooking(tx, booking.id);
      const current = await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { status: true, tripId: true, items: { select: { checkedInAt: true } } } });
      if (current.status !== BookingStatus.PAID || current.tripId !== booking.tripId || current.items.some((i) => i.checkedInAt)) {
        throw reject('Vé vừa được thay đổi, vui lòng tải lại trang');
      }
      await tx.tripSeat.updateMany({ where: { bookingId: booking.id }, data: { status: TripSeatStatus.AVAILABLE, bookingId: null } });
      const res = await tx.tripSeat.updateMany({
        where: { id: { in: seats.map((ts) => ts.id) }, status: TripSeatStatus.AVAILABLE },
        data: { status: TripSeatStatus.SOLD, bookingId: booking.id },
      });
      if (res.count !== seats.length) throw new AppException(ErrorCode.SEAT_TAKEN, 'Có ghế ở chuyến mới vừa được bán, vui lòng chọn lại', HttpStatus.CONFLICT);
      for (const [i, item] of booking.items.entries()) {
        await tx.bookingItem.update({ where: { id: item.id }, data: { tripSeatId: seats[i].id, price: trip.basePrice } });
      }
      return tx.booking.update({
        where: { id: booking.id },
        data: {
          tripId: dto.tripId,
          changedFromTripId: booking.tripId,
          discountAmount: discount,
          totalAmount: total,
          refundAmount: refund > 0 ? (booking.refundAmount ?? 0) + refund : booking.refundAmount,
          reminderSentAt: null, // chuyến mới phải được nhắc lịch lại (F33)
        },
        include: BOOKING_INCLUDE,
      });
    });

    await this.holds.forceRelease(dto.tripId, dto.seatIds);
    this.gateway.emitSeats(dto.tripId, dto.seatIds, 'SOLD');
    this.gateway.emitSeats(booking.tripId, oldSeatIds, 'AVAILABLE');
    if (updated.contactEmail) {
      const m = ticketChangedEmail(
        { code: updated.code, contactName: updated.contactName, originCity: updated.trip.route.originCity, destinationCity: updated.trip.route.destinationCity, departAt: updated.trip.departAt },
        booking.trip.departAt,
        -refund,
        updated.items.map((i) => i.tripSeat.seat.code),
      );
      this.mail.send({ to: updated.contactEmail, ...m }).catch((e) => this.logger.error(`Không gửi được email đổi vé ${updated.code}: ${e instanceof Error ? e.message : e}`));
    }
    return this.view(updated);
  }

  // ---------------- Quản trị đơn và chuyến (F26, F27, F28) ----------------

  private adminWhere(q: ListBookingsQuery): Prisma.BookingWhereInput {
    let createdAt: Prisma.DateTimeFilter | undefined;
    if (q.from || q.to) {
      const day = (ymd: string) => {
        try {
          return vnDayRange(ymd);
        } catch {
          throw new AppException(ErrorCode.VALIDATION_FAILED, 'Ngày không hợp lệ');
        }
      };
      createdAt = { gte: q.from && day(q.from).start, lt: q.to && day(q.to).end };
    }
    const text = q.q?.trim();
    return {
      tripId: q.tripId,
      channel: q.channel,
      createdAt,
      OR: text
        ? [{ code: { contains: text.toUpperCase() } }, { contactPhone: { contains: text } }, { contactName: { contains: text, mode: 'insensitive' } }]
        : undefined,
    };
  }

  /** Đơn quá hạn trả tiền vẫn ghi PENDING_PAYMENT trong database nên phải tách theo expiresAt */
  private statusWhere(status?: BookingStatus): Prisma.BookingWhereInput {
    const now = new Date();
    if (status === BookingStatus.PENDING_PAYMENT) return { status, expiresAt: { gt: now } };
    if (status === BookingStatus.EXPIRED) return { AND: [{ OR: [{ status }, { status: BookingStatus.PENDING_PAYMENT, expiresAt: { lte: now } }] }] };
    return { status };
  }

  async adminList(q: ListBookingsQuery) {
    const rows = await this.prisma.booking.findMany({
      where: { ...this.adminWhere(q), ...this.statusWhere(q.status) },
      include: BOOKING_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((b) => this.view(b));
  }

  /** Số đơn và tổng tiền theo từng trạng thái, cùng bộ lọc với danh sách (bỏ qua lọc trạng thái) */
  async adminSummary(q: ListBookingsQuery) {
    const where = this.adminWhere(q);
    return Promise.all(
      Object.values(BookingStatus).map(async (status) => {
        const r = await this.prisma.booking.aggregate({ where: { ...where, ...this.statusWhere(status) }, _count: true, _sum: { totalAmount: true } });
        return { status, count: r._count, amount: r._sum.totalAmount ?? 0 };
      }),
    );
  }

  /** F28: quản trị đã chuyển trả tiền cho đơn chờ hoàn (tiền về nhưng không giao được vé) */
  async markRefunded(code: string) {
    const booking = await this.prisma.booking.findUnique({ where: { code } });
    if (!booking) throw notFound('vé');
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockBooking(tx, booking.id);
      const now = await tx.booking.findUniqueOrThrow({ where: { id: booking.id } });
      if (now.status !== BookingStatus.NEEDS_REFUND) throw new AppException(ErrorCode.CONFLICT, 'Đơn không ở trạng thái chờ hoàn tiền', HttpStatus.CONFLICT);
      await tx.payment.updateMany({ where: { bookingId: booking.id, status: PaymentStatus.SUCCESS }, data: { status: PaymentStatus.REFUNDED } });
      return tx.booking.update({
        where: { id: booking.id },
        data: { status: BookingStatus.CANCELLED, cancelledAt: now.cancelledAt ?? new Date(), refundAmount: (now.refundAmount ?? 0) + now.totalAmount },
        include: BOOKING_INCLUDE,
      });
    });
    return this.view(updated);
  }

  /** F26: khóa / mở ghế không bán trên một chuyến (ghế hỏng, giữ cho phụ xe) */
  async blockSeat(tripId: number, seatId: number, blocked: boolean) {
    await this.assertBookableTrip(tripId);
    if (blocked && (await this.holds.holders(tripId, [seatId]))[0] !== null) {
      throw new AppException(ErrorCode.CONFLICT, 'Ghế đang có người giữ, chưa khóa được', HttpStatus.CONFLICT);
    }
    const status = blocked ? TripSeatStatus.BLOCKED : TripSeatStatus.AVAILABLE;
    await this.prisma.$transaction(async (tx) => {
      const [ts] = await tx.$queryRaw<{ id: number; status: string }[]>`
        SELECT id, status::text AS status FROM trip_seats WHERE trip_id = ${tripId} AND seat_id = ${seatId} FOR UPDATE`;
      if (!ts) throw new AppException(ErrorCode.SEAT_NOT_FOUND, 'Ghế không thuộc chuyến này', HttpStatus.NOT_FOUND);
      if (ts.status === TripSeatStatus.SOLD) throw new AppException(ErrorCode.CONFLICT, 'Ghế đã bán, không khóa được', HttpStatus.CONFLICT);
      // Khách đang trả tiền cho ghế này mà bị khóa thì tiền về sẽ không giao được vé
      if (blocked) await this.assertNoPendingBooking([ts.id], tx);
      await tx.tripSeat.update({ where: { id: ts.id }, data: { status } });
    });
    this.gateway.emitSeats(tripId, [seatId], blocked ? 'SOLD' : 'AVAILABLE');
    return { tripId, seatId, status };
  }

  /**
   * F27: nhà xe hủy chuyến. Vé đã trả tiền bị hủy và ghi hoàn 100%, đơn chờ thanh toán bị hủy, khách nhận email.
   * Khóa chuyến trước rồi khóa mọi đơn của chuyến: đơn vừa tạo, vừa đổi sang hoặc vừa trả tiền đều không bị sót.
   */
  async cancelTrip(tripId: number, reason?: string) {
    if (!(await this.prisma.trip.findUnique({ where: { id: tripId } }))) throw notFound('chuyến');
    const bookings = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM trips WHERE id = ${tripId} FOR UPDATE`;
        const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
        if (trip.status !== TripStatus.SCHEDULED || trip.departAt <= new Date()) {
          throw new AppException(ErrorCode.CONFLICT, 'Chuyến đã khởi hành hoặc đã bị hủy', HttpStatus.CONFLICT);
        }
        await tx.trip.update({ where: { id: tripId }, data: { status: TripStatus.CANCELLED } });
        await tx.$queryRaw`SELECT id FROM bookings WHERE trip_id = ${tripId} ORDER BY id FOR UPDATE`;
        const list = await tx.booking.findMany({
          where: { tripId, status: { in: [BookingStatus.PAID, BookingStatus.PENDING_PAYMENT] } },
          include: BOOKING_INCLUDE,
          orderBy: { id: 'asc' },
        });
        for (const b of list) {
          await this.coupons.release(tx, b);
          await tx.booking.update({
            where: { id: b.id },
            data: {
              status: BookingStatus.CANCELLED,
              cancelledAt: new Date(),
              refundAmount: b.status === BookingStatus.PAID ? (b.refundAmount ?? 0) + b.totalAmount : b.refundAmount, // cộng phần đã hoàn khi đổi vé (F19)
            },
          });
        }
        await tx.tripSeat.updateMany({ where: { tripId, status: TripSeatStatus.SOLD }, data: { status: TripSeatStatus.AVAILABLE, bookingId: null } });
        return list;
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
    const now = new Date();
    const paid = bookings.filter((b) => b.status === BookingStatus.PAID);
    const waiting = bookings.filter((b) => b.status === BookingStatus.PENDING_PAYMENT && b.expiresAt > now);
    const toMail = [...paid, ...waiting].filter((b) => b.contactEmail);
    // Gửi lần lượt ở phía sau, không bắt quản trị chờ; lỗi từng email đã được MailService ghi lại
    void (async () => {
      for (const b of toMail) {
        const m = tripCancelledEmail(
          { code: b.code, contactName: b.contactName, originCity: b.trip.route.originCity, destinationCity: b.trip.route.destinationCity, departAt: b.trip.departAt },
          b.status === BookingStatus.PAID ? b.totalAmount : 0,
          reason,
        );
        await this.mail.send({ to: b.contactEmail, ...m });
      }
    })().catch((e) => this.logger.error(`Gửi email báo hủy chuyến ${tripId} lỗi: ${e instanceof Error ? e.message : e}`));
    return { tripId, refundedBookings: paid.length, refundAmount: paid.reduce((n, b) => n + b.totalAmount, 0), unpaidBookings: waiting.length, emails: toMail.length };
  }

  // ---------------- Quầy nhân viên (F23, F24) ----------------

  /** Chuyến chạy trong một ngày (giờ Việt Nam), kèm số ghế đã bán, để nhân viên chọn chuyến bán vé / soát vé */
  async tripsOfDay(date: string) {
    const start = new Date(`${date}T00:00:00+07:00`);
    if (Number.isNaN(start.getTime())) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Ngày không hợp lệ');
    const end = new Date(start.getTime() + 86_400_000);
    const trips = await this.prisma.trip.findMany({
      where: { departAt: { gte: start, lt: end } },
      include: { route: true, bus: true, _count: { select: { tripSeats: true } } },
      orderBy: { departAt: 'asc' },
    });
    const seats = await this.prisma.tripSeat.groupBy({
      by: ['tripId', 'status'],
      where: { tripId: { in: trips.map((t) => t.id) }, status: { not: TripSeatStatus.AVAILABLE } },
      _count: true,
    });
    const count = (tripId: number, status: TripSeatStatus) => seats.find((r) => r.tripId === tripId && r.status === status)?._count ?? 0;
    return trips.map((t) => ({
      id: t.id,
      departAt: t.departAt,
      arriveAt: t.arriveAt,
      basePrice: t.basePrice,
      status: t.status,
      originCity: t.route.originCity,
      destinationCity: t.route.destinationCity,
      busType: t.bus.busType,
      plateNumber: t.bus.plateNumber,
      totalSeats: t._count.tripSeats,
      soldSeats: count(t.id, TripSeatStatus.SOLD),
      blockedSeats: count(t.id, TripSeatStatus.BLOCKED),
    }));
  }

  /** F24: danh sách hành khách đã thanh toán của chuyến, kèm trạng thái lên xe */
  async manifest(tripId: number) {
    const trip = await this.prisma.trip.findUnique({ where: { id: tripId }, include: { route: true, bus: true } });
    if (!trip) throw notFound('chuyến');
    const items = await this.prisma.bookingItem.findMany({
      where: { booking: { tripId, status: BookingStatus.PAID } },
      include: { tripSeat: { include: { seat: true } }, booking: { include: { pickupStop: true, dropoffStop: true } } },
      orderBy: { tripSeat: { seat: { code: 'asc' } } },
    });
    return {
      trip: { id: trip.id, departAt: trip.departAt, originCity: trip.route.originCity, destinationCity: trip.route.destinationCity, busType: trip.bus.busType, plateNumber: trip.bus.plateNumber },
      total: items.length,
      checkedIn: items.filter((i) => i.checkedInAt).length,
      passengers: items.map((i) => ({
        itemId: i.id,
        code: i.booking.code,
        seat: i.tripSeat.seat.code,
        name: i.passengerName ?? i.booking.contactName,
        phone: i.booking.contactPhone,
        channel: i.booking.channel,
        pickup: i.booking.pickupStop.name,
        dropoff: i.booking.dropoffStop.name,
        checkedInAt: i.checkedInAt,
      })),
    };
  }

  /** F24: soát vé lên xe bằng mã vé hoặc nội dung QR (DVX|<mã>). Soát lại vé đã soát thì báo alreadyCheckedIn. */
  async checkIn(raw: string) {
    const code = parseTicketCode(raw);
    const b = await this.prisma.booking.findUnique({ where: { code }, include: BOOKING_INCLUDE });
    if (!b) throw notFound(`vé ${code}`);
    if (b.status !== BookingStatus.PAID) {
      throw new AppException(ErrorCode.CONFLICT, `Vé ${code} chưa thanh toán hoặc đã hủy`, HttpStatus.CONFLICT);
    }
    const already = b.items.every((i) => i.checkedInAt);
    if (!already) await this.prisma.bookingItem.updateMany({ where: { bookingId: b.id, checkedInAt: null }, data: { checkedInAt: new Date() } });
    const fresh = await this.prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: BOOKING_INCLUDE });
    return { alreadyCheckedIn: already, ticket: this.view(fresh) };
  }

  /** Dùng cho module thanh toán: lấy đơn của chính người dùng để tạo thanh toán. */
  async getPayable(code: string, userId: number) {
    const booking = await this.prisma.booking.findUnique({ where: { code } });
    if (!booking || booking.userId !== userId) throw notFound('vé');
    if (booking.status !== BookingStatus.PENDING_PAYMENT || booking.expiresAt <= new Date()) {
      throw new AppException(ErrorCode.BOOKING_NOT_PAYABLE, 'Đơn không còn ở trạng thái chờ thanh toán hoặc đã hết hạn', HttpStatus.CONFLICT);
    }
    return booking;
  }

  // ---------------- Hàm phụ ----------------

  /** Khóa dòng đơn tới hết transaction: các thao tác đổi trạng thái cùng một đơn phải chờ nhau */
  private async lockBooking(tx: Prisma.TransactionClient, bookingId: number) {
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
  }

  /** Khóa đơn rồi đọc lại: tiền vừa về, vừa đổi chuyến hoặc vừa hủy ở nơi khác thì không hủy theo dữ liệu cũ */
  private async assertUnchanged(tx: Prisma.TransactionClient, booking: { id: number; status: BookingStatus; tripId: number }) {
    await this.lockBooking(tx, booking.id);
    const now = await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { status: true, tripId: true } });
    if (now.status !== booking.status || now.tripId !== booking.tripId) {
      throw new AppException(ErrorCode.BOOKING_NOT_CANCELLABLE, 'Đơn vừa được thay đổi, vui lòng tải lại trang', HttpStatus.CONFLICT);
    }
  }

  /** Giữ chuyến không bị hủy tới hết transaction (cancelTrip phải chờ), chuyến đã hủy thì dừng ngay */
  private async lockOpenTrip(tx: Prisma.TransactionClient, tripId: number) {
    const [t] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM trips WHERE id = ${tripId} FOR SHARE`;
    if (t?.status !== TripStatus.SCHEDULED) throw new AppException(ErrorCode.TRIP_NOT_BOOKABLE, 'Chuyến đã khởi hành hoặc đã bị hủy', HttpStatus.CONFLICT);
  }

  private async assertBookableTrip(tripId: number) {
    const trip = await this.prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw notFound('chuyến');
    if (trip.status !== TripStatus.SCHEDULED || trip.departAt <= new Date()) {
      throw new AppException(ErrorCode.TRIP_NOT_BOOKABLE, 'Chuyến đã khởi hành hoặc đã bị hủy', HttpStatus.CONFLICT);
    }
    return trip;
  }

  private async assertStops(routeId: number, pickupId: number, dropoffId: number) {
    const stops = await this.prisma.stop.findMany({ where: { routeId, id: { in: [pickupId, dropoffId] } } });
    const pickup = stops.find((s) => s.id === pickupId);
    const dropoff = stops.find((s) => s.id === dropoffId);
    const ok =
      pickup &&
      dropoff &&
      pickup.type !== StopType.DROPOFF &&
      dropoff.type !== StopType.PICKUP &&
      pickup.orderNo < dropoff.orderNo;
    if (!ok) throw new AppException(ErrorCode.INVALID_STOP, 'Điểm đón hoặc điểm trả không hợp lệ cho tuyến này');
  }

  /** F10: hành khách ngồi ghế dành cho nữ phải khai giới tính Nữ */
  private assertFemaleSeats(list: { seat: { code: string; femaleOnly: boolean }; gender: Gender | null }[]) {
    const wrong = list.filter((x) => x.seat.femaleOnly && x.gender !== Gender.FEMALE).map((x) => x.seat.code);
    if (wrong.length) {
      throw new AppException(ErrorCode.FEMALE_ONLY_SEAT, `Ghế ${wrong.join(', ')} dành cho nữ. Hãy chọn giới tính Nữ cho hành khách ngồi ghế này hoặc chọn ghế khác.`, HttpStatus.BAD_REQUEST, {
        seatCodes: wrong,
      });
    }
  }

  /** Không cho một ghế nằm trong đơn chờ thanh toán khác (tránh trả tiền 2 lần) */
  private async assertNoPendingBooking(tripSeatIds: number[], tx: Prisma.TransactionClient = this.prisma) {
    const pending = await tx.bookingItem.findFirst({
      where: { tripSeatId: { in: tripSeatIds }, booking: { status: BookingStatus.PENDING_PAYMENT, expiresAt: { gt: new Date() } } },
      include: { booking: { select: { code: true } } },
    });
    if (pending) {
      throw new AppException(ErrorCode.CONFLICT, 'Ghế đang nằm trong một đơn chờ thanh toán', HttpStatus.CONFLICT, { bookingCode: pending.booking.code });
    }
  }

  private canManage(booking: { userId: number | null }, user: AuthUser) {
    return booking.userId === user.id || user.role === Role.ADMIN || user.role === Role.STAFF;
  }

  private view(b: BookingFull, publicView = false) {
    const now = new Date();
    const expired = b.status === BookingStatus.PENDING_PAYMENT && b.expiresAt <= now;
    return {
      code: b.code,
      status: expired ? BookingStatus.EXPIRED : b.status,
      subtotal: b.totalAmount + b.discountAmount,
      discountAmount: b.discountAmount,
      couponCode: b.coupon?.code ?? null,
      totalAmount: b.totalAmount,
      refundAmount: b.refundAmount,
      expiresAt: b.expiresAt,
      createdAt: b.createdAt,
      channel: b.channel,
      contactName: b.contactName,
      contactPhone: publicView ? maskPhone(b.contactPhone) : b.contactPhone,
      contactEmail: publicView ? undefined : b.contactEmail,
      trip: {
        id: b.trip.id,
        routeId: b.trip.routeId,
        departAt: b.trip.departAt,
        arriveAt: b.trip.arriveAt,
        originCity: b.trip.route.originCity,
        destinationCity: b.trip.route.destinationCity,
        busType: b.trip.bus.busType,
        plateNumber: b.trip.bus.plateNumber,
      },
      pickupStop: { id: b.pickupStop.id, name: b.pickupStop.name, address: b.pickupStop.address },
      dropoffStop: { id: b.dropoffStop.id, name: b.dropoffStop.name, address: b.dropoffStop.address },
      seats: b.items.map((i) => ({
        seatId: i.tripSeat.seatId,
        code: i.tripSeat.seat.code,
        passengerName: i.passengerName,
        gender: publicView ? undefined : i.gender,
        price: i.price,
        checkedInAt: i.checkedInAt,
      })),
      // F19: đổi được sang chuyến khác (đã thanh toán, chưa lên xe, còn ít nhất 12 giờ)
      canChange: !publicView && b.status === BookingStatus.PAID && b.items.every((i) => !i.checkedInAt) && canChange(b.trip.departAt),
      // F20: chủ vé đánh giá được khi vé đã thanh toán, chuyến đã đến nơi và chưa đánh giá
      canReview: !publicView && b.userId !== null && b.status === BookingStatus.PAID && b.trip.arriveAt <= now && !b.review,
      review: b.review ? { rating: b.review.rating, comment: b.review.comment } : null,
    };
  }
}
