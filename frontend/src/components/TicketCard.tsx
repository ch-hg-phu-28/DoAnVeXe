import { CarOutlined, EnvironmentOutlined, QrcodeOutlined } from '@ant-design/icons';
import { Tag } from 'antd';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { STATUS, dayShift, duration, fmtDate, fmtTime, mapsLink, money } from '../format';
import type { Booking } from '../types';
import { TicketQr } from './TicketQr';

// Bản đồ theo dõi chuyến (Leaflet) khá nặng: chỉ tải khi khách bấm xem
const TripTracker = lazy(() => import('./TripTracker').then((m) => ({ default: m.TripTracker })));

/** Thẻ vé dùng chung cho Vé của tôi (F16), Tra cứu vé (F17) và vé bán tại quầy (F23) */
export function TicketCard({ b, actions }: { b: Booking; actions?: ReactNode }) {
  const st = STATUS[b.status] ?? { label: b.status, color: 'default' };
  const [showQr, setShowQr] = useState(false);
  const [track, setTrack] = useState(false);
  return (
    <article className="ticket">
      <div className="ticket-head">
        <div>
          <span className="ticket-code">{b.code}</span>
          <Tag color={st.color}>{st.label}</Tag>
        </div>
        <span className="ticket-date">{fmtDate(b.trip.departAt)}</span>
      </div>
      <div className="ticket-body">
        <div>
          <div className="ticket-route">
            <div>
              <b>{fmtTime(b.trip.departAt)}</b>
              <span>{b.trip.originCity}</span>
            </div>
            <div className="ticket-line">
              <small>{duration(b.trip.departAt, b.trip.arriveAt)}</small>
            </div>
            <div>
              <b>
                {fmtTime(b.trip.arriveAt)}
                {dayShift(b.trip.departAt, b.trip.arriveAt) > 0 && <sup className="plus-day">+{dayShift(b.trip.departAt, b.trip.arriveAt)} ngày</sup>}
              </b>
              <span>{b.trip.destinationCity}</span>
            </div>
          </div>
          {b.status === 'PAID' && (
            <div className="qr-box">
              {showQr ? (
                <>
                  <TicketQr code={b.code} />
                  <small>Đưa mã này cho nhân viên khi lên xe</small>
                </>
              ) : (
                <button className="link" onClick={() => setShowQr(true)}>
                  <QrcodeOutlined /> Hiện mã QR lên xe
                </button>
              )}
              <button className="btn-outline tt-open" onClick={() => setTrack(true)}>
                <CarOutlined /> Theo dõi chuyến xe
              </button>
              {track && (
                <Suspense fallback={null}>
                  <TripTracker b={b} open={track} onClose={() => setTrack(false)} />
                </Suspense>
              )}
            </div>
          )}
        </div>
        <dl className="ticket-info">
          <dt>Xe</dt>
          <dd>
            {b.trip.busType} · {b.trip.plateNumber}
          </dd>
          <dt>Ghế</dt>
          <dd>
            {b.seats.map((s) => (
              <Tag key={s.seatId}>
                {s.code}
                {s.passengerName ? ` – ${s.passengerName}` : ''}
              </Tag>
            ))}
          </dd>
          <dt>
            <EnvironmentOutlined /> Đón
          </dt>
          <dd>
            {b.pickupStop.name}{' '}
            <small>
              {b.pickupStop.address} ·{' '}
              <a href={mapsLink(b.pickupStop)} target="_blank" rel="noreferrer">
                Bản đồ
              </a>
            </small>
          </dd>
          <dt>
            <EnvironmentOutlined /> Trả
          </dt>
          <dd>
            {b.dropoffStop.name} <small>{b.dropoffStop.address}</small>
          </dd>
          <dt>Liên hệ</dt>
          <dd>
            {b.contactName} · {b.contactPhone}
          </dd>
          <dt>Tổng tiền</dt>
          <dd>
            <b className="price">{money(b.totalAmount)}</b>
            {b.discountAmount > 0 && (
              <span className="muted">
                {' '}
                (đã giảm {money(b.discountAmount)}
                {b.couponCode ? ` – mã ${b.couponCode}` : ''})
              </span>
            )}
            {b.refundAmount != null && <span className="refund"> · Hoàn lại {money(b.refundAmount)}</span>}
          </dd>
        </dl>
      </div>
      {actions && <div className="ticket-actions">{actions}</div>}
    </article>
  );
}
