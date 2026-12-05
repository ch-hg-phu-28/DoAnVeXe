import { findCitiesInText, resolveCities } from './cities';

const ORIGINS = ['TP. Hồ Chí Minh', 'Hà Nội'];
const DESTS = ['Đà Lạt', 'Nha Trang', 'Cần Thơ', 'TP. Hồ Chí Minh', 'Vũng Tàu', 'Sa Pa', 'Hải Phòng'];

describe('Nhận tên thành phố khi tìm chuyến', () => {
  it.each([
    ['sai gon', ORIGINS, ['TP. Hồ Chí Minh']],
    ['Sài Gòn', ORIGINS, ['TP. Hồ Chí Minh']],
    ['tp hcm', ORIGINS, ['TP. Hồ Chí Minh']],
    ['Hồ Chí Minh', ORIGINS, ['TP. Hồ Chí Minh']],
    ['hn', ORIGINS, ['Hà Nội']],
    ['da lat', DESTS, ['Đà Lạt']],
    ['dalat', DESTS, ['Đà Lạt']],
    ['vung tau', DESTS, ['Vũng Tàu']],
    ['hai phong', DESTS, ['Hải Phòng']],
    ['sapa', DESTS, ['Sa Pa']],
    ['Đà Nẵng', DESTS, []],
  ])('"%s" khớp đúng', (q, all, want) => expect(resolveCities(q, all)).toEqual(want));

  it('để trống thì lấy mọi nơi', () => expect(resolveCities('  ', DESTS)).toEqual(DESTS));
});

describe('Chatbot nhận thành phố trong câu', () => {
  it('Vũng Tàu và Hải Phòng', () => {
    expect(findCitiesInText('mai co xe sai gon di vung tau khong')).toEqual(['ho chi minh', 'vung tau']);
    expect(findCitiesInText('Hà Nội về Hải Phòng tối nay')).toEqual(['ha noi', 'hai phong']);
  });
});

describe('Tên thành phố trong dữ liệu seed của nhóm', () => {
  const ORIGIN = ['TP. Hồ Chí Minh'];
  const DEST = ['Đà Lạt', 'Cần Thơ'];
  it.each([
    ['sg', ORIGIN, ['TP. Hồ Chí Minh']],
    ['hcm', ORIGIN, ['TP. Hồ Chí Minh']],
    ['ho chi minh', ORIGIN, ['TP. Hồ Chí Minh']],
    ['Đà Lạt', DEST, ['Đà Lạt']],
    ['can tho', DEST, ['Cần Thơ']],
    ['tây đô', DEST, ['Cần Thơ']],
    ['vt', DEST, []],
  ])('"%s" → %j', (q, all, want) => expect(resolveCities(q, all)).toEqual(want));

  it('viết tắt vt, hp, hcm trong câu', () => {
    expect(findCitiesInText('xe hcm di vt')).toEqual(['ho chi minh', 'vung tau']);
    expect(findCitiesInText('hn ve hp toi nay')).toEqual(['ha noi', 'hai phong']);
  });

  it('chỉ nói nơi đến thì chỉ có một thành phố', () => expect(findCitiesInText('mai có xe đi Đà Lạt không')).toEqual(['da lat']));
});
