import { Transform } from 'class-transformer';
import { ValidateIf } from 'class-validator';

/** Số lớn nhất của cột INTEGER trong PostgreSQL; vượt quá thì truy vấn báo lỗi 500 */
export const INT4_MAX = 2_147_483_647;

/** Được bỏ trống trường này, nhưng không được gửi null (cột NOT NULL) */
export const IsOmittable = () => ValidateIf((_o, v) => v !== undefined);

/** Cắt khoảng trắng hai đầu trước khi kiểm tra độ dài */
export const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
