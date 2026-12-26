import { CameraOutlined, CheckCircleOutlined, DownloadOutlined, PrinterOutlined } from '@ant-design/icons';
import { Alert, DatePicker, Empty, Form, Input, Progress, Result, Select, Table, Tabs, Tag } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, download } from '../api';
import { useAuth } from '../auth';
import { SeatSelector } from '../components/SeatSelector';
import { TicketCard } from '../components/TicketCard';
import { TicketQr } from '../components/TicketQr';
import { fmtDate, fmtTime, money, vnToday } from '../format';
import { message } from '../notify';
import type { Booking, PickedSeats } from '../types';

/** Chuyến trong ngày cho nhân viên (GET /staff/trips?date=) */
interface StaffTrip {
  id: number;
  departAt: string;
  arriveAt: string;
  basePrice: number;
  status: string;
  originCity: string;
  destinationCity: string;
  busType: string;
  plateNumber: string;
  totalSeats: number;
  soldSeats: number;
}

interface Manifest {
  trip: { id: number; departAt: string; originCity: string; destinationCity: string; busType: string; plateNumber: string };
  total: number;
  checkedIn: number;
  passengers: { itemId: number; code: string; seat: string; name: string; phone: string; channel: string; pickup: string; dropoff: string; checkedInAt: string | null }[];
}

const errMsg = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const tripLabel = (t: StaffTrip) => `${fmtTime(t.departAt)} · ${t.originCity} → ${t.destinationCity} · ${t.busType} · ${t.plateNumber} (đã bán ${t.soldSeats}/${t.totalSeats})`;

function useStaffTrips(date: string) {
  const [trips, setTrips] = useState<StaffTrip[] | null>(null);
  const reload = useCallback(() => {
    api<StaffTrip[]>(`/staff/trips?${new URLSearchParams({ date })}`)
      .then(setTrips)
      .catch(() => setTrips([]));
  }, [date]);
  useEffect(reload, [reload]);
  return { trips, reload };
}

