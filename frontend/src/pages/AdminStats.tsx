import { CarOutlined, DollarOutlined, DownloadOutlined, PercentageOutlined, PieChartOutlined, RollbackOutlined, TagsOutlined } from '@ant-design/icons';
import { Alert, DatePicker, Segmented, Skeleton, Table } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { api, download } from '../api';
import { BarChart, HBars, Kpi, shortMoney } from '../components/charts';
import { addDays, fmtDateTime, fmtDay, fmtTime, money, vnToday } from '../format';
import { message } from '../notify';
import { errMsg } from './Admin';

interface Group {
  name: string;
  revenue: number;
  bookings: number;
  tickets: number;
}
/** Kết quả GET /admin/stats (F30) */
interface Stats {
  from: string;
  to: string;
  revenue: number;
  discount: number;
  bookings: number;
  tickets: number;
  trips: number;
  seats: number;
  sold: number;
  occupancy: number;
  cancelled: number;
  refunded: number;
  cancelRate: number;
  byDay: { day: string; revenue: number; bookings: number; tickets: number }[];
  byRoute: { route: string; revenue: number; bookings: number; tickets: number }[];
  byOperator: Group[];
  byChannel: Group[];
  tripRows: { id: number; departAt: string; route: string; busType: string; status: string; sold: number; total: number; occupancy: number }[];
}

const CHANNEL: Record<string, string> = { ONLINE: 'Đặt online', COUNTER: 'Bán tại quầy' };
const dmy = (ymd: string) => ymd.split('-').reverse().join('/');
const pctText = (v: number) => `${v.toLocaleString('vi-VN')}%`;

