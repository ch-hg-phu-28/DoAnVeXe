// Kiểu dữ liệu khớp với phản hồi của backend (xem /api/docs)

export type Role = 'CUSTOMER' | 'STAFF' | 'ADMIN';
export type Gender = 'MALE' | 'FEMALE' | 'OTHER';

export interface User {
  id: number;
  fullName: string;
  email: string;
  phone: string;
  role: Role;
}

/** F04: hành khách thường đi */
export interface SavedPassenger {
  id: number;
  fullName: string;
  phone: string | null;
  gender: Gender | null;
  age: number | null;
}

/** F29: dòng trong danh sách người dùng của quản trị */
export interface AdminUser extends User {
  isLocked: boolean;
  createdAt: string;
  _count: { bookings: number };
}

/** F21: chuyến chatbot tìm được (POST /chat trả về trong trips) */
export interface ChatTrip {
  id: number;
  originCity: string;
  destinationCity: string;
  departAt: string;
  busType: string;
  basePrice: number;
  availableSeats: number;
}

/** Điểm đón/trả của tuyến (GET /routes, GET /trips/:id) */
export interface Stop {
  id: number;
  name: string;
  address: string;
  type: 'PICKUP' | 'DROPOFF' | 'BOTH';
  orderNo: number;
  /** Số phút so với giờ xuất bến */
  offsetMinutes: number;
}

/** GET /routes */
export interface RouteInfo {
  id: number;
  operatorId: number;
  originCity: string;
  destinationCity: string;
  distanceKm: number | null;
  durationMinutes: number | null;
  isActive: boolean;
  stops: Stop[];
}

/** Chuyến trong ngày cho nhân viên và quản trị (GET /staff/trips?date=) */
export interface StaffTrip {
  id: number;
  departAt: string;
  arriveAt: string;
  basePrice: number;
  status: string;
  originCity: string;
  destinationCity: string;
  busType: string;
  plateNumber: string;
  totalSeats: number;
  soldSeats: number;
  /** F26: ghế nhà xe khóa không bán */
  blockedSeats: number;
}

/** F05: một dòng kết quả GET /trips?from=&to=&date= */
export interface TripSummary {
  id: number;
  routeId: number;
  departAt: string;
  arriveAt: string;
  basePrice: number;
  busType: string;
  operatorName: string;
  originCity: string;
  destinationCity: string;
  availableSeats: number;
  /** F20: điểm đánh giá trung bình của tuyến (null = chưa có) */
  rating: number | null;
  ratingCount: number;
}

/** F20: đánh giá gần đây của tuyến (GET /trips/:id/reviews) */
export interface ReviewList {
  average: number | null;
  count: number;
  reviews: { id: number; rating: number; comment: string | null; createdAt: string; tripDate: string; author: string }[];
}

/** Chi tiết chuyến (GET /trips/:id) */
export interface TripDetail {
  id: number;
  routeId: number;
  departAt: string;
  arriveAt: string;
  basePrice: number;
  status: string;
  route: { originCity: string; destinationCity: string; distanceKm: number | null; durationMinutes: number | null; stops: Stop[] };
  bus: { busType: string; plateNumber: string };
}

/** Trạng thái ghế trên sơ đồ (F08) */
export type SeatStatus = 'AVAILABLE' | 'HELD' | 'HELD_BY_ME' | 'SOLD' | 'BLOCKED';

export interface Seat {
  seatId: number;
  code: string;
  floor: number;
  rowNo: number;
  colNo: number;
  /** F10: ghế chỉ bán cho hành khách nữ */
  femaleOnly: boolean;
  status: SeatStatus;
}

/** GET /trips/:id/seats */
export interface SeatMap {
  trip: { id: number; departAt: string; arriveAt: string; basePrice: number; busType: string; originCity: string; destinationCity: string; status: string };
  layout: { floors: number; rows: number; cols: number };
  holdTtlSeconds: number;
  seats: Seat[];
}

/** Ghế đã giữ + điểm đón/trả, chuyển từ sơ đồ ghế sang trang nhập thông tin (F09, F11) */
export interface PickedSeats {
  tripId: number;
  seatIds: number[];
  seatCodes: string[];
  /** F10: ghế thứ i có phải ghế dành cho nữ không */
  femaleOnly: boolean[];
  price: number;
  pickupStopId: number;
  dropoffStopId: number;
  /** Hết hạn giữ ghế (ms) */
  expiresAt: number;
}

export type BookingStatus = 'PENDING_PAYMENT' | 'PAID' | 'CANCELLED' | 'EXPIRED' | 'PAYMENT_FAILED' | 'NEEDS_REFUND';

/** Đơn đặt vé backend trả về (POST /bookings, GET /bookings/me, POST /bookings/lookup) */
export interface Booking {
  code: string;
  status: BookingStatus;
  subtotal: number;
  discountAmount: number;
  couponCode: string | null;
  totalAmount: number;
  refundAmount: number | null;
  expiresAt: string;
  createdAt: string;
  /** ONLINE: khách tự đặt · COUNTER: nhân viên bán tại quầy (F23) */
  channel?: 'ONLINE' | 'COUNTER';
  contactName: string;
  contactPhone: string;
  contactEmail?: string;
  trip: { id: number; routeId: number; departAt: string; arriveAt: string; originCity: string; destinationCity: string; busType: string; plateNumber: string };
  pickupStop: { id: number; name: string; address: string };
  dropoffStop: { id: number; name: string; address: string };
  /** checkedInAt: lúc soát vé lên xe (F24) */
  seats: { seatId: number; code: string; passengerName: string | null; gender?: Gender | null; price: number; checkedInAt?: string | null }[];
  /** Có khi vừa hủy vé đã thanh toán */
  cancelFee?: number;
  feePercent?: number;
  /** F19: đổi được sang chuyến khác (đã thanh toán, còn ít nhất 12 giờ) */
  canChange?: boolean;
  /** F20: đánh giá được (đã thanh toán, chuyến đã đến nơi, chưa đánh giá) */
  canReview?: boolean;
  review?: { rating: number; comment: string | null } | null;
}
