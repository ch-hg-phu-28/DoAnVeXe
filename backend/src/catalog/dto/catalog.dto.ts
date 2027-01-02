import { OmitType, PartialType } from '@nestjs/swagger';
import { StopType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { INT4_MAX, IsOmittable, Trim } from '../../common/validation';

export class StopDto {
  /** Khi sửa tuyến: id của điểm đang có, để vé đã bán giữ đúng điểm đón/trả. Bỏ trống = điểm mới */
  @IsOmittable() @IsInt() @Min(1) @Max(INT4_MAX) id?: number;
  @Trim() @IsString() @Length(2, 200) name: string;
  @Trim() @IsString() @Length(2, 300) address: string;
  @IsEnum(StopType) type: StopType;
  /** Thứ tự trên tuyến, bắt đầu từ 1 */
  @IsInt() @Min(1) @Max(INT4_MAX) orderNo: number;
  /** Số phút so với giờ xuất bến */
  @IsOmittable() @IsInt() @Min(0) @Max(INT4_MAX) offsetMinutes?: number;
}

export class CreateRouteDto {
  @IsOptional() @IsInt() @Max(INT4_MAX) operatorId?: number;
  @Trim() @IsString() @Length(2, 100) originCity: string;
  @Trim() @IsString() @Length(2, 100) destinationCity: string;
  /** null = xóa trống */
  @IsOptional() @IsInt() @Min(1) @Max(INT4_MAX) distanceKm?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(INT4_MAX) durationMinutes?: number | null;

  @ValidateNested({ each: true })
  @Type(() => StopDto)
  @ArrayMinSize(2, { message: 'Tuyến cần ít nhất 1 điểm đón và 1 điểm trả' })
  @ArrayMaxSize(50)
  stops: StopDto[];
}

/** Sửa tuyến: gửi stops thì phải gửi đủ mọi điểm, điểm không có trong danh sách sẽ bị xóa */
export class UpdateRouteDto extends PartialType(OmitType(CreateRouteDto, ['operatorId'] as const), { skipNullProperties: false }) {
  /** false = ngừng bán tuyến */
  @IsOmittable() @IsBoolean() isActive?: boolean;
}

export class ListRoutesQuery {
  /** 1 = gồm cả tuyến ngừng bán (chỉ có tác dụng với quản trị) */
  @IsOptional() @IsString() all?: string;
}

export class CreateSeatLayoutDto {
  @Trim() @IsString() @Length(2, 100) name: string;
  @IsInt() @Min(1) @Max(2) floors: number;
  @IsInt() @Min(1) @Max(20) rows: number;
  @IsInt() @Min(1) @Max(6) cols: number;
}

export class UpdateSeatDto {
  /** F10: ghế chỉ bán cho hành khách nữ */
  @IsBoolean() femaleOnly: boolean;
}

export class CreateBusDto {
  @IsOptional() @IsInt() @Max(INT4_MAX) operatorId?: number;
  @Trim() @IsString() @Length(4, 20) plateNumber: string;
  /** Ví dụ: Giường nằm 36 chỗ, Limousine 9 chỗ */
  @Trim() @IsString() @Length(2, 100) busType: string;
  @IsInt() @Max(INT4_MAX) seatLayoutId: number;
}

export class UpdateBusDto extends PartialType(OmitType(CreateBusDto, ['operatorId'] as const), { skipNullProperties: false }) {}

export class CreateTripDto {
  @IsInt() @Max(INT4_MAX) routeId: number;
  @IsInt() @Max(INT4_MAX) busId: number;
  /** ISO 8601, nên ghi rõ múi giờ: 2026-12-01T22:00:00+07:00 */
  @IsISO8601({ strict: true }) departAt: string;
  @IsISO8601({ strict: true }) arriveAt: string;
  /** Giá vé (VNĐ) */
  @IsInt() @Min(1000, { message: 'Giá vé tối thiểu 1.000đ' }) @Max(INT4_MAX) basePrice: number;
}

/** F27: lịch chạy hằng ngày */
export class ScheduleDto {
  @IsInt() @Max(INT4_MAX) routeId: number;
  @IsInt() @Max(INT4_MAX) busId: number;
  /** Giờ khởi hành theo giờ Việt Nam, dạng HH:mm */
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Giờ dạng HH:mm' }) departTime: string;
  @IsInt() @Min(10) @Max(48 * 60) durationMinutes: number;
  @IsInt() @Min(1000, { message: 'Giá vé tối thiểu 1.000đ' }) @Max(INT4_MAX) basePrice: number;
}

export class UpdateScheduleDto {
  /** false = tạm ngừng lịch, chuyến đã tạo giữ nguyên */
  @IsOmittable() @IsBoolean() isActive?: boolean;
  @IsOmittable() @IsInt() @Min(1000, { message: 'Giá vé tối thiểu 1.000đ' }) @Max(INT4_MAX) basePrice?: number;
}

export class GenerateTripsDto {
  /** Tạo chuyến cho bao nhiêu ngày tới, tính cả hôm nay */
  @IsInt() @Min(1) @Max(60) days: number;
}

export class SearchTripsDto {
  /** Điểm đi, ví dụ "Hồ Chí Minh" */
  @IsString() @Length(2, 100) from: string;
  /** Điểm đến, ví dụ "Đà Lạt" */
  @IsString() @Length(2, 100) to: string;
  /** Ngày đi theo giờ Việt Nam, dạng YYYY-MM-DD */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày phải có dạng YYYY-MM-DD' }) date: string;
  /** Lọc theo giờ khởi hành từ (0–23) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(23) hourFrom?: number;
  /** Lọc theo giờ khởi hành đến (0–23) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(23) hourTo?: number;
}
