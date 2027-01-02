import { BookingChannel, BookingStatus, Gender } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class HoldSeatsDto {
  /** Danh sách id ghế (seatId trong sơ đồ) */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsInt({ each: true })
  seatIds: number[];
}

export class CreateBookingDto {
  @IsInt() tripId: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsInt({ each: true })
  seatIds: number[];

  @IsInt() pickupStopId: number;
  @IsInt() dropoffStopId: number;

  @IsString() @Length(2, 100) contactName: string;
  @Matches(/^0\d{9}$/, { message: 'Số điện thoại phải gồm 10 số và bắt đầu bằng 0' }) contactPhone: string;
  @IsEmail() contactEmail: string;

  /** Tên hành khách theo thứ tự seatIds (không bắt buộc) */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  passengerNames?: string[];

  /** F10: giới tính hành khách theo thứ tự seatIds (null = không khai). Ghế dành cho nữ bắt buộc là FEMALE. */
  @IsOptional()
  @IsArray()
  @IsIn([...Object.values(Gender), null], { each: true })
  passengerGenders?: (Gender | null)[];

  /** Mã giảm giá (F12) */
  @IsOptional() @IsString() @Length(3, 20) couponCode?: string;
}

/** F23: bán vé tại quầy – email không bắt buộc, không áp mã giảm giá */
export class CounterBookingDto {
  @IsInt() tripId: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsInt({ each: true })
  seatIds: number[];

  @IsInt() pickupStopId: number;
  @IsInt() dropoffStopId: number;

  @IsString() @Length(2, 100) contactName: string;
  @Matches(/^0\d{9}$/, { message: 'Số điện thoại phải gồm 10 số và bắt đầu bằng 0' }) contactPhone: string;
  @IsOptional() @IsEmail() contactEmail?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  passengerNames?: string[];

  /** F10: giới tính hành khách theo thứ tự seatIds (null = không khai). Ghế dành cho nữ bắt buộc là FEMALE. */
  @IsOptional()
  @IsArray()
  @IsIn([...Object.values(Gender), null], { each: true })
  passengerGenders?: (Gender | null)[];
}

export class CheckInDto {
  /** Mã vé hoặc nội dung QR quét được (DVX|<mã vé>) */
  @IsString() @Length(6, 40) code: string;
}

export class TripsOfDayQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày theo dạng YYYY-MM-DD' }) date: string;
}

export class LookupBookingDto {
  /** Mã vé, ví dụ VE7K3QZ9MP */
  @IsString() @Length(6, 20) code: string;
  @Matches(/^0\d{9}$/, { message: 'Số điện thoại phải gồm 10 số và bắt đầu bằng 0' }) phone: string;
}

export class ListBookingsQuery {
  @IsOptional() @IsEnum(BookingStatus) status?: BookingStatus;
  @IsOptional() @Type(() => Number) @IsInt() tripId?: number;
  /** Mã vé, số điện thoại hoặc tên người liên hệ */
  @IsOptional() @IsString() @Length(0, 100) q?: string;
  @IsOptional() @IsEnum(BookingChannel) channel?: BookingChannel;
  /** Ngày đặt theo giờ Việt Nam, dạng YYYY-MM-DD */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày theo dạng YYYY-MM-DD' }) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày theo dạng YYYY-MM-DD' }) to?: string;
}

/** F26: khóa ghế không bán trên một chuyến */
export class BlockSeatDto {
  @IsBoolean() blocked: boolean;
}

/** F27: hủy chuyến, lý do được ghi trong email gửi khách */
export class CancelTripDto {
  @IsOptional() @IsString() @Length(0, 200) reason?: string;
}

/** F19: đổi vé sang chuyến khác cùng tuyến (ghế mới phải được giữ trước qua POST /trips/:id/holds) */
export class ChangeTripDto {
  @IsInt() tripId: number;

  /** Số ghế bằng số ghế của vé; ghế dành cho nữ được xếp cho hành khách nữ, ghế còn lại theo thứ tự */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsInt({ each: true })
  seatIds: number[];
}

/** F20: đánh giá chuyến đi */
export class ReviewDto {
  @IsInt() @Min(1) @Max(5) rating: number;
  @IsOptional() @IsString() @Length(0, 1000) comment?: string;
}
