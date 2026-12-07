import { CheckCircleFilled, ClockCircleOutlined, CopyOutlined, CreditCardOutlined, ExperimentOutlined, LockOutlined, QrcodeOutlined, SafetyCertificateOutlined, WalletOutlined } from '@ant-design/icons';
import { Alert, Result, Spin, Tag } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, api } from '../api';
import { useAuth } from '../auth';
import { BookingSteps } from '../components/BookingSteps';
import { TicketQr } from '../components/TicketQr';
import { mmss, useCountdown } from '../components/useCountdown';
import { STATUS, duration, fmtDate, fmtTime, money } from '../format';
import { message } from '../notify';
import type { Booking } from '../types';

/** Các cách thanh toán. Bản đồ án mới bật cổng giả lập; VNPay sandbox thêm sau ở backend (PaymentProvider). */
const METHODS = [
  { key: 'mock', icon: <ExperimentOutlined />, title: 'Cổng thanh toán giả lập', text: 'Dùng để chạy thử trong lúc phát triển', on: true },
  { key: 'vnpay', icon: <QrcodeOutlined />, title: 'VNPay – quét mã QR ngân hàng', text: 'Cần tài khoản VNPay sandbox', on: false },
  { key: 'atm', icon: <CreditCardOutlined />, title: 'Thẻ ATM nội địa / Internet Banking', text: 'Qua cổng VNPay', on: false },
  { key: 'wallet', icon: <WalletOutlined />, title: 'Ví điện tử', text: 'Chưa tích hợp', on: false },
];

interface CreatedPayment {
  paymentUrl: string;
  txnRef: string;
  amount: number;
  expiresAt: string;
}