/** F23, F24: quầy nhân viên – bán vé tại quầy (thu tiền mặt), soát vé lên xe, danh sách hành khách */
export function Staff() {
  const { user, ready, requireLogin } = useAuth();
  useEffect(() => {
    if (!user && ready) requireLogin();
  }, [user, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!user) return <Result status="403" title="Cần đăng nhập tài khoản nhân viên" />;
  if (user.role !== 'STAFF' && user.role !== 'ADMIN') return <Result status="403" title="Trang này dành cho nhân viên nhà xe" />;
  return (
    <div className="container section staff">
      <div className="page-head">
        <div>
          <h1>Quầy nhân viên</h1>
          <p className="muted">Bán vé trực tiếp cho khách tại quầy và soát vé khi khách lên xe.</p>
        </div>
      </div>
      <Tabs
        className="pill-tabs"
        destroyOnHidden
        items={[
          { key: 'sell', label: 'Bán vé tại quầy', children: <CounterSale /> },
          { key: 'check', label: 'Soát vé & danh sách hành khách', children: <CheckIn /> },
        ]}
      />
    </div>
  );
}

interface CounterForm {
  contactName: string;
  contactPhone: string;
  contactEmail?: string;
  names?: string[];
  genders?: 'FEMALE'[];
}

/** F23: chọn chuyến → chọn ghế (nhân viên giữ ghế) → nhập thông tin khách → thu tiền mặt, xuất vé */
function CounterSale() {
  const [date, setDate] = useState(vnToday());
  const { trips, reload } = useStaffTrips(date);
  const [tripId, setTripId] = useState<number | null>(null);
  const [picked, setPicked] = useState<PickedSeats | null>(null);
  const [done, setDone] = useState<Booking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<CounterForm>();
  const trip = trips?.find((t) => t.id === tripId) ?? null;
  const now = new Date().toISOString();
  const bookable = (trips ?? []).filter((t) => t.status === 'SCHEDULED' && t.departAt > now);

  const sell = async (v: CounterForm) => {
    if (!picked) return;
    setSaving(true);
    setError(null);
    try {
      const b = await api<Booking>('/staff/bookings', {
        method: 'POST',
        body: {
          tripId: picked.tripId,
          seatIds: picked.seatIds,
          pickupStopId: picked.pickupStopId,
          dropoffStopId: picked.dropoffStopId,
          contactName: v.contactName.trim(),
          contactPhone: v.contactPhone.trim(),
          contactEmail: v.contactEmail?.trim() || undefined,
          passengerNames: picked.seatIds.map((_, i) => v.names?.[i]?.trim() || v.contactName.trim()),
          passengerGenders: picked.seatIds.map((_, i) => v.genders?.[i] ?? null),
        },
      });
      setDone(b);
      setPicked(null);
      form.resetFields();
      reload();
      message.success(`Đã bán vé ${b.code} – thu tiền mặt ${money(b.totalAmount)}`);
    } catch (e) {
      setError(errMsg(e, 'Không bán được vé'));
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <div className="counter-done">
        <TicketCard b={done} />
        <div className="print-qr">
          <TicketQr code={done.code} size={130} />
        </div>
        <div className="ticket-actions">
          <button className="btn-primary" onClick={() => window.print()}>
            <PrinterOutlined /> In vé
          </button>
          <button className="btn-outline" onClick={() => download(`/bookings/${done.code}/pdf`, `ve-${done.code}.pdf`).catch((e) => message.error(errMsg(e, 'Không tải được vé')))}>
            <DownloadOutlined /> Tải PDF
          </button>
          <button className="btn-ghost" onClick={() => setDone(null)}>
            Bán vé tiếp
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="toolbar">
        <DatePicker
          id="counter-date"
          value={dayjs(date)}
          allowClear={false}
          format="DD/MM/YYYY"
          disabledDate={(d) => d.format('YYYY-MM-DD') < vnToday()}
          onChange={(d) => {
            if (!d) return;
            setDate(d.format('YYYY-MM-DD'));
            setTripId(null);
            setPicked(null);
          }}
        />
        <Select
          id="counter-trip"
          style={{ minWidth: 'min(360px, 100%)', flex: 1 }}
          placeholder="Chọn chuyến"
          loading={!trips}
          value={tripId ?? undefined}
          onChange={(v: number) => {
            setTripId(v);
            setPicked(null);
          }}
          options={bookable.map((t) => ({ value: t.id, label: tripLabel(t) }))}
          notFoundContent="Không còn chuyến bán được trong ngày"
        />
      </div>
      {!trip && <Empty description="Chọn ngày và chuyến để bán vé" />}
      {trip && !picked && <SeatSelector key={trip.id} tripId={trip.id} busType={trip.busType} departAt={trip.departAt} mode="counter" onContinue={setPicked} />}
      <section className="card" hidden={!(trip && picked)}>
        <h3>
          Thông tin khách · ghế {picked?.seatCodes.join(', ')} · {money((picked?.price ?? 0) * (picked?.seatIds.length ?? 0))}
        </h3>
        <Form form={form} layout="vertical" onFinish={sell} requiredMark={false}>
          <div className="two-col">
            <Form.Item name="contactName" label="Họ tên người mua" rules={[{ required: true, whitespace: true, min: 2, message: 'Nhập họ tên' }]}>
              <Input id="c-name" />
            </Form.Item>
            <Form.Item name="contactPhone" label="Số điện thoại" rules={[{ required: true, pattern: /^0\d{9}$/, message: 'Số điện thoại 10 số, bắt đầu bằng 0' }]}>
              <Input id="c-phone" />
            </Form.Item>
          </div>
          <Form.Item name="contactEmail" label="Email (nếu khách muốn nhận vé điện tử)" rules={[{ type: 'email', message: 'Email không hợp lệ' }]}>
            <Input id="c-email" />
          </Form.Item>
          {picked?.seatCodes.map((code, i) => (
            <Form.Item key={code} name={['names', i]} label={`Tên hành khách ghế ${code}`} rules={[{ max: 100, message: 'Tối đa 100 ký tự' }]}>
              <Input id={`c-pax-${code}`} placeholder="Để trống = người mua" />
            </Form.Item>
          ))}
          {picked?.seatCodes.map(
            (code, i) =>
              picked.femaleOnly?.[i] && (
                <Form.Item key={`g-${code}`} name={['genders', i]} label={`Ghế ${code} dành cho nữ`} rules={[{ required: true, message: 'Xác nhận hành khách là nữ hoặc chọn ghế khác' }]}>
                  <Select id={`c-gender-${code}`} placeholder="Giới tính hành khách" options={[{ value: 'FEMALE', label: 'Nữ' }]} />
                </Form.Item>
              ),
          )}
          {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />}
          <div className="ticket-actions">
            <button className="btn-primary" type="submit" disabled={saving}>
              {saving ? 'Đang xuất vé…' : 'Thu tiền mặt & xuất vé'}
            </button>
            <button className="btn-ghost" type="button" onClick={() => setPicked(null)}>
              Chọn lại ghế
            </button>
          </div>
        </Form>
      </section>
    </div>
  );
}

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/** F24: soát vé bằng mã hoặc quét QR, xem danh sách hành khách và ai đã lên xe */
function CheckIn() {
  const [date, setDate] = useState(vnToday());
  const { trips } = useStaffTrips(date);
  const [tripId, setTripId] = useState<number | null>(null);
  const [m, setM] = useState<Manifest | null>(null);
  const [code, setCode] = useState('');
  const [last, setLast] = useState<{ ok: boolean; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window;

  const loadManifest = useCallback((id: number) => {
    api<Manifest>(`/staff/trips/${id}/passengers`)
      .then(setM)
      .catch((e) => message.error(errMsg(e, 'Không tải được danh sách')));
  }, []);

  useEffect(() => {
    if (tripId) loadManifest(tripId);
  }, [tripId, loadManifest]);

  const stopScan = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setScanning(false);
  };
  useEffect(() => () => stopScan(), []);

  const checkin = async (raw: string) => {
    const c = raw.trim();
    if (!c) return;
    try {
      const r = await api<{ alreadyCheckedIn: boolean; ticket: Booking }>('/staff/checkin', { method: 'POST', body: { code: c } });
      const t = r.ticket;
      const wrongTrip = tripId != null && t.trip.id !== tripId;
      setLast({
        ok: !r.alreadyCheckedIn && !wrongTrip,
        text: `${t.code} · ghế ${t.seats.map((s) => s.code).join(', ')} · ${t.contactName}${r.alreadyCheckedIn ? ' – VÉ NÀY ĐÃ SOÁT TRƯỚC ĐÓ' : ''}${
          wrongTrip ? ` – LƯU Ý: vé thuộc chuyến ${fmtTime(t.trip.departAt)} ${fmtDate(t.trip.departAt)} ${t.trip.originCity} → ${t.trip.destinationCity}` : ''
        }`,
      });
      setCode('');
      if (tripId) loadManifest(tripId);
    } catch (e) {
      setLast({ ok: false, text: errMsg(e, 'Không soát được vé') });
    }
  };

  const startScan = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
      const det = new Ctor({ formats: ['qr_code'] });
      const loop = async () => {
        const v = videoRef.current;
        if (!streamRef.current) return;
        if (v && v.srcObject !== stream) {
          v.srcObject = stream;
          await v.play().catch(() => undefined);
        }
        try {
          const found = v ? await det.detect(v) : [];
          if (found[0]?.rawValue) {
            stopScan();
            await checkin(found[0].rawValue);
            return;
          }
        } catch {
          /* khung hình chưa sẵn sàng */
        }
        setTimeout(() => requestAnimationFrame(loop), 250);
      };
      requestAnimationFrame(loop);
    } catch {
      message.error('Không mở được camera. Hãy nhập mã vé bằng tay.');
      stopScan();
    }
  };

  return (
    <div>
      <div className="toolbar">
        <DatePicker
          id="check-date"
          value={dayjs(date)}
          allowClear={false}
          format="DD/MM/YYYY"
          onChange={(d) => {
            if (!d) return;
            setDate(d.format('YYYY-MM-DD'));
            setTripId(null);
            setM(null);
          }}
        />
        <Select
          id="check-trip"
          style={{ minWidth: 'min(360px, 100%)', flex: 1 }}
          placeholder="Chọn chuyến để xem danh sách hành khách"
          loading={!trips}
          value={tripId ?? undefined}
          onChange={(v?: number) => {
            setTripId(v ?? null);
            if (!v) setM(null);
          }}
          allowClear
          options={(trips ?? []).map((t) => ({ value: t.id, label: tripLabel(t) }))}
        />
      </div>
      <section className="card checkin-box">
        <h3>Soát vé lên xe</h3>
        <div className="toolbar">
          <Input id="checkin-code" placeholder="Nhập mã vé hoặc quét QR trên vé" value={code} onChange={(e) => setCode(e.target.value)} onPressEnter={() => checkin(code)} style={{ maxWidth: 380 }} />
          <button className="btn-primary" onClick={() => checkin(code)}>
            <CheckCircleOutlined /> Xác nhận lên xe
          </button>
          {canScan && (
            <button className="btn-outline" onClick={scanning ? stopScan : startScan}>
              <CameraOutlined /> {scanning ? 'Tắt camera' : 'Quét QR bằng camera'}
            </button>
          )}
        </div>
        {!canScan && <p className="hint">Trình duyệt này chưa hỗ trợ quét QR trực tiếp; nhập mã in dưới mã QR trên vé.</p>}
        {scanning && <video ref={videoRef} className="scan-video" muted playsInline />}
        {last && <Alert type={last.ok ? 'success' : 'warning'} showIcon message={last.text} style={{ marginTop: 12 }} />}
      </section>
      {m && (
        <section className="card">
          <div className="page-head">
            <h3>
              Danh sách hành khách · {fmtTime(m.trip.departAt)} {fmtDate(m.trip.departAt)} · {m.trip.originCity} → {m.trip.destinationCity} · {m.trip.plateNumber}
            </h3>
            <div style={{ minWidth: 200 }}>
              <small className="muted">
                Đã lên xe {m.checkedIn}/{m.total}
              </small>
              <Progress percent={m.total ? Math.round((m.checkedIn / m.total) * 100) : 0} size="small" showInfo={false} />
            </div>
          </div>
          <Table
            size="small"
            rowKey="itemId"
            dataSource={m.passengers}
            pagination={false}
            scroll={{ x: true }}
            locale={{ emptyText: 'Chưa có hành khách đã thanh toán' }}
            columns={[
              { title: 'Ghế', dataIndex: 'seat', width: 70 },
              { title: 'Hành khách', dataIndex: 'name' },
              { title: 'SĐT', dataIndex: 'phone' },
              { title: 'Mã vé', dataIndex: 'code' },
              { title: 'Điểm đón', dataIndex: 'pickup' },
              { title: 'Kênh', dataIndex: 'channel', render: (v: string) => (v === 'COUNTER' ? 'Tại quầy' : 'Online') },
              {
                title: 'Lên xe',
                dataIndex: 'checkedInAt',
                render: (v: string | null, r) =>
                  v ? (
                    <Tag color="green">{fmtTime(v)}</Tag>
                  ) : (
                    <button className="btn-ghost" onClick={() => checkin(r.code)}>
                      Soát
                    </button>
                  ),
              },
            ]}
          />
        </section>
      )}
    </div>
  );
}
