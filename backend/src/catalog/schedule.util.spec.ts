import { StopType } from '@prisma/client';
import { checkStopOrder, dailyOverlap } from './schedule.util';

const s = (departTime: string, durationMinutes: number) => ({ departTime, durationMinutes });
const p = (type: StopType, orderNo: number, offsetMinutes: number) => ({ type, name: `Điểm ${orderNo}`, orderNo, offsetMinutes });

describe('dailyOverlap', () => {
  it.each([
    [s('07:00', 420), s('13:00', 60), true],
    [s('07:00', 420), s('14:00', 60), false], // tới nơi rồi chạy tiếp ngay
    [s('22:00', 420), s('04:00', 60), true], // qua đêm
    [s('22:00', 420), s('05:00', 60), false],
    [s('08:00', 60), s('08:00', 60), true],
  ])('%j và %j → %s', (a, b, want) => {
    expect(dailyOverlap(a, b)).toBe(want);
    expect(dailyOverlap(b, a)).toBe(want);
  });
});

describe('checkStopOrder', () => {
  const { PICKUP, DROPOFF } = StopType;
  it('đón trước trả, số phút tăng dần là hợp lệ', () => expect(checkStopOrder([p(DROPOFF, 3, 60), p(PICKUP, 1, 0), p(PICKUP, 2, 20)])).toBeNull());
  it('điểm trả đứng đầu', () => expect(checkStopOrder([p(DROPOFF, 1, 0), p(PICKUP, 2, 20)])).toMatch(/điểm đón/));
  it('không có điểm trả ở cuối', () => expect(checkStopOrder([p(PICKUP, 1, 0), p(PICKUP, 2, 20)])).toMatch(/điểm trả/));
  it('số phút lùi lại', () => expect(checkStopOrder([p(PICKUP, 1, 0), p(PICKUP, 2, 50), p(DROPOFF, 3, 40)])).toMatch(/Số phút/));
  it('trùng số thứ tự', () => expect(checkStopOrder([p(PICKUP, 1, 0), p(DROPOFF, 1, 40)])).toMatch(/trùng/));
});