/** F13: trang thanh toán đơn (?code=). Cổng giả lập: bấm nút để giả lập kết quả cổng gửi về; cổng thật: chuyển sang trang của cổng. */
export function Payment() {
  const [params] = useSearchParams();
  const code = (params.get('code') ?? '').toUpperCase();
  const { user, ready, requireLogin } = useAuth();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [pay, setPay] = useState<CreatedPayment | null>(null);
  const [state, setState] = useState<'idle' | 'paying' | 'failed'>('idle');
  const [error, setError] = useState<string | null>(null);
  const left = useCountdown(booking?.status === 'PENDING_PAYMENT' ? new Date(booking.expiresAt).getTime() : null);

  const load = useCallback(() => {
    if (!code) return;
    api<Booking>(`/bookings/${encodeURIComponent(code)}`)
      .then(setBooking)
      .catch((e) => setLoadErr(e instanceof ApiError ? e.message : 'Không tải được đơn'));
  }, [code]);

  useEffect(() => {
    if (!ready) return;
    if (user) load();
    else requireLogin(load);
  }, [ready, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Tạo giao dịch thanh toán cho đơn */
  const start = async () => {
    setState('paying');
    setError(null);
    try {
      const p = await api<CreatedPayment>('/payments', { method: 'POST', body: { bookingCode: code } });
      // Cổng thật (VNPay…) thì chuyển sang trang của cổng; cổng giả lập thì bấm nút ngay tại đây
      if (!p.paymentUrl.includes('/payments/mock/pay')) {
        window.location.href = p.paymentUrl;
        return;
      }
      setPay(p);
      setState('idle');
    } catch (e) {
      setState('idle');
      setError(e instanceof ApiError ? e.message : 'Không tạo được thanh toán');
    }
  };

  /** Giả lập cổng thanh toán gửi kết quả về backend */
  const mockPay = async (result: 'success' | 'fail') => {
    if (!pay) return;
    setState('paying');
    setError(null);
    try {
      const r = await api<{ bookingStatus?: string; paymentStatus: string }>(`/payments/mock/pay?${new URLSearchParams({ txnRef: pay.txnRef, amount: String(pay.amount), result })}`);
      setPay(null);
      if (r.bookingStatus === 'PAID') {
        setState('idle');
        load();
      } else if (r.bookingStatus === 'NEEDS_REFUND') {
        setState('failed');
        setError('Thanh toán xong nhưng ghế không còn. Đơn đã chuyển sang chờ hoàn tiền.');
        load();
      } else setState('failed');
    } catch (e) {
      setState('idle');
      setError(e instanceof ApiError ? e.message : 'Có lỗi xảy ra');
    }
  };

  const copy = () =>
    navigator.clipboard?.writeText(code).then(
      () => message.success('Đã chép mã vé'),
      () => undefined,
    );

  if (!code) return <Result status="info" title="Không có đơn cần thanh toán" extra={<Link className="btn-primary" to="/">Tìm chuyến</Link>} />;
  if (!user && ready)
    return (
      <Result
        status="info"
        title="Đăng nhập để thanh toán đơn"
        extra={
          <button className="btn-primary" onClick={() => requireLogin(load)}>
            Đăng nhập
          </button>
        }
      />
    );
  if (loadErr) return <Result status="warning" title={loadErr} extra={<Link className="btn-primary" to="/ve-cua-toi">Về vé của tôi</Link>} />;
  if (!booking)
    return (
      <div className="container section">
        <Spin />
      </div>
    );

  if (booking.status === 'PAID') {
    return (
      <div className="container section pay-success">
        <BookingSteps current={3} />
        <div className="ps-head">
          <span className="ps-check">
            <CheckCircleFilled />
          </span>
          <Tag color="green">
            <SafetyCertificateOutlined /> Đã xác nhận
          </Tag>
          <h1>Đặt vé và thanh toán thành công!</h1>
          <p className="muted">
            Cảm ơn {booking.contactName}. Vé điện tử đã được gửi tới {booking.contactEmail ?? 'email của bạn'}.
          </p>
          <div className="ps-code">
            <span>
              <small>Mã đặt vé / mã tra cứu</small>
              <b>{booking.code}</b>
            </span>
            <button className="btn-ghost" onClick={copy}>
              <CopyOutlined /> Sao chép
            </button>
          </div>
        </div>

        <article className="eticket">
          <header>
            <b>
              {booking.trip.originCity} → {booking.trip.destinationCity}
            </b>
            <span>
              {booking.trip.busType} · {booking.trip.plateNumber}
            </span>
          </header>
          <div className="et-body">
            <div className="et-main">
              <div className="et-times">
                <div>
                  <b>{fmtTime(booking.trip.departAt)}</b>
                  <small>{fmtDate(booking.trip.departAt)}</small>
                  <span>{booking.pickupStop.name}</span>
                </div>
                <i>{duration(booking.trip.departAt, booking.trip.arriveAt)}</i>
                <div className="to">
                  <b>{fmtTime(booking.trip.arriveAt)}</b>
                  <small>{fmtDate(booking.trip.arriveAt)}</small>
                  <span>{booking.dropoffStop.name}</span>
                </div>
              </div>
              <div className="et-pax">
                {booking.seats.map((s) => (
                  <span key={s.seatId}>
                    <b>{s.code}</b> {s.passengerName ?? booking.contactName}
                  </span>
                ))}
              </div>
              <div className="et-total">
                <span>Tổng thanh toán</span>
                <b>{money(booking.totalAmount)}</b>
              </div>
            </div>
            <div className="et-qr">
              <small>Mã QR lên xe</small>
              <TicketQr code={booking.code} size={140} />
              <small>Đưa mã này cho nhân viên khi lên xe</small>
            </div>
          </div>
          <footer>Vui lòng có mặt tại điểm đón trước 30 phút để nhân viên đối chiếu số ghế.</footer>
        </article>

        <div className="ps-actions">
          <Link className="btn-primary" to="/ve-cua-toi">
            Xem vé của tôi
          </Link>
          <Link className="btn-outline" to="/">
            Đặt thêm vé
          </Link>
        </div>
      </div>
    );
  }

  const payable = booking.status === 'PENDING_PAYMENT' && left !== 0;

  return (
    <div className="container section pay checkout">
      <BookingSteps current={2} />
      <div className="checkout-grid">
        <section className="card pay-box">
          <h2 className="sec-h">
            <LockOutlined /> Chọn phương thức thanh toán
          </h2>
          <div className="pay-methods" role="radiogroup" aria-label="Phương thức thanh toán">
            {METHODS.map((m) => (
              <div key={m.key} className={`pay-method ${m.on ? 'on' : 'off'}`} role="radio" aria-checked={m.on} aria-disabled={!m.on}>
                <span className="pm-radio" />
                <span className="pm-icon">{m.icon}</span>
                <span className="pm-text">
                  <b>{m.title}</b>
                  <small>{m.text}</small>
                </span>
                {!m.on && <Tag>Chưa bật</Tag>}
              </div>
            ))}
          </div>
          <p className="info-note">Cổng giả lập thay cho cổng thanh toán thật trong lúc phát triển, không thu tiền thật.</p>
          {!payable && (
            <Alert
              type="warning"
              showIcon
              message={booking.status === 'PENDING_PAYMENT' || booking.status === 'EXPIRED' ? 'Đơn đã hết thời gian thanh toán, ghế đã được trả lại. Bạn đặt lại chuyến khác nhé.' : `Đơn đang ở trạng thái: ${STATUS[booking.status]?.label ?? booking.status}`}
            />
          )}
          {state === 'failed' && <Alert type="warning" showIcon message={error ?? 'Thanh toán không thành công. Bạn có thể thử lại trước khi đơn hết hạn.'} />}
          {error && state !== 'failed' && <Alert type="error" showIcon message={error} />}
        </section>

        <aside className="card summary">
          {payable && left !== null && (
            <div className={`sum-hold ${left < 60 ? 'urgent' : ''}`}>
              <ClockCircleOutlined /> Thanh toán trong <b>{mmss(left)}</b>
            </div>
          )}
          <h3>Đơn {booking.code}</h3>
          <p className="sum-route">
            {booking.trip.originCity} → {booking.trip.destinationCity}
          </p>
          <p>
            {fmtDate(booking.trip.departAt)} · <b>{fmtTime(booking.trip.departAt)}</b> · Ghế {booking.seats.map((s) => s.code).join(', ')}
          </p>
          {booking.discountAmount > 0 && (
            <div className="sum-line">
              <span>Giảm giá{booking.couponCode ? ` (${booking.couponCode})` : ''}</span>
              <span>−{money(booking.discountAmount)}</span>
            </div>
          )}
          <div className="sum-total">
            <span>Tổng thanh toán</span>
            <b className="pay-amount">{money(booking.totalAmount)}</b>
          </div>
          {payable && (
            <div className="pay-actions">
              {pay ? (
                <>
                  <button className="btn-primary btn-block" disabled={state === 'paying'} onClick={() => mockPay('success')}>
                    <LockOutlined /> {state === 'paying' ? 'Đang xử lý…' : 'Giả lập thành công'}
                  </button>
                  <button className="btn-outline btn-block" disabled={state === 'paying'} onClick={() => mockPay('fail')}>
                    Giả lập thất bại
                  </button>
                </>
              ) : (
                <button className="btn-primary btn-block" disabled={state === 'paying'} onClick={start}>
                  <LockOutlined /> {state === 'paying' ? 'Đang xử lý…' : 'Thanh toán'}
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
