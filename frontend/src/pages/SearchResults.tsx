import { CarOutlined, CloseOutlined, CloudOutlined, LeftOutlined, MoonOutlined, RightOutlined, SunOutlined, SwapRightOutlined } from '@ant-design/icons';
import { Checkbox, Collapse, Empty, Radio, Skeleton, Slider } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api } from '../api';
import { SearchBar } from '../components/SearchBar';
import { addDays, dayShift, duration, fmtDate, fmtTime, fmtYmd, hourVN, money, vnToday } from '../format';
import type { TripSummary } from '../types';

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

type Sort = 'time' | 'price' | 'seats';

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

  const [trips, setTrips] = useState<TripSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slots, setSlots] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [ops, setOps] = useState<string[]>([]);
  const [price, setPrice] = useState<[number, number] | null>(null);
  const [sort, setSort] = useState<Sort>('time');
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    setTrips(null);
    setError(null);
    if (!from || !to) {
      setTrips([]);
      return;
    }
    api<TripSummary[]>(`/trips?${new URLSearchParams({ from, to, date })}`)
      .then((t) => {
        setTrips(t);
        setPrice(null);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Không tải được danh sách chuyến'));
  }, [from, to, date]);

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
    };
  }, [all]);

  const shown = useMemo(() => {
    const list = all.filter(
      (t) =>
        (!slots.length || slots.some((s) => inSlot(t.departAt, s))) &&
        (!types.length || types.includes(t.busType)) &&
        (!ops.length || ops.includes(t.operatorName)) &&
        (!price || (t.basePrice >= price[0] && t.basePrice <= price[1])),
    );
    const by: Record<Sort, (a: TripSummary, b: TripSummary) => number> = {
      time: (a, b) => a.departAt.localeCompare(b.departAt),
      price: (a, b) => a.basePrice - b.basePrice || a.departAt.localeCompare(b.departAt),
      seats: (a, b) => b.availableSeats - a.availableSeats,
    };
    return [...list].sort(by[sort]);
  }, [all, slots, types, ops, price, sort]);

  const goDate = (d: string) => nav(`/tim-chuyen?${new URLSearchParams({ from, to, date: d })}`);
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const clear = () => {
    setSlots([]);
    setTypes([]);
    setOps([]);
    setPrice(null);
  };
  const nFilters = slots.length + types.length + ops.length + (price ? 1 : 0);

  // Các lựa chọn đang bật, hiện thành nhãn có nút xóa phía trên danh sách
  const active: { key: string; label: string; remove: () => void }[] = [
    ...slots.map((v) => ({ key: `s${v}`, label: `Đi ${TIME_SLOTS.find((s) => s.value === v)!.label.toLowerCase()}`, remove: () => toggle(slots, setSlots, v) })),
    ...types.map((v) => ({ key: `t${v}`, label: v, remove: () => toggle(types, setTypes, v) })),
    ...ops.map((v) => ({ key: `o${v}`, label: v, remove: () => toggle(ops, setOps, v) })),
    ...(price ? [{ key: 'pr', label: `${money(price[0])} – ${money(price[1])}`, remove: () => setPrice(null) }] : []),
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
            defaultActiveKey={['depart', 'type', 'op', 'price']}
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

          {shown.map((t) => (
            <article key={t.id} className="trip-card">
              <div className="trip-main">
                <div className="trip-op">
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
                </div>
              </div>
            </article>
          ))}
        </main>
      </div>
    </>
  );
}
