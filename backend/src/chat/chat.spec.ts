import { parseDate, parseHours } from './chat.module';

// 03/12/2026 là thứ Năm
const TODAY = '2026-12-03';

describe('Chatbot hiểu ngày tương đối', () => {
  it('hôm đó đúng là thứ Năm', () => expect(new Date(`${TODAY}T00:00:00Z`).getUTCDay()).toBe(4));

  it.each([
    ['mai có xe không', '2026-12-04'],
    ['ngày mai đi Đà Lạt', '2026-12-04'],
    ['mốt đi', '2026-12-05'],
    ['ngay kia', '2026-12-05'],
    ['hôm nay còn chuyến không', TODAY],
    ['tối nay', TODAY],
    ['thứ 6 đi Đà Lạt', '2026-12-04'],
    ['thứ sáu', '2026-12-04'],
    ['thu 6', '2026-12-04'],
    ['thứ 5', TODAY],
    ['thứ 2', '2026-12-07'],
    ['chủ nhật', '2026-12-06'],
    ['thứ 6 tuần sau', '2026-12-11'],
    ['thứ 2 tuần sau', '2026-12-07'],
    ['chủ nhật tuần sau', '2026-12-13'],
    ['25/12', '2026-12-25'],
    ['ngày 1/1', '2027-01-01'],
    ['15/11', '2027-11-15'],
    ['20/12/2026', '2026-12-20'],
  ])('"%s" → %s', (text, want) => expect(parseDate(text, TODAY)).toBe(want));

  it.each([['xin chào'], ['mua một vé đi Đà Lạt'], ['31/2'], ['40/13']])('"%s" → không có ngày', (text) => expect(parseDate(text, TODAY)).toBeNull());
});

describe('Chatbot hiểu khung giờ', () => {
  it('"tôi" không phải buổi tối', () => expect(parseHours('tôi muốn đi Đà Lạt')).toEqual({}));
  it.each([
    ['tối nay', { hourFrom: 18, hourTo: 23 }],
    ['toi nay co xe khong', { hourFrom: 18, hourTo: 23 }],
    ['chuyến đêm', { hourFrom: 18, hourTo: 23 }],
    ['sáng mai', { hourFrom: 4, hourTo: 10 }],
    ['chieu mai', { hourFrom: 13, hourTo: 17 }],
  ])('"%s"', (text, want) => expect(parseHours(text)).toEqual(want));
});
