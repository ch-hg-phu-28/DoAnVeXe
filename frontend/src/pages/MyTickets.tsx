import { DownloadOutlined, SwapOutlined } from '@ant-design/icons';
import { Empty, Input, Modal, Popconfirm, Rate, Segmented, Skeleton, Tooltip } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api, download } from '../api';
import { useAuth } from '../auth';
import { TicketCard } from '../components/TicketCard';
import { money } from '../format';
import { message } from '../notify';
import type { Booking } from '../types';

/** Ước tính phí hủy theo cùng quy tắc với backend (booking/cancel-policy.ts): trước 24 giờ mất 10%, từ 4 đến 24 giờ mất 30%, dưới 4 giờ không hủy được */
function cancelQuote(b: Booking) {
  const hours = (new Date(b.trip.departAt).getTime() - Date.now()) / 3_600_000;
  const feePercent = hours >= 24 ? 10 : hours >= 4 ? 30 : null;
  if (feePercent === null) return null;
  const fee = Math.round((b.totalAmount * feePercent) / 100);
  return { feePercent, fee, refund: b.totalAmount - fee };
}

const RATE_TEXT = ['Rất tệ', 'Chưa tốt', 'Bình thường', 'Tốt', 'Rất tốt'];

/** F16: danh sách vé của khách đã đăng nhập – lọc sắp đi / đã đi, thanh toán tiếp, tải vé PDF, hủy vé; F20: đánh giá chuyến đã đi */
export function MyTickets() {
  const { user, ready, requireLogin } = useAuth();
  const [list, setList] = useState<Booking[] | null>(null);
  const [tab, setTab] = useState<'upcoming' | 'past' | 'all'>('upcoming');
  const [reviewing, setReviewing] = useState<Booking | null>(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(() => {
    api<Booking[]>('/bookings/me')
      .then(setList)
      .catch((e) => message.error(e instanceof ApiError ? e.message : 'Không tải được vé'));
  }, []);

  // Chờ biết chắc đã/chưa đăng nhập rồi mới tải, tránh gọi API hai lần khi mở trang
  useEffect(() => {
    if (!ready) return;
    if (user) load();
    else requireLogin(load);
  }, [user?.id, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = async (b: Booking) => {
    try {
      const r = await api<Booking>(`/bookings/${b.code}/cancel`, { method: 'POST', body: {} });
      message.success(r.refundAmount != null ? `Đã hủy vé. Số tiền hoàn: ${money(r.refundAmount)}` : 'Đã hủy đơn');
      load();
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : 'Không hủy được vé');
    }
  };

  const openReview = (b: Booking) => {
    setRating(5);
    setComment('');
    setReviewing(b);
  };

  const sendReview = async () => {
    if (!reviewing || !rating) return;
    setSending(true);
    try {
      await api(`/bookings/${reviewing.code}/review`, { method: 'POST', body: { rating, comment: comment.trim() || undefined } });
      message.success('Cảm ơn bạn đã đánh giá chuyến đi!');
      setReviewing(null);
      load();
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : 'Không gửi được đánh giá');
    } finally {
      setSending(false);
    }
  };

  const pdf = async (b: Booking) => {
    try {
      await download(`/bookings/${b.code}/pdf`, `ve-${b.code}.pdf`);
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : 'Không tải được vé');
    }
  };

  if (!user) {
    return (
      <div className="container section">
        <Empty description="Đăng nhập để xem vé của bạn">
          <button className="btn-primary" onClick={() => requireLogin(load)}>
            Đăng nhập
          </button>
        </Empty>
      </div>
    );
  }

  const now = new Date().toISOString();
  const shown = (list ?? []).filter((b) =>
    tab === 'all' ? true : tab === 'upcoming' ? b.trip.departAt > now && (b.status === 'PAID' || b.status === 'PENDING_PAYMENT') : b.trip.departAt <= now && b.status === 'PAID',
  );

  return (
    <div className="container section">
      <div className="page-head">
        <div>
          <h1>Vé của tôi</h1>
          <p className="muted">Xem mã QR lên xe, tải vé PDF hoặc hủy vé. Hủy vé mất phí 10% nếu trước giờ chạy 24 giờ, 30% nếu từ 4 đến 24 giờ; dưới 4 giờ thì không hủy được. Đổi vé miễn phí trước giờ chạy ít nhất 12 giờ.</p>
        </div>
        <Segmented
          value={tab}
          onChange={(v) => setTab(v as typeof tab)}
          options={[
            { value: 'upcoming', label: 'Sắp đi' },
            { value: 'past', label: 'Đã đi' },
            { value: 'all', label: 'Tất cả' },
          ]}
        />
      </div>
      {!list && <Skeleton active />}
      {list && !shown.length && (
        <Empty description={tab === 'upcoming' ? 'Bạn chưa có chuyến sắp đi' : tab === 'past' ? 'Chưa có chuyến đã đi' : 'Bạn chưa đặt vé nào'}>
          <Link className="btn-primary" to="/">
            Tìm chuyến
          </Link>
        </Empty>
      )}
      <div className="ticket-list">
        {shown.map((b) => {
          const future = b.trip.departAt > now;
          const quote = b.status === 'PAID' ? cancelQuote(b) : null;
          return (
            <TicketCard
              key={b.code}
              b={b}
              actions={
                <>
                  {b.status === 'PENDING_PAYMENT' && (
                    <Link className="btn-primary" to={`/thanh-toan?${new URLSearchParams({ code: b.code })}`}>
                      Thanh toán
                    </Link>
                  )}
                  {b.status === 'PAID' && (
                    <button className="btn-outline" onClick={() => pdf(b)}>
                      <DownloadOutlined /> Tải vé PDF
                    </button>
                  )}
                  {b.canChange && (
                    <Link className="btn-outline" to={`/doi-ve/${b.code}`}>
                      <SwapOutlined /> Đổi vé
                    </Link>
                  )}
                  {b.status === 'PAID' && future && !quote && (
                    <Tooltip title="Theo chính sách, vé chỉ hủy được trước giờ khởi hành ít nhất 4 giờ. Bạn có thể gửi yêu cầu hỗ trợ.">
                      <button className="btn-outline danger" disabled>
                        Hủy vé
                      </button>
                    </Tooltip>
                  )}
                  {((b.status === 'PAID' && quote) || b.status === 'PENDING_PAYMENT') && future && (
                    <Popconfirm
                      title="Hủy vé này?"
                      description={
                        quote ? (
                          <div className="cancel-quote">
                            <div>
                              Đã thanh toán: <b>{money(b.totalAmount)}</b>
                            </div>
                            <div>
                              Phí hủy ({quote.feePercent}%): <b>−{money(quote.fee)}</b>
                            </div>
                            <div>
                              Số tiền được hoàn: <b className="refund">{money(quote.refund)}</b>
                            </div>
                          </div>
                        ) : (
                          'Đơn chưa thanh toán sẽ bị hủy, bạn không mất phí.'
                        )
                      }
                      okText="Hủy vé"
                      cancelText="Không"
                      onConfirm={() => cancel(b)}
                    >
                      <button className="btn-outline danger">Hủy vé</button>
                    </Popconfirm>
                  )}
                  {b.canReview && (
                    <button className="btn-primary" onClick={() => openReview(b)}>
                      Đánh giá chuyến đi
                    </button>
                  )}
                  {b.review && (
                    <span className="my-review" title={b.review.comment ?? undefined}>
                      Bạn đã đánh giá <Rate disabled value={b.review.rating} />
                    </span>
                  )}
                  <Link className="btn-ghost" to={`/ho-tro?ve=${b.code}`}>
                    Hỗ trợ
                  </Link>
                </>
              }
            />
          );
        })}
      </div>
      <Modal
        open={!!reviewing}
        title={reviewing ? `Đánh giá chuyến ${reviewing.trip.originCity} → ${reviewing.trip.destinationCity}` : ''}
        onCancel={() => setReviewing(null)}
        onOk={sendReview}
        okText="Gửi đánh giá"
        cancelText="Để sau"
        okButtonProps={{ disabled: !rating, loading: sending }}
        destroyOnHidden
      >
        <p className="muted">Mỗi vé chỉ đánh giá được một lần. Điểm trung bình hiện ở trang tìm chuyến của tuyến này.</p>
        <Rate value={rating} onChange={setRating} tooltips={RATE_TEXT} /> <span className="muted">{RATE_TEXT[rating - 1] ?? ''}</span>
        <Input.TextArea id="review-comment" rows={3} style={{ marginTop: 12 }} placeholder="Chia sẻ thêm về chuyến đi (không bắt buộc)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} showCount />
      </Modal>
    </div>
  );
}
