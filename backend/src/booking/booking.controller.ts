import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { AuthUser, CurrentUser, Public, Roles } from '../common/decorators/auth.decorators';
import { BookingService } from './booking.service';
import { BlockSeatDto, CancelTripDto, ChangeTripDto, CheckInDto, CounterBookingDto, CreateBookingDto, HoldSeatsDto, ListBookingsQuery, LookupBookingDto, ReviewDto, TripsOfDayQuery } from './dto/booking.dto';

@ApiTags('Sơ đồ ghế & giữ ghế')
@ApiBearerAuth()
@Controller('trips/:tripId')
export class SeatsController {
  constructor(private readonly booking: BookingService) {}

  /** Sơ đồ ghế kèm trạng thái: AVAILABLE, HELD, HELD_BY_ME, SOLD, BLOCKED */
  @Public()
  @ApiOperation({ summary: 'F08: sơ đồ ghế kèm trạng thái, ghế dành cho nữ' })
  @Get('seats')
  seatMap(@Param('tripId', ParseIntPipe) tripId: number, @CurrentUser() user?: AuthUser) {
    return this.booking.seatMap(tripId, user?.id);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'F09: giữ ghế' })
  @Post('holds')
  hold(@Param('tripId', ParseIntPipe) tripId: number, @Body() dto: HoldSeatsDto, @CurrentUser() user: AuthUser) {
    return this.booking.holdSeats(tripId, dto.seatIds, user.id);
  }

  @ApiOperation({ summary: 'F09: nhả ghế đang giữ' })
  @Delete('holds')
  release(@Param('tripId', ParseIntPipe) tripId: number, @Body() dto: HoldSeatsDto, @CurrentUser() user: AuthUser) {
    return this.booking.releaseSeats(tripId, dto.seatIds, user.id);
  }

  @Roles(Role.ADMIN)
  @HttpCode(200)
  @ApiOperation({ summary: 'F26: khóa / mở ghế không bán trên một chuyến [ADMIN]' })
  @Post('seats/:seatId/block')
  block(@Param('tripId', ParseIntPipe) tripId: number, @Param('seatId', ParseIntPipe) seatId: number, @Body() dto: BlockSeatDto) {
    return this.booking.blockSeat(tripId, seatId, dto.blocked);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F27: hủy chuyến, ghi hoàn 100% và email báo khách [ADMIN]' })
  @Patch('cancel')
  cancelTrip(@Param('tripId', ParseIntPipe) tripId: number, @Body() dto: CancelTripDto) {
    return this.booking.cancelTrip(tripId, dto.reason?.trim() || undefined);
  }
}

@ApiTags('Đặt vé')
@ApiBearerAuth()
@Controller('bookings')
export class BookingController {
  constructor(private readonly booking: BookingService) {}

  @ApiOperation({ summary: 'F07, F10, F11: tạo đơn đặt vé từ ghế đang giữ' })
  @Post()
  create(@Body() dto: CreateBookingDto, @CurrentUser() user: AuthUser) {
    return this.booking.createBooking(user.id, dto);
  }

  /** "Vé của tôi" */
  @ApiOperation({ summary: 'F16: vé của tôi' })
  @Get('me')
  mine(@CurrentUser() user: AuthUser) {
    return this.booking.listMine(user.id);
  }

