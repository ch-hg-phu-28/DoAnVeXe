import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Module, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags, PartialType } from '@nestjs/swagger';
import { Coupon, Prisma, Role } from '@prisma/client';
import { IsBoolean, IsInt, IsISO8601, IsOptional, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import { Public, Roles } from '../common/decorators/auth.decorators';
import { AppException, ErrorCode, notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { describeRule, discountFor } from './coupon-rule';

/** Số lớn nhất của cột INTEGER trong PostgreSQL */
const INT4_MAX = 2_147_483_647;
/** Được bỏ trống nhưng không được gửi null (cột NOT NULL) */
const IsOmittable = () => ValidateIf((_o, v) => v !== undefined);

export class CouponDto {
  @Matches(/^[A-Z0-9]{3,20}$/, { message: 'Mã gồm 3–20 chữ in hoa hoặc số' }) code: string;
  @IsOptional() @IsString() @Length(0, 200) description?: string | null;
  /** Giảm theo % (1–100). Chỉ điền một trong hai: percent hoặc amount */
  @IsOptional() @IsInt() @Min(1) @Max(100) percent?: number | null;
  /** Giảm số tiền cố định (VNĐ) */
  @IsOptional() @IsInt() @Min(1000) @Max(INT4_MAX) amount?: number | null;
  /** Mức giảm tối đa (VNĐ), bỏ trống = không giới hạn */
  @IsOptional() @IsInt() @Min(1) @Max(INT4_MAX) maxDiscount?: number | null;
  /** Giá trị đơn tối thiểu (VNĐ) */
  @IsOmittable() @IsInt() @Min(0) @Max(INT4_MAX) minOrder?: number;
  /** Tổng số lượt dùng, bỏ trống = không giới hạn */
  @IsOptional() @IsInt() @Min(1) @Max(INT4_MAX) usageLimit?: number | null;
  @IsISO8601({ strict: true }) validFrom: string;
  @IsISO8601({ strict: true }) validTo: string;
  /** false = tạm ngừng mã */
  @IsOmittable() @IsBoolean() isActive?: boolean;
}
export class UpdateCouponDto extends PartialType(CouponDto, { skipNullProperties: false }) {}

export class CheckCouponDto {
  @IsString() @Length(3, 20) code: string;
  /** Tạm tính của đơn (VNĐ) */
  @IsInt() @Min(0) @Max(INT4_MAX) amount: number;
}

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Kiểm tra mã và tính số tiền giảm cho đơn có tạm tính `subtotal` (F12) */
  async quote(code: string, subtotal: number): Promise<{ coupon: Coupon; discount: number }> {
    const bad = (msg: string) => new AppException(ErrorCode.COUPON_INVALID, msg, HttpStatus.BAD_REQUEST);
    const where = { code: code.trim().toUpperCase() };
    let c = await this.prisma.coupon.findUnique({ where });
    const now = new Date();
    if (!c || !c.isActive) throw bad('Mã giảm giá không tồn tại hoặc đã tạm ngừng');
    if (now < c.validFrom) throw bad('Mã giảm giá chưa đến thời gian sử dụng');
    if (now > c.validTo) throw bad('Mã giảm giá đã hết hạn');
    if (subtotal < c.minOrder) throw bad(`Đơn tối thiểu ${c.minOrder.toLocaleString('vi-VN')}đ để dùng mã này`);
    if (c.usageLimit !== null && c.usedCount >= c.usageLimit) {
      const couponId = c.id;
      await this.prisma.$transaction((tx) => this.reclaimExpired(tx, couponId));
      c = await this.prisma.coupon.findUniqueOrThrow({ where });
      if (c.usageLimit !== null && c.usedCount >= c.usageLimit) throw bad('Mã giảm giá đã hết lượt sử dụng');
    }
    return { coupon: c, discount: discountFor(c, subtotal) };
  }

  /**
   * Giữ 1 lượt dùng mã ngay khi tạo đơn. Kiểm tra và tăng trong cùng một câu lệnh nên nhiều khách
   * đặt cùng lúc cũng không vượt usageLimit. Trả về false nếu mã đã hết lượt.
   */
  async reserve(tx: Prisma.TransactionClient, couponId: number): Promise<boolean> {
    const n = await tx.$executeRaw`
      UPDATE coupons SET used_count = used_count + 1
      WHERE id = ${couponId} AND (usage_limit IS NULL OR used_count < usage_limit)`;
    return n === 1;
  }

  /** Trả lại lượt đơn đang giữ (hủy đơn, không giao được vé). Gọi nhiều lần vẫn chỉ trả một lần. */
  async release(tx: Prisma.TransactionClient, booking: { id: number; couponId: number | null }): Promise<void> {
    if (!booking.couponId) return;
    const r = await tx.booking.updateMany({ where: { id: booking.id, couponReserved: true }, data: { couponReserved: false } });
    if (r.count) await tx.$executeRaw`UPDATE coupons SET used_count = GREATEST(used_count - 1, 0) WHERE id = ${booking.couponId}`;
  }

  /**
   * Thu hồi lượt của các đơn quá hạn thanh toán (đơn hết hạn vẫn là PENDING_PAYMENT trong database).
   * SKIP LOCKED: bỏ qua đơn đang được xác nhận thanh toán để không chờ nhau.
   */
  private async reclaimExpired(tx: Prisma.TransactionClient, couponId: number): Promise<void> {
    const freed = await tx.$executeRaw`
      UPDATE bookings SET coupon_reserved = false
      WHERE id IN (
        SELECT id FROM bookings
        WHERE coupon_id = ${couponId} AND coupon_reserved AND status = 'PENDING_PAYMENT'
          AND expires_at < (now() AT TIME ZONE 'UTC')
        ORDER BY id FOR UPDATE SKIP LOCKED)`;
    if (freed) await tx.$executeRaw`UPDATE coupons SET used_count = GREATEST(used_count - ${freed}::int, 0) WHERE id = ${couponId}`;
  }

  async list() {
    const rows = await this.prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map((c) => ({ ...c, rule: describeRule(c) }));
  }

  create(dto: CouponDto) {
    this.validate(dto);
    return this.prisma.coupon.create({ data: this.toData(dto) as Prisma.CouponCreateInput });
  }

  async update(id: number, dto: UpdateCouponDto) {
    const old = await this.prisma.coupon.findUnique({ where: { id } });
    if (!old) throw notFound('mã giảm giá');
    const changes = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    this.validate({ ...old, ...changes });
    return this.prisma.coupon.update({ where: { id }, data: this.toData(dto) });
  }

  private toData(dto: UpdateCouponDto): Prisma.CouponUpdateInput {
    return {
      ...dto,
      validFrom: dto.validFrom === undefined ? undefined : new Date(dto.validFrom),
      validTo: dto.validTo === undefined ? undefined : new Date(dto.validTo),
    };
  }

  private validate(d: { percent?: number | null; amount?: number | null; validFrom: string | Date; validTo: string | Date }) {
    const bad = (msg: string) => new AppException(ErrorCode.VALIDATION_FAILED, msg, HttpStatus.BAD_REQUEST);
    if (!d.percent === !d.amount) throw bad('Nhập một trong hai: % giảm hoặc số tiền giảm');
    if (new Date(d.validTo) <= new Date(d.validFrom)) throw bad('Ngày hết hạn phải sau ngày bắt đầu');
  }
}

@ApiTags('Mã giảm giá')
@ApiBearerAuth()
@Controller()
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  /** F12: khách kiểm tra mã trước khi đặt */
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'F12: kiểm tra mã giảm giá và số tiền được giảm' })
  @Post('coupons/check')
  async check(@Body() dto: CheckCouponDto) {
    const { coupon, discount } = await this.coupons.quote(dto.code, dto.amount);
    return { code: coupon.code, description: coupon.description, rule: describeRule(coupon), discount, total: dto.amount - discount };
  }

  /** F31: quản lý mã giảm giá */
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F31: danh sách mã giảm giá [ADMIN]' })
  @Get('admin/coupons')
  list() {
    return this.coupons.list();
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F31: tạo mã giảm giá [ADMIN]' })
  @Post('admin/coupons')
  create(@Body() dto: CouponDto) {
    return this.coupons.create(dto);
  }

  /** Sửa hoặc tạm ngừng mã (isActive=false) */
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F31: sửa hoặc tạm ngừng mã giảm giá [ADMIN]' })
  @Patch('admin/coupons/:id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCouponDto) {
    return this.coupons.update(id, dto);
  }
}

@Module({ controllers: [CouponsController], providers: [CouponsService], exports: [CouponsService] })
export class CouponsModule {}
