import { CarOutlined, CloseOutlined, CloudOutlined, LeftOutlined, MoonOutlined, RightOutlined, StarFilled, SunOutlined, SwapRightOutlined } from '@ant-design/icons';
import { Checkbox, Collapse, Empty, Radio, Rate, Skeleton, Slider, Spin, Tabs } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api } from '../api';
import { SearchBar } from '../components/SearchBar';
import { SeatSelector } from '../components/SeatSelector';
import { addDays, addMinutes, dayShift, duration, fmtDate, fmtTime, fmtYmd, hourVN, mapsLink, money, vnToday } from '../format';
import type { ReviewList, TripDetail, TripSummary } from '../types';

/** Khung giờ khởi hành (giờ Việt Nam) */
const TIME_SLOTS = [
  { value: 'early', label: 'Sáng sớm', range: '00:00 – 06:00', from: 0, to: 5, icon: <MoonOutlined /> },
  { value: 'morning', label: 'Buổi sáng', range: '06:00 – 12:00', from: 6, to: 11, icon: <SunOutlined /> },
  { value: 'afternoon', label: 'Buổi chiều', range: '12:00 – 18:00', from: 12, to: 17, icon: <CloudOutlined /> },
  { value: 'night', label: 'Buổi tối', range: '18:00 – 24:00', from: 18, to: 23, icon: <MoonOutlined /> },
];
const inSlot = (iso: string, slot: string) => {
  const s = TIME_SLOTS.find((x) => x.value === slot)!;
  const h = hourVN(iso);
  return h >= s.from && h <= s.to;
};

type Sort = 'time' | 'price' | 'seats' | 'rating';
type InfoTab = 'stops' | 'reviews' | 'bus' | 'policy';

/** F07: chi tiết chuyến – lộ trình, điểm đón/trả có giờ dự kiến, đánh giá (F20), thông tin xe, chính sách hủy */
function TripInfo({ tripId, tab, onTab }: { tripId: number; tab: InfoTab; onTab: (t: InfoTab) => void }) {
  const [d, setD] = useState<TripDetail | null>(null);
  const [rv, setRv] = useState<ReviewList | null>(null);
  useEffect(() => {
    api<TripDetail>(`/trips/${tripId}`).then(setD).catch(() => undefined);
    api<ReviewList>(`/trips/${tripId}/reviews`).then(setRv).catch(() => undefined);
  }, [tripId]);
  if (!d)
    return (
      <div className="trip-info">
        <Spin />
      </div>
    );
  return (
    <div className="trip-info">
      <Tabs
        size="small"
        activeKey={tab}
        onChange={(k) => onTab(k as InfoTab)}
        items={[
          {
            key: 'stops',
            label: 'Điểm đón / trả',
            children: (
              <ol className="route-steps">
                {d.route.stops.map((s) => (
                  <li key={s.id}>
                    <b>{fmtTime(addMinutes(d.departAt, s.offsetMinutes))}</b> {s.type === 'DROPOFF' ? 'Trả' : s.type === 'PICKUP' ? 'Đón' : 'Đón / trả'} · {s.name}
                    <small>
                      {s.address} ·{' '}
                      <a href={mapsLink(s)} target="_blank" rel="noreferrer">
                        Xem bản đồ
                      </a>
                    </small>
                  </li>
                ))}
              </ol>
            ),
          },
          {
            key: 'reviews',
            label: `Đánh giá${rv?.count ? ` (${rv.count})` : ''}`,
            children: !rv?.count ? (
              <span className="muted">Chưa có đánh giá cho tuyến này.</span>
            ) : (
              <div className="reviews">
                <div className="rv-head">
                  <b>{String(rv.average).replace('.', ',')}</b>/5 <Rate disabled allowHalf value={rv.average ?? 0} /> · {rv.count} đánh giá
                </div>
                {rv.reviews.slice(0, 5).map((r) => (
                  <div className="rv" key={r.id}>
                    <Rate disabled value={r.rating} /> <b>{r.author}</b> <span className="muted">· chuyến {fmtDate(r.tripDate)}</span>
                    {r.comment && <p>{r.comment}</p>}
                  </div>
                ))}
              </div>
            ),
          },
          {
            key: 'bus',
            label: 'Thông tin xe',
            children: (
              <p className="muted">
                {d.bus.busType} · Biển số {d.bus.plateNumber}
                {d.route.durationMinutes ? ` · Thời gian đi khoảng ${duration(d.departAt, addMinutes(d.departAt, d.route.durationMinutes))}` : ''}
              </p>
            ),
          },
          {
            key: 'policy',
            label: 'Chính sách hủy',
            children: (
              <ul className="policy">
                <li>Hủy trước giờ chạy từ 24 giờ: phí 10%. Từ 4 đến dưới 24 giờ: phí 30%. Dưới 4 giờ: không hủy được.</li>
                <li>Có mặt tại điểm đón trước 30 phút. Mang theo mã vé hoặc mã QR.</li>
                <li>Hành lý: 20 kg ký gửi và 1 túi xách nhỏ. Trẻ từ 5 tuổi mua vé riêng.</li>
              </ul>
            ),
          },
        ]}
      />
    </div>
  );
}