/** F30: thống kê doanh thu theo ngày, tuyến, nhà xe, kênh bán và tỉ lệ lấp đầy (tính theo ngày khởi hành) */
export function StatsPanel() {
  const today = vnToday();
  const presets: { label: string; value: [string, string] }[] = [
    { label: 'Hôm nay', value: [today, today] },
    { label: '7 ngày qua', value: [addDays(today, -6), today] },
    { label: '30 ngày qua', value: [addDays(today, -29), today] },
    { label: 'Tháng này', value: [`${today.slice(0, 7)}-01`, today] },
    { label: '7 ngày tới', value: [addDays(today, 1), addDays(today, 7)] },
  ];
  const [range, setRange] = useState<[string, string]>(presets[2].value);
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let live = true; // đổi ngày liên tục: chỉ nhận kết quả của khoảng ngày đang chọn
    setS(null);
    setErr(null);
    api<Stats>(`/admin/stats?${new URLSearchParams({ from: range[0], to: range[1] })}`)
      .then((r) => live && setS(r))
      .catch((e) => live && setErr(errMsg(e, 'Không tải được thống kê')));
    return () => {
      live = false;
    };
  }, [range]);

  const exportExcel = async () => {
    setExporting(true);
    try {
      await download(`/admin/stats/export?${new URLSearchParams({ from: range[0], to: range[1] })}`, `thong-ke-${range[0]}_${range[1]}.xlsx`);
    } catch (e) {
      message.error(errMsg(e, 'Không xuất được file Excel'));
    } finally {
      setExporting(false);
    }
  };

  const share = (v: number) => (s?.revenue ? `${((v / s.revenue) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%` : '0%');
  const bars = (rows: Group[], label: Record<string, string> = {}) =>
    rows.map((r) => ({
      key: r.name,
      label: label[r.name] ?? r.name,
      value: r.revenue,
      text: shortMoney(r.revenue),
      tip: `${label[r.name] ?? r.name}: ${money(r.revenue)} (${share(r.revenue)}) · ${r.bookings} đơn · ${r.tickets} vé`,
    }));
  const groups: [string, string, Group[], Record<string, string>][] = s
    ? [
        ['Theo tuyến', 'Tuyến', s.byRoute.map((r) => ({ ...r, name: r.route })), {}],
        ['Theo nhà xe', 'Nhà xe', s.byOperator, {}],
        ['Theo kênh bán', 'Kênh bán', s.byChannel, CHANNEL],
      ]
    : [];

  return (
    <div>
      <div className="toolbar">
        <DatePicker.RangePicker
          id="stats-range"
          allowClear={false}
          format="DD/MM/YYYY"
          value={[dayjs(range[0]), dayjs(range[1])]}
          onChange={(v) => v?.[0] && v[1] && setRange([v[0].format('YYYY-MM-DD'), v[1].format('YYYY-MM-DD')])}
        />
        <div className="chips">
          {presets.map((x) => (
            <button key={x.label} className={x.value.join() === range.join() ? 'on' : ''} aria-pressed={x.value.join() === range.join()} onClick={() => setRange(x.value)}>
              {x.label}
            </button>
          ))}
        </div>
        <Segmented
          value={view}
          onChange={(v) => setView(v as typeof view)}
          options={[
            { value: 'chart', label: 'Biểu đồ' },
            { value: 'table', label: 'Bảng số liệu' },
          ]}
        />
        <button className="btn-outline" onClick={exportExcel} disabled={exporting || !s}>
          <DownloadOutlined /> {exporting ? 'Đang xuất…' : 'Xuất Excel'}
        </button>
      </div>
      <p className="hint">Tính theo ngày khởi hành của chuyến (giờ Việt Nam), tối đa 366 ngày mỗi lần xem. Doanh thu chỉ gồm đơn đã thanh toán và đã trừ giảm giá.</p>
      {err && <Alert type="error" showIcon message={err} />}
      {!s && !err && <Skeleton active />}
      {s && (
        <>
          <div className="kpis kpis-3">
            <Kpi icon={<DollarOutlined />} tone="green" label="Doanh thu" value={money(s.revenue)} note={`${dmy(s.from)} – ${dmy(s.to)}`} />
            <Kpi icon={<TagsOutlined />} tone="blue" label="Vé đã bán" value={s.tickets.toLocaleString('vi-VN')} note={`${s.bookings.toLocaleString('vi-VN')} đơn đã thanh toán`} />
            <Kpi icon={<PieChartOutlined />} tone="amber" label="Lấp đầy trung bình" value={pctText(s.occupancy)} note={`${s.sold.toLocaleString('vi-VN')}/${s.seats.toLocaleString('vi-VN')} ghế`} />
            <Kpi icon={<CarOutlined />} tone="blue" label="Số chuyến" value={s.trips.toLocaleString('vi-VN')} />
            <Kpi icon={<PercentageOutlined />} tone="amber" label="Đã giảm giá" value={money(s.discount)} note={s.bookings ? `Giá trị đơn trung bình ${money(Math.round(s.revenue / s.bookings))}` : undefined} />
            <Kpi icon={<RollbackOutlined />} tone="rose" label="Tỉ lệ hủy sau thanh toán" value={pctText(s.cancelRate)} note={`${s.cancelled} đơn · hoàn ${money(s.refunded)}`} />
          </div>
          <section className="card">
            <h3 className="chart-title">Doanh thu theo ngày</h3>
            {view === 'chart' ? (
              <BarChart rows={s.byDay.map((d) => ({ key: d.day, label: `${d.day.slice(8)}/${d.day.slice(5, 7)}`, value: d.revenue, tip: `${dmy(d.day)}: ${money(d.revenue)} · ${d.bookings} đơn` }))} />
            ) : (
              <Table
                size="small"
                rowKey="day"
                dataSource={s.byDay}
                scroll={{ x: true }}
                columns={[
                  { title: 'Ngày', dataIndex: 'day', render: dmy },
                  { title: 'Doanh thu', dataIndex: 'revenue', align: 'right', render: money },
                  { title: 'Số đơn', dataIndex: 'bookings', align: 'right' },
                  { title: 'Số vé', dataIndex: 'tickets', align: 'right' },
                ]}
              />
            )}
          </section>
          <div className="admin-grid">
            {groups.map(([title, head, rows, label]) => (
              <section className="card" key={title}>
                <h3 className="chart-title">{title}</h3>
                {view === 'chart' ? (
                  <HBars rows={bars(rows, label)} empty="Chưa có doanh thu" />
                ) : (
                  <Table
                    size="small"
                    rowKey="name"
                    pagination={false}
                    dataSource={rows}
                    scroll={{ x: true }}
                    columns={[
                      { title: head, dataIndex: 'name', render: (v: string) => label[v] ?? v },
                      { title: 'Doanh thu', dataIndex: 'revenue', align: 'right', render: money },
                      { title: 'Tỉ trọng', dataIndex: 'revenue', key: 'share', align: 'right', render: share },
                      { title: 'Số đơn', dataIndex: 'bookings', align: 'right' },
                      { title: 'Số vé', dataIndex: 'tickets', align: 'right' },
                    ]}
                  />
                )}
              </section>
            ))}
            <section className="card">
              <h3 className="chart-title">{view === 'chart' ? 'Chuyến lấp đầy cao nhất' : 'Lấp đầy theo chuyến'}</h3>
              {view === 'chart' ? (
                <HBars
                  max={100}
                  empty="Không có chuyến trong khoảng ngày này"
                  rows={[...s.tripRows]
                    .sort((a, b) => b.occupancy - a.occupancy)
                    .slice(0, 8)
                    .map((t) => ({
                      key: String(t.id),
                      label: `${fmtDay(t.departAt).slice(0, 5)} ${fmtTime(t.departAt)} · ${t.route}`,
                      value: t.occupancy,
                      text: pctText(t.occupancy),
                      tip: `${t.route} ${fmtDateTime(t.departAt)}: ${t.sold}/${t.total} ghế`,
                    }))}
                />
              ) : (
                <Table
                  size="small"
                  rowKey="id"
                  dataSource={s.tripRows}
                  scroll={{ x: true }}
                  columns={[
                    { title: 'Khởi hành', dataIndex: 'departAt', render: fmtDateTime },
                    { title: 'Tuyến', dataIndex: 'route' },
                    { title: 'Loại xe', dataIndex: 'busType' },
                    { title: 'Đã bán', render: (_, t) => `${t.sold}/${t.total}`, align: 'right' },
                    { title: 'Lấp đầy', dataIndex: 'occupancy', align: 'right', render: pctText, sorter: (a, b) => a.occupancy - b.occupancy },
                  ]}
                />
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
