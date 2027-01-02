import { DatePicker, Drawer, Input, Popconfirm, Select, Table, Tag } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { GENDER, STATUS, fmtDateTime, money } from '../format';
import { message } from '../notify';
import type { Booking, BookingStatus } from '../types';
import { errMsg } from './AdminCatalog';

const CHANNEL: Record<string, string> = { ONLINE: 'Đặt online', COUNTER: 'Bán tại quầy' };
const SUMMARY: BookingStatus[] = ['PAID', 'PENDING_PAYMENT', 'NEEDS_REFUND', 'CANCELLED', 'EXPIRED'];
const NO_FILTER = { q: '', status: '' as BookingStatus | '', channel: '', from: '', to: '' };

/** F28: xem, tìm, lọc đơn; hủy vé hộ khách; ghi nhận đã hoàn tiền */
export function BookingsPanel() {
  const [f, setF] = useState(NO_FILTER);
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Booking[] | null>(null);
  const [sum, setSum] = useState<{ status: BookingStatus; count: number; amount: number }[]>([]);
  const [cur, setCur] = useState<Booking | null>(null);
  const [tick, setTick] = useState(0);
  const set = (x: Partial<typeof f>) => setF((old) => ({ ...old, ...x }));

  useEffect(() => {
    let live = true; // đổi bộ lọc liên tục: chỉ nhận kết quả mới nhất
    setRows(null);
    const p = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    Promise.all([api<Booking[]>(`/bookings?${p}`), api<typeof sum>(`/bookings/summary?${p}`)])
      .then(([list, s]) => {
        if (!live) return;
        setRows(list);
        setSum(s);
      })
      .catch((e) => {
        if (!live) return;
        setRows([]);
        setSum([]);
        message.error(errMsg(e, 'Không tải được danh sách đơn'));
      });
    return () => {
      live = false;
    };
  }, [f, tick]);

  const act = async (path: 'cancel' | 'refunded', b: Booking) => {
    try {
      const r = await api<Booking>(`/bookings/${b.code}/${path}`, { method: 'POST' });
      message.success(path === 'refunded' ? `Đã ghi nhận hoàn tiền đơn ${b.code}` : `Đã hủy vé ${b.code}${b.status === 'PAID' ? `, cần hoàn ${money(r.refundAmount ?? 0)}` : ''}`);
      setCur(r);
    } catch (e) {
      message.error(errMsg(e, 'Không thực hiện được'));
    }
    setTick((n) => n + 1);
  };

  return (
    <div>
      <div className="mini-kpis">
        {SUMMARY.map((k) => {
          const x = sum.find((v) => v.status === k);
          return (
            <button key={k} className={f.status === k ? 'on' : ''} aria-pressed={f.status === k} onClick={() => set({ status: f.status === k ? '' : k })}>
              <span>{STATUS[k].label}</span>
              <b>{(x?.count ?? 0).toLocaleString('vi-VN')}</b>
              <small>{money(x?.amount ?? 0)}</small>
            </button>
          );
        })}
      </div>
      <div className="toolbar">
        <Input.Search id="bk-q" placeholder="Mã vé, số điện thoại hoặc tên" value={text} allowClear maxLength={100} onChange={(e) => setText(e.target.value)} onSearch={(v) => set({ q: v.trim() })} style={{ maxWidth: 320 }} enterButton="Tìm" />
        <Select id="bk-status" aria-label="Trạng thái" value={f.status} onChange={(status) => set({ status })} style={{ minWidth: 170 }} options={[{ value: '', label: 'Mọi trạng thái' }, ...Object.entries(STATUS).map(([value, s]) => ({ value: value as BookingStatus, label: s.label }))]} />
        <Select id="bk-channel" aria-label="Kênh bán" value={f.channel} onChange={(channel) => set({ channel })} style={{ minWidth: 140 }} options={[{ value: '', label: 'Mọi kênh' }, ...Object.entries(CHANNEL).map(([value, label]) => ({ value, label }))]} />
        <DatePicker.RangePicker
          id="bk-range"
          format="DD/MM/YYYY"
          placeholder={['Đặt từ ngày', 'Đến ngày']}
          value={f.from && f.to ? [dayjs(f.from), dayjs(f.to)] : null}
          onChange={(v) => set({ from: v?.[0]?.format('YYYY-MM-DD') ?? '', to: v?.[1]?.format('YYYY-MM-DD') ?? '' })}
        />
        {Object.values(f).some(Boolean) && (
          <button
            className="btn-ghost"
            onClick={() => {
              setText('');
              setF(NO_FILTER);
            }}
          >
            Xóa bộ lọc
          </button>
        )}
      </div>
      <Table
        size="small"
        rowKey="code"
        loading={!rows}
        dataSource={rows ?? []}
        pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
        scroll={{ x: true }}
        columns={[
          {
            title: 'Mã vé',
            dataIndex: 'code',
            render: (v: string, b) => (
              <button className="link-btn" onClick={() => setCur(b)} aria-label={`Xem đơn ${v}`}>
                {v}
              </button>
            ),
          },
          { title: 'Khách', render: (_, b) => `${b.contactName} · ${b.contactPhone}` },
          { title: 'Chuyến', render: (_, b) => `${fmtDateTime(b.trip.departAt)} · ${b.trip.originCity} → ${b.trip.destinationCity}` },
          { title: 'Ghế', render: (_, b) => b.seats.map((s) => s.code).join(', ') },
          { title: 'Tiền', dataIndex: 'totalAmount', render: money, align: 'right' },
          { title: 'Trạng thái', dataIndex: 'status', render: (v: BookingStatus) => <Tag color={STATUS[v].color}>{STATUS[v].label}</Tag> },
        ]}
      />
      {rows?.length === 200 && <p className="hint">Chỉ hiện 200 đơn mới nhất. Hãy lọc thêm để tìm đơn cũ hơn.</p>}
      <Drawer open={!!cur} title={cur ? `Đơn ${cur.code}` : ''} onClose={() => setCur(null)} width="min(460px, 100vw)">
        {cur && <BookingDetail b={cur} onAct={act} />}
      </Drawer>
    </div>
  );
}