/** Mức lọc theo điểm đánh giá trung bình (F20) */
const RATING_STEPS = [4.5, 4, 3];

const countBy = <T,>(list: T[], key: (x: T) => string | string[]) => {
  const m = new Map<string, number>();
  for (const x of list) for (const k of ([] as string[]).concat(key(x))) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
};

/** F05, F06: kết quả tìm chuyến, lọc theo giờ đi, loại xe, nhà xe, giá; sắp xếp theo giờ, giá, số ghế trống */
export function SearchResults() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const date = params.get('date') ?? vnToday();
  // Chatbot (F21) gửi kèm ?trip= để mở sẵn sơ đồ ghế của chuyến đó
  const wantTrip = Number(params.get('trip')) || null;

  const [trips, setTrips] = useState<TripSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slots, setSlots] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [ops, setOps] = useState<string[]>([]);
  const [price, setPrice] = useState<[number, number] | null>(null);
  const [minRating, setMinRating] = useState(0);
  const [sort, setSort] = useState<Sort>('time');
  const [showFilters, setShowFilters] = useState(false);
  const [openId, setOpenId] = useState<number | null>(wantTrip);
  const [info, setInfo] = useState<{ id: number; tab: InfoTab } | null>(null);

  useEffect(() => {
    setTrips(null);
    setError(null);
    setOpenId(wantTrip);
    setInfo(null);
    if (!from || !to) {
      setTrips([]);
      return;
    }
    api<TripSummary[]>(`/trips?${new URLSearchParams({ from, to, date })}`)
      .then((t) => {
        setTrips(t);
        setPrice(null);
        setMinRating(0);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Không tải được danh sách chuyến'));
  }, [from, to, date, wantTrip]);

  // Dải 7 ngày quanh ngày đang xem, kèm giá thấp nhất mỗi ngày
  const days = useMemo(() => {
    const today = vnToday();
    let start = addDays(date, -3);
    if (start < today) start = today;
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [date]);
  const [dayMin, setDayMin] = useState<Record<string, number | null>>({});
  useEffect(() => {
    setDayMin({});
    if (!from || !to) return;
    for (const d of days)
      api<TripSummary[]>(`/trips?${new URLSearchParams({ from, to, date: d })}`)
        .then((ts) => setDayMin((o) => ({ ...o, [d]: ts.length ? Math.min(...ts.map((t) => t.basePrice)) : null })))
        .catch(() => undefined);
  }, [from, to, days.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = useMemo(() => trips ?? [], [trips]);
  const facets = useMemo(() => {
    const ps = all.map((t) => t.basePrice);
    return {
      slot: countBy(all, (t) => TIME_SLOTS.filter((s) => inSlot(t.departAt, s.value)).map((s) => s.value)),
      type: countBy(all, (t) => t.busType),
      op: countBy(all, (t) => t.operatorName),
      priceRange: (ps.length ? [Math.min(...ps), Math.max(...ps)] : [0, 0]) as [number, number],
      rating: new Map(RATING_STEPS.map((r) => [r, all.filter((t) => (t.rating ?? 0) >= r).length])),
    };
  }, [all]);

  const shown = useMemo(() => {
    const list = all.filter(
      (t) =>
        (!slots.length || slots.some((s) => inSlot(t.departAt, s))) &&
        (!types.length || types.includes(t.busType)) &&
        (!ops.length || ops.includes(t.operatorName)) &&
        (!price || (t.basePrice >= price[0] && t.basePrice <= price[1])) &&
        (!minRating || (t.rating ?? 0) >= minRating),
    );
    const by: Record<Sort, (a: TripSummary, b: TripSummary) => number> = {
      time: (a, b) => a.departAt.localeCompare(b.departAt),
      price: (a, b) => a.basePrice - b.basePrice || a.departAt.localeCompare(b.departAt),
      seats: (a, b) => b.availableSeats - a.availableSeats,
      // Chưa có đánh giá xếp sau cùng
      rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || b.ratingCount - a.ratingCount || a.departAt.localeCompare(b.departAt),
    };
    return [...list].sort(by[sort]);
  }, [all, slots, types, ops, price, minRating, sort]);

  const goDate = (d: string) => nav(`/tim-chuyen?${new URLSearchParams({ from, to, date: d })}`);
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const clear = () => {
    setSlots([]);
    setTypes([]);
    setOps([]);
    setPrice(null);
    setMinRating(0);
  };
  const nFilters = slots.length + types.length + ops.length + (price ? 1 : 0) + (minRating ? 1 : 0);

  // Các lựa chọn đang bật, hiện thành nhãn có nút xóa phía trên danh sách
  const active: { key: string; label: string; remove: () => void }[] = [
    ...slots.map((v) => ({ key: `s${v}`, label: `Đi ${TIME_SLOTS.find((s) => s.value === v)!.label.toLowerCase()}`, remove: () => toggle(slots, setSlots, v) })),
    ...types.map((v) => ({ key: `t${v}`, label: v, remove: () => toggle(types, setTypes, v) })),
    ...ops.map((v) => ({ key: `o${v}`, label: v, remove: () => toggle(ops, setOps, v) })),
    ...(price ? [{ key: 'pr', label: `${money(price[0])} – ${money(price[1])}`, remove: () => setPrice(null) }] : []),
    ...(minRating ? [{ key: 'r', label: `Từ ${String(minRating).replace('.', ',')} sao`, remove: () => setMinRating(0) }] : []),
  ];

  const checklist = (m: Map<string, number>, value: string[], onChange: (v: string[]) => void, label?: (k: string) => ReactNode, keepOrder = false) => (
    <div className="checklist">
      <Checkbox.Group className="vlist" value={value} onChange={(v) => onChange(v as string[])}>
        {[...m.entries()]
          .sort((a, b) => (keepOrder ? 0 : b[1] - a[1]))
          .map(([k, n]) => (
            <Checkbox key={k} value={k}>
              <span className="opt">
                {label ? label(k) : k}
                <span className="cnt">{n}</span>
              </span>
            </Checkbox>
          ))}
      </Checkbox.Group>
      {!m.size && <span className="muted">Không có lựa chọn</span>}
    </div>
  );

  const pr = facets.priceRange;
  const sections = [
    {
      key: 'depart',
      label: 'Giờ khởi hành',
      n: slots.length,
      children: checklist(new Map(TIME_SLOTS.map((s) => [s.value, facets.slot.get(s.value) ?? 0])), slots, setSlots, (k) => {
        const s = TIME_SLOTS.find((x) => x.value === k)!;
        return (
          <>
            {s.label} <span className="muted">({s.range})</span>
          </>
        );
      }, true),
    },
    { key: 'type', label: 'Loại xe', n: types.length, children: checklist(facets.type, types, setTypes) },
    { key: 'op', label: 'Nhà xe', n: ops.length, children: checklist(facets.op, ops, setOps) },
    {
      key: 'rating',
      label: 'Đánh giá',
      n: minRating ? 1 : 0,
      children: (
        <Radio.Group className="vlist" value={minRating} onChange={(e) => setMinRating(e.target.value)}>
          <Radio value={0}>Tất cả</Radio>
          {RATING_STEPS.map((r) => (
            <Radio key={r} value={r} disabled={!facets.rating.get(r) && minRating !== r}>
              <span className="opt">
                Từ {String(r).replace('.', ',')} <StarFilled style={{ color: '#f59e0b' }} />
                <span className="cnt">{facets.rating.get(r) ?? 0}</span>
              </span>
            </Radio>
          ))}
        </Radio.Group>
      ),
    },
    ...(pr[1] > pr[0]
      ? [
          {
            key: 'price',
            label: 'Giá vé',
            n: price ? 1 : 0,
            children: (
              <>
                <Slider range min={pr[0]} max={pr[1]} step={10000} value={price ?? pr} onChange={(v) => setPrice(v as [number, number])} tooltip={{ formatter: (v) => money(v ?? 0) }} />
                <div className="price-range">
                  {money((price ?? pr)[0])} – {money((price ?? pr)[1])}
                </div>
              </>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="results-top city-hero">
        <div className="container">
          <SearchBar compact initial={{ from, to, date }} />
          <div className="route-sum">
            <span className="rs-icon">
              <CarOutlined />
            </span>
            <div className="rs-main">
              <b>
                {from || '…'} <SwapRightOutlined /> {to || '…'}
              </b>
              <small>
                {fmtYmd(date)}
                {trips ? ` · ${all.length} chuyến` : ''}
              </small>
            </div>
            <span className="rs-safe">Giữ đúng số chỗ · Vé điện tử QR</span>
          </div>
          {from && to && (
            <div className="date-strip">
              <button className="ds-arrow" disabled={date <= vnToday()} onClick={() => goDate(addDays(date, -1))} aria-label="Ngày trước">
                <LeftOutlined />
              </button>
              {days.map((d) => {
                const [wd, dm] = fmtYmd(d).split(', ');
                const m = dayMin[d];
                return (
                  <button key={d} className={`ds-day ${d === date ? 'on' : ''}`} onClick={() => goDate(d)} aria-current={d === date}>
                    <span>{wd}</span>
                    <b>{dm?.slice(0, 5)}</b>
                    <small>{m === undefined ? '…' : m === null ? 'Không có chuyến' : `từ ${Math.round(m / 1000)}k`}</small>
                  </button>
                );
              })}
              <button className="ds-arrow" onClick={() => goDate(addDays(date, 1))} aria-label="Ngày sau">
                <RightOutlined />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="container results-layout">
        <aside className={`filters ${showFilters ? 'show' : ''}`}>
          <button className="filters-toggle" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
            Bộ lọc{nFilters ? ` (${nFilters})` : ''} {showFilters ? '▲' : '▼'}
          </button>
          <div className="filters-head">
            <h3>Bộ lọc</h3>
            {nFilters > 0 && (
              <button className="link" onClick={clear}>
                Xóa lọc ({nFilters})
              </button>
            )}
          </div>
          <div className="quick-chips">
            {TIME_SLOTS.map((s) => {
              const on = slots.includes(s.value);
              const n = facets.slot.get(s.value) ?? 0;
              return (
                <button key={s.value} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} disabled={!n && !on} onClick={() => toggle(slots, setSlots, s.value)} title={s.range}>
                  {s.icon} {s.label} <span className="cnt">({n})</span>
                </button>
              );
            })}
          </div>
          <Collapse
            ghost
            className="filter-sections"
            defaultActiveKey={['depart', 'type', 'op', 'rating', 'price']}
            expandIconPosition="end"
            items={sections.map((s) => ({
              key: s.key,
              label: (
                <b>
                  {s.label}
                  {s.n ? <span className="badge">{s.n}</span> : null}
                </b>
              ),
              children: s.children,
            }))}
          />
        </aside>

        <main className="results">
          <div className="results-bar">
            <div className="rb-title">
              <h2>{from && to ? `${from} đi ${to}` : 'Tìm chuyến xe'}</h2>
              <span className="muted">{trips ? `Tìm thấy ${shown.length} chuyến` : 'Đang tìm chuyến…'}</span>
            </div>
            <Radio.Group value={sort} onChange={(e) => setSort(e.target.value)} optionType="button" size="small">
              <Radio.Button value="time">Giờ đi sớm nhất</Radio.Button>
              <Radio.Button value="price">Giá thấp nhất</Radio.Button>
              <Radio.Button value="seats">Nhiều ghế trống</Radio.Button>
              <Radio.Button value="rating">Đánh giá cao</Radio.Button>
            </Radio.Group>
          </div>
          {active.length > 0 && (
            <div className="active-filters">
              {active.map((a) => (
                <button key={a.key} type="button" className="chip on" onClick={a.remove} aria-label={`Bỏ lọc ${a.label}`}>
                  {a.label} <CloseOutlined />
                </button>
              ))}
              <button className="link" onClick={clear}>
                Xóa tất cả
              </button>
            </div>
          )}

          {error && <div className="error-box">{error}</div>}
          {!trips && !error && <Skeleton active paragraph={{ rows: 6 }} />}
          {trips && !from && <Empty description="Nhập điểm đi, điểm đến và ngày đi để tìm chuyến" />}
          {trips && from && !shown.length && <Empty description={trips.length ? 'Không có chuyến khớp bộ lọc' : 'Không có chuyến nào trong ngày này. Thử ngày khác nhé.'} />}

          {shown.map((t) => {
            const infoTab = info?.id === t.id ? info.tab : null;
            const openTab = (tab: InfoTab) => setInfo(infoTab === tab ? null : { id: t.id, tab });
            return (
            <article key={t.id} className={`trip-card ${openId === t.id ? 'open' : ''}`}>
              <div className="trip-main">
                <div className="trip-op">
                  <div className="op-head">
                    {t.rating !== null ? (
                      <button type="button" className="rating-badge" title={`${t.ratingCount} đánh giá – xem chi tiết`} onClick={() => openTab('reviews')}>
                        <StarFilled /> {t.rating.toFixed(1).replace('.', ',')} <span className="cnt">({t.ratingCount})</span>
                      </button>
                    ) : (
                      <span className="muted rating">Chưa có đánh giá</span>
                    )}
                  </div>
                  <h3>{t.operatorName}</h3>
                  <div className="bus-type">{t.busType}</div>
                </div>
                <div className="trip-time">
                  <div>
                    <b>{fmtTime(t.departAt)}</b>
                    <span>{t.originCity}</span>
                  </div>
                  <div className="trip-dur">
                    <span>{duration(t.departAt, t.arriveAt)}</span>
                    <i className="trip-line">
                      <CarOutlined />
                    </i>
                  </div>
                  <div className="to">
                    <b>
                      {fmtTime(t.arriveAt)}
                      {dayShift(t.departAt, t.arriveAt) > 0 && (
                        <sup className="plus-day" title={`Đến ngày ${fmtDate(t.arriveAt)}`}>
                          +{dayShift(t.departAt, t.arriveAt)} ngày
                        </sup>
                      )}
                    </b>
                    <span>{t.destinationCity}</span>
                  </div>
                </div>
                <div className="trip-price">
                  <span className="from">Giá từ</span>
                  <b>{money(t.basePrice)}</b>
                  <span className={`seats-left ${t.availableSeats <= 5 ? 'low' : ''}`}>Còn {t.availableSeats} chỗ</span>
                  <div className="trip-btns">
                    <button className={openId === t.id ? 'btn-outline' : 'btn-primary'} disabled={!t.availableSeats && openId !== t.id} onClick={() => setOpenId(openId === t.id ? null : t.id)}>
                      {openId === t.id ? 'Đóng' : t.availableSeats ? 'Chọn ghế' : 'Hết chỗ'}
                    </button>
                  </div>
                </div>
              </div>
              <div className="trip-foot">
                <div className="trip-links" role="group" aria-label="Thông tin chuyến">
                  {(
                    [
                      ['stops', 'Điểm đón / trả'],
                      ['reviews', 'Đánh giá'],
                      ['bus', 'Thông tin xe'],
                      ['policy', 'Chính sách hủy'],
                    ] as [InfoTab, string][]
                  ).map(([k, label]) => (
                    <button key={k} type="button" className={infoTab === k ? 'on' : ''} aria-expanded={infoTab === k} onClick={() => openTab(k)}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="trip-tags">
                  <span className="tag-soft blue">Xác nhận ngay</span>
                  <span className="tag-soft blue">Có thể hủy</span>
                </div>
              </div>
              {infoTab && <TripInfo tripId={t.id} tab={infoTab} onTab={(tab) => setInfo({ id: t.id, tab })} />}
              {openId === t.id && <SeatSelector tripId={t.id} busType={t.busType} departAt={t.departAt} />}
            </article>
            );
          })}
        </main>
      </div>
    </>
  );
}