  /** Tra cứu vé không cần đăng nhập (mã vé + SĐT). Giới hạn tần suất để chống dò mã. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({ summary: 'F17: tra cứu vé bằng mã vé và số điện thoại' })
  @Post('lookup')
  lookup(@Body() dto: LookupBookingDto) {
    return this.booking.lookup(dto.code, dto.phone);
  }

  @Roles(Role.ADMIN, Role.STAFF)
  @ApiOperation({ summary: 'F28: danh sách đơn, tìm và lọc [ADMIN, STAFF]' })
  @Get()
  adminList(@Query() q: ListBookingsQuery) {
    return this.booking.adminList(q);
  }

  @Roles(Role.ADMIN, Role.STAFF)
  @ApiOperation({ summary: 'F28: số đơn và tổng tiền theo trạng thái [ADMIN, STAFF]' })
  @Get('summary')
  adminSummary(@Query() q: ListBookingsQuery) {
    return this.booking.adminSummary(q);
  }

  @Roles(Role.ADMIN)
  @HttpCode(200)
  @ApiOperation({ summary: 'F28: ghi nhận đã hoàn tiền cho đơn chờ hoàn [ADMIN]' })
  @Post(':code/refunded')
  refunded(@Param('code') code: string) {
    return this.booking.markRefunded(code);
  }

  @ApiOperation({ summary: 'Chi tiết đơn đặt vé' })
  @Get(':code')
  get(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.booking.getForUser(code, user);
  }

  /** F15: tải vé PDF đã thanh toán. Chủ vé (đăng nhập) hoặc ai có mã vé + ?phone= (giới hạn tần suất để chống dò mã) */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'F15: tải vé PDF' })
  @Get(':code/pdf')
  async pdf(@Param('code') code: string, @Query('phone') phone: string | undefined, @CurrentUser() user: AuthUser | undefined, @Res() res: Response) {
    const buf = await this.booking.ticketPdf(code, user, phone);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ve-${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}.pdf"`);
    res.end(buf);
  }

  @HttpCode(200)
  @ApiOperation({ summary: 'F18: hủy vé' })
  @Post(':code/cancel')
  cancel(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.booking.cancel(code, user);
  }

  /** F19: đổi sang chuyến khác cùng tuyến, trước giờ chạy ít nhất 12 giờ, giá bằng hoặc rẻ hơn */
  @HttpCode(200)
  @Post(':code/change')
  change(@Param('code') code: string, @CurrentUser() user: AuthUser, @Body() dto: ChangeTripDto) {
    return this.booking.changeTrip(code, user, dto);
  }

  /** F20: đánh giá chuyến đi (vé của chính mình, đã thanh toán, chuyến đã đến nơi, mỗi đơn 1 lần) */
  @ApiOperation({ summary: 'F20: đánh giá chuyến đi' })
  @Post(':code/review')
  review(@Param('code') code: string, @CurrentUser() user: AuthUser, @Body() dto: ReviewDto) {
    return this.booking.review(code, user, dto);
  }
}

@ApiTags('Quầy nhân viên')
@ApiBearerAuth()
@Roles(Role.STAFF, Role.ADMIN)
@Controller('staff')
export class StaffController {
  constructor(private readonly booking: BookingService) {}

  /** Chuyến trong ngày (?date=YYYY-MM-DD, giờ Việt Nam) để chọn bán vé / soát vé */
  @ApiOperation({ summary: 'F23, F24: chuyến trong ngày [ADMIN, STAFF]' })
  @Get('trips')
  trips(@Query() q: TripsOfDayQuery) {
    return this.booking.tripsOfDay(q.date);
  }

  /** F23: bán vé tại quầy, thu tiền mặt (ghế phải được nhân viên giữ trước qua POST /trips/:id/holds) */
  @ApiOperation({ summary: 'F23: bán vé tại quầy, thu tiền mặt [ADMIN, STAFF]' })
  @Post('bookings')
  counter(@Body() dto: CounterBookingDto, @CurrentUser() user: AuthUser) {
    return this.booking.counterSale(user.id, dto);
  }

  /** F24: danh sách hành khách của chuyến */
  @ApiOperation({ summary: 'F24: danh sách hành khách của chuyến [ADMIN, STAFF]' })
  @Get('trips/:tripId/passengers')
  manifest(@Param('tripId', ParseIntPipe) tripId: number) {
    return this.booking.manifest(tripId);
  }

  /** F24: soát vé lên xe (mã vé hoặc nội dung QR) */
  @HttpCode(200)
  @ApiOperation({ summary: 'F24: soát vé lên xe [ADMIN, STAFF]' })
  @Post('checkin')
  checkIn(@Body() dto: CheckInDto) {
    return this.booking.checkIn(dto.code);
  }
}
