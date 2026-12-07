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
  originCity: string;
  destinationCity: string;
  durationMinutes: number | null;
  isActive: boolean;
  stops: Stop[];
}

/** F05: một dòng kết quả GET /trips?from=&to=&date= */
export interface TripSummary {
  id: number;
  departAt: string;
  arriveAt: string;
  basePrice: number;
  busType: string;
  operatorName: string;
  originCity: string;
  destinationCity: string;
  availableSeats: number;
}
