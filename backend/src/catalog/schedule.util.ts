import { StopType } from '@prisma/client';

/** Hai lịch chạy hằng ngày của một xe có chồng giờ không (kể cả chuyến chạy qua đêm) */
export function dailyOverlap(a: { departTime: string; durationMinutes: number }, b: { departTime: string; durationMinutes: number }): boolean {
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const gap = (from: string, to: string) => (min(to) - min(from) + 1440) % 1440;
  return gap(a.departTime, b.departTime) < a.durationMinutes || gap(b.departTime, a.departTime) < b.durationMinutes;
}

/** Điểm dừng phải đúng hành trình: đón trước trả, số phút không lùi lại. Trả về câu báo lỗi, null = hợp lệ. */
export function checkStopOrder(stops: { type: StopType; name: string; orderNo: number; offsetMinutes?: number }[]): string | null {
  const list = [...stops].sort((a, b) => a.orderNo - b.orderNo);
  if (new Set(list.map((s) => s.orderNo)).size !== list.length) return 'Số thứ tự điểm dừng bị trùng';
  if (list[0]?.type !== StopType.PICKUP) return 'Điểm đầu tiên của tuyến phải là điểm đón';
  if (list[list.length - 1].type !== StopType.DROPOFF) return 'Điểm cuối cùng của tuyến phải là điểm trả';
  for (let i = 1; i < list.length; i++) {
    if ((list[i].offsetMinutes ?? 0) < (list[i - 1].offsetMinutes ?? 0)) return `Số phút của "${list[i].name}" không được nhỏ hơn điểm đứng trước nó`;
  }
  if ((list[list.length - 1].offsetMinutes ?? 0) <= (list[0].offsetMinutes ?? 0)) return 'Điểm trả cuối phải có số phút lớn hơn điểm đón đầu';
  return null;
}