function BookingDetail({ b, onAct }: { b: Booking; onAct: (path: 'cancel' | 'refunded', b: Booking) => Promise<void> }) {
  return (
    <div className="detail-pane">
      <Tag color={STATUS[b.status].color}>{STATUS[b.status].label}</Tag>
      <Tag>{CHANNEL[b.channel ?? 'ONLINE']}</Tag>
      <h4>Chuyến</h4>
      <p>
        <b>
          {b.trip.originCity} → {b.trip.destinationCity}
        </b>
        <br />
        {fmtDateTime(b.trip.departAt)} · {b.trip.busType} · {b.trip.plateNumber}
        <br />
        Đón: {b.pickupStop.name}
        <br />
        Trả: {b.dropoffStop.name}
      </p>
      <h4>Người liên hệ</h4>
      <p>
        {b.contactName} · {b.contactPhone}
        {b.contactEmail && ` · ${b.contactEmail}`}
        <br />
        Đặt lúc {fmtDateTime(b.createdAt)}
      </p>
      <h4>Hành khách ({b.seats.length})</h4>
      <ul className="dp-list">
        {b.seats.map((s) => (
          <li key={s.seatId}>
            <span>
              <b>{s.code}</b> {s.passengerName ?? b.contactName}
              {s.gender ? ` · ${GENDER[s.gender]}` : ''}
              {s.checkedInAt ? ' · đã lên xe' : ''}
            </span>
            <span>{money(s.price)}</span>
          </li>
        ))}
        {b.discountAmount > 0 && (
          <li>
            <span>Giảm giá{b.couponCode ? ` (${b.couponCode})` : ''}</span>
            <span>−{money(b.discountAmount)}</span>
          </li>
        )}
        <li className="total">
          <span>Tổng tiền</span>
          <span>{money(b.totalAmount)}</span>
        </li>
        {!!b.refundAmount && (
          <li>
            <span>Số tiền hoàn đã ghi</span>
            <span>{money(b.refundAmount)}</span>
          </li>
        )}
      </ul>
      {(b.status === 'PAID' || b.status === 'PENDING_PAYMENT') && (
        <Popconfirm
          title={`Hủy vé ${b.code}?`}
          description={b.status === 'PAID' ? 'Tiền hoàn tính theo chính sách hủy vé. Hệ thống chỉ ghi số tiền, nhà xe tự chuyển trả khách.' : 'Đơn chưa thanh toán, không phải hoàn tiền.'}
          okText="Hủy vé"
          cancelText="Không"
          onConfirm={() => onAct('cancel', b)}
          styles={{ root: { maxWidth: 340 } }}
        >
          <button className="btn-outline danger">Hủy vé cho khách</button>
        </Popconfirm>
      )}
      {b.status === 'NEEDS_REFUND' && (
        <>
          <p className="hint">Tiền đã về nhưng không giao được vé. Hãy chuyển trả khách {money(b.totalAmount)} rồi bấm ghi nhận.</p>
          <Popconfirm title={`Đã chuyển trả khách ${money(b.totalAmount)}?`} okText="Đã hoàn" cancelText="Chưa" onConfirm={() => onAct('refunded', b)}>
            <button className="btn-primary">Ghi nhận đã hoàn tiền</button>
          </Popconfirm>
        </>
      )}
    </div>
  );
}
