// Mọi giờ hiển thị theo giờ Việt Nam, bất kể máy người xem đặt múi giờ nào.
const TZ = 'Asia/Ho_Chi_Minh';

export const fmtDateTime = (iso: string) =>
  new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(new Date(iso));

/** "21/11/2026" theo giờ Việt Nam */
export const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ }).format(new Date(iso));

export const GENDER: Record<string, string> = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' };

export const ROLE_LABEL: Record<string, string> = { CUSTOMER: 'Khách hàng', STAFF: 'Nhân viên', ADMIN: 'Quản trị viên' };

/** "19:30" theo giờ Việt Nam */
export const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(new Date(iso));

/** "350.000đ" */
export const money = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
