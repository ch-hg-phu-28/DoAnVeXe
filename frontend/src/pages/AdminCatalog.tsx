import { WomanOutlined } from '@ant-design/icons';
import { App, DatePicker, Empty, Form, Input, InputNumber, Modal, Select, Skeleton, Switch, Table, Tag, TimePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, api } from '../api';
import { fmtTime, money, vnToday } from '../format';
import { message } from '../notify';
import type { RouteInfo, SeatMap, StaffTrip, Stop } from '../types';

export const errMsg = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
/** Tải dữ liệu hỏng thì báo lỗi, không để trang trống như thể chưa có dữ liệu */
const loadFail = (what: string) => (e: unknown) => void message.error(errMsg(e, `Không tải được ${what}`));
const minutesText = (m: number) => `${Math.floor(m / 60)} giờ${m % 60 ? ` ${m % 60} phút` : ''}`;

/** Các ô số liệu ở đầu trang quản trị */
export function MiniKpis({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="mini-kpis">
      {items.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
    </div>
  );
}

/** Sơ đồ ghế theo tầng, dùng cho cả sơ đồ mẫu (F26) và ghế của một chuyến */
function SeatGrid<T extends { code: string; floor: number; rowNo: number; colNo: number }>({ floors, cols, seats, render }: { floors: number; cols: number; seats: T[]; render: (s: T, place: { gridRow: number; gridColumn: number }) => ReactNode }) {
  return (
    <div className="decks">
      {Array.from({ length: floors }, (_, f) => (
        <div className="deck" key={f}>
          <div className="deck-title">{floors > 1 ? `Tầng ${f === 0 ? 'dưới' : 'trên'}` : 'Sơ đồ ghế'}</div>
          <div className="deck-grid" style={{ gridTemplateColumns: `repeat(${cols}, 52px)` }}>
            {seats.filter((s) => s.floor === f + 1).map((s) => render(s, { gridRow: s.rowNo, gridColumn: s.colNo }))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ======================= F25: tuyến và điểm đón/trả =======================

const STOP_TYPE: Record<Stop['type'], { label: string; color: string }> = {
  PICKUP: { label: 'Đón', color: 'green' },
  DROPOFF: { label: 'Trả', color: 'blue' },
  BOTH: { label: 'Đón/Trả', color: 'purple' },
};
interface RouteForm {
  originCity: string;
  destinationCity: string;
  distanceKm?: number | null;
  durationMinutes?: number | null;
  stops: { id?: number; name: string; address: string; type: Stop['type']; offsetMinutes?: number | null }[];
}

export function RoutesPanel() {
  const [routes, setRoutes] = useState<RouteInfo[] | null>(null);
  const [editing, setEditing] = useState<RouteInfo | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<RouteForm>();
  const load = () => api<RouteInfo[]>('/routes?all=1').then(setRoutes).catch((e) => {
    setRoutes((old) => old ?? []);
    loadFail('danh sách tuyến')(e);
  });
  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    if (editing !== 'new') form.setFieldsValue({ ...editing, stops: editing.stops.map(({ id, name, address, type, offsetMinutes }) => ({ id, name, address, type, offsetMinutes })) });
  }, [editing]);

  const toggle = async (r: RouteInfo, isActive: boolean) => {
    try {
      await api(`/routes/${r.id}`, { method: 'PATCH', body: { isActive } });
      message.success(isActive ? 'Đã mở bán tuyến' : 'Đã ngừng bán tuyến. Vé đã bán vẫn giữ nguyên.');
      load();
    } catch (e) {
      message.error(errMsg(e, 'Không cập nhật được'));
    }
  };

  const save = async (v: RouteForm) => {
    // Số thứ tự lấy theo thứ tự dòng trên form; giữ id để vé đã bán không đổi điểm đón/trả
    const stops = v.stops.map((s, i) => ({ ...(s.id ? { id: s.id } : {}), name: s.name, address: s.address, type: s.type, orderNo: i + 1, offsetMinutes: s.offsetMinutes ?? 0 }));
    const body = { originCity: v.originCity, destinationCity: v.destinationCity, distanceKm: v.distanceKm ?? null, durationMinutes: v.durationMinutes ?? null, stops };
    setSaving(true);
    try {
      if (editing && editing !== 'new') await api(`/routes/${editing.id}`, { method: 'PATCH', body });
      else await api('/routes', { method: 'POST', body });
      message.success(editing === 'new' ? 'Đã thêm tuyến' : 'Đã lưu tuyến');
      setEditing(null);
      load();
    } catch (e) {
      message.error(errMsg(e, 'Không lưu được tuyến'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="toolbar">
        <button className="btn-primary" onClick={() => setEditing('new')}>
          Thêm tuyến
        </button>
      </div>
      {!routes && <Skeleton active />}
      {routes?.length === 0 && <Empty description="Chưa có tuyến nào" />}
      {routes?.map((r) => (
        <section key={r.id} className="card">
          <div className="page-head">
            <h3>
              {r.originCity} → {r.destinationCity}{' '}
              <small className="muted">{[r.distanceKm && `${r.distanceKm} km`, r.durationMinutes && minutesText(r.durationMinutes)].filter(Boolean).join(' · ')}</small>
            </h3>
            <span className="row-actions">
              <button className="btn-ghost" onClick={() => setEditing(r)} aria-label={`Sửa tuyến ${r.originCity} → ${r.destinationCity}`}>
                Sửa tuyến
              </button>
              <label className="switch-label">
                <Switch size="small" checked={r.isActive} onChange={(x) => toggle(r, x)} aria-label={`Mở bán tuyến ${r.originCity} → ${r.destinationCity}`} /> {r.isActive ? 'Đang bán' : 'Ngừng bán'}
              </label>
            </span>
          </div>
          <ol className="stop-admin">
            {r.stops.map((s) => (
              <li key={s.id}>
                <Tag color={STOP_TYPE[s.type].color}>{STOP_TYPE[s.type].label}</Tag>
                <b>{s.name}</b>{' '}
                <span className="muted">
                  {s.address} · {s.offsetMinutes ? `sau ${s.offsetMinutes} phút` : 'lúc xuất bến'}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
      <Modal open={!!editing} title={editing && editing !== 'new' ? `Sửa tuyến ${editing.originCity} → ${editing.destinationCity}` : 'Thêm tuyến'} onCancel={() => setEditing(null)} onOk={() => form.submit()} confirmLoading={saving} okText={editing === 'new' ? 'Thêm' : 'Lưu'} cancelText="Hủy" width={900} forceRender>
        <Form form={form} layout="vertical" onFinish={save} requiredMark={false} initialValues={{ stops: [{ type: 'PICKUP', offsetMinutes: 0 }, { type: 'DROPOFF' }] }}>
          <div className="two-col">
            <Form.Item name="originCity" label="Điểm đi" rules={[{ required: true, min: 2, whitespace: true, message: 'Nhập điểm đi' }]}>
              <Input id="r-origin" maxLength={100} />
            </Form.Item>
            <Form.Item name="destinationCity" label="Điểm đến" rules={[{ required: true, min: 2, whitespace: true, message: 'Nhập điểm đến' }]}>
              <Input id="r-dest" maxLength={100} />
            </Form.Item>
            <Form.Item name="distanceKm" label="Quãng đường (km)">
              <InputNumber id="r-km" min={1} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="durationMinutes" label="Thời gian đi (phút)">
              <InputNumber id="r-min" min={1} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <h4>Điểm đón, điểm trả theo thứ tự xe chạy</h4>
          <p className="hint">Điểm đã có khách đặt vé thì sửa được tên, địa chỉ, giờ; không xóa hoặc đảo thứ tự được.</p>
          <Form.List name="stops">
            {(fields, { add, remove }) => (
              <>
                <div className="stop-row stop-short stop-head" aria-hidden="true">
                  <span>Loại</span>
                  <span>Tên điểm</span>
                  <span>Địa chỉ</span>
                  <span>Sau xuất bến (phút)</span>
                  <span />
                </div>
                {fields.map((f) => (
                  <div className="stop-row stop-short" key={f.key}>
                    <Form.Item name={[f.name, 'type']} rules={[{ required: true, message: 'Chọn loại' }]}>
                      <Select options={(Object.keys(STOP_TYPE) as Stop['type'][]).map((value) => ({ value, label: STOP_TYPE[value].label }))} aria-label={`Loại điểm ${f.name + 1}`} />
                    </Form.Item>
                    <Form.Item name={[f.name, 'name']} rules={[{ required: true, min: 2, whitespace: true, message: 'Nhập tên' }]}>
                      <Input placeholder="Tên điểm" maxLength={200} aria-label={`Tên điểm ${f.name + 1}`} />
                    </Form.Item>
                    <Form.Item name={[f.name, 'address']} rules={[{ required: true, min: 2, whitespace: true, message: 'Nhập địa chỉ' }]}>
                      <Input placeholder="Địa chỉ" maxLength={300} aria-label={`Địa chỉ điểm ${f.name + 1}`} />
                    </Form.Item>
                    <Form.Item name={[f.name, 'offsetMinutes']} rules={[{ required: true, message: 'Nhập số phút' }]}>
                      <InputNumber min={0} precision={0} aria-label={`Số phút sau xuất bến của điểm ${f.name + 1}`} />
                    </Form.Item>
                    <button type="button" className="btn-ghost" onClick={() => remove(f.name)} aria-label={`Xóa điểm ${f.name + 1}`} disabled={fields.length <= 2}>
                      ✕
                    </button>
                  </div>
                ))}
                {/* Chèn trước điểm cuối vì điểm cuối của tuyến luôn là điểm trả */}
                <button type="button" className="btn-outline" onClick={() => add({ type: 'PICKUP' }, Math.max(fields.length - 1, 0))}>
                  Thêm điểm
                </button>
              </>
            )}
          </Form.List>
        </Form>
      </Modal>
    </div>
  );
}

// ======================= F26: xe và sơ đồ ghế =======================

interface LayoutSeat {
  id: number;
  code: string;
  floor: number;
  rowNo: number;
  colNo: number;
  femaleOnly: boolean;
}
interface Layout {
  id: number;
  name: string;
  floors: number;
  rows: number;
  cols: number;
  seats: LayoutSeat[];
}
interface Bus {
  id: number;
  operatorId: number;
  plateNumber: string;
  busType: string;
  seatLayoutId: number;
  layout: Omit<Layout, 'seats'>;
}

export function BusesPanel() {
  const [buses, setBuses] = useState<Bus[] | null>(null);
  const [layouts, setLayouts] = useState<Layout[] | null>(null);
  const [layoutId, setLayoutId] = useState<number | null>(null);
  const [editing, setEditing] = useState<Bus | 'new' | null>(null);
  const [newLayout, setNewLayout] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busForm] = Form.useForm();
  const [layoutForm] = Form.useForm();
  const size = Form.useWatch([], layoutForm) as { floors?: number; rows?: number; cols?: number } | undefined;

  const load = () => {
    api<Bus[]>('/buses').then(setBuses).catch((e) => {
      setBuses((old) => old ?? []);
      loadFail('danh sách xe')(e);
    });
    api<Layout[]>('/seat-layouts')
      .then((l) => {
        setLayouts(l);
        setLayoutId((cur) => cur ?? l[0]?.id ?? null);
      })
      .catch(loadFail('sơ đồ ghế'));
  };
  useEffect(load, []);
  useEffect(() => {
    if (!editing) return;
    busForm.resetFields();
    if (editing !== 'new') busForm.setFieldsValue(editing);
  }, [editing]);

  const saveBus = async (v: { plateNumber: string; busType: string; seatLayoutId: number }) => {
    const body = { plateNumber: v.plateNumber, busType: v.busType, seatLayoutId: v.seatLayoutId };
    setSaving(true);
    try {
      if (editing && editing !== 'new') await api(`/buses/${editing.id}`, { method: 'PATCH', body });
      else await api('/buses', { method: 'POST', body });
      message.success(editing === 'new' ? 'Đã thêm xe. Xếp lịch cho xe ở mục Chuyến xe.' : 'Đã lưu xe');
      setEditing(null);
      load();
    } catch (e) {
      message.error(errMsg(e, 'Không lưu được xe'));
    } finally {
      setSaving(false);
    }
  };

  const saveLayout = async (v: { name: string; floors: number; rows: number; cols: number }) => {
    setSaving(true);
    try {
      const l = await api<Layout>('/seat-layouts', { method: 'POST', body: v });
      message.success(`Đã tạo sơ đồ ${l.seats.length} ghế`);
      setNewLayout(false);
      layoutForm.resetFields();
      setLayoutId(l.id);
      load();
    } catch (e) {
      message.error(errMsg(e, 'Không tạo được sơ đồ'));
    } finally {
      setSaving(false);
    }
  };

  const toggleFemale = async (s: LayoutSeat) => {
    try {
      await api(`/seats/${s.id}`, { method: 'PATCH', body: { femaleOnly: !s.femaleOnly } });
      message.success(s.femaleOnly ? `Ghế ${s.code} bán cho mọi khách` : `Ghế ${s.code} chỉ bán cho khách nữ`);
      load();
    } catch (e) {
      message.error(errMsg(e, 'Không đổi được ghế'));
    }
  };

  const layout = layouts?.find((l) => l.id === layoutId);
  const seatsOf = (id: number) => layouts?.find((l) => l.id === id)?.seats.length ?? 0;
  const layoutOptions = layouts?.map((l) => ({ value: l.id, label: `${l.name} (${l.seats.length} ghế)` }));
  return (
    <div>
      <MiniKpis
        items={[
          ['Số xe', buses?.length ?? '–'],
          ['Sơ đồ ghế', layouts?.length ?? '–'],
          ['Tổng số ghế của đội xe', buses && layouts ? buses.reduce((n, b) => n + seatsOf(b.seatLayoutId), 0).toLocaleString('vi-VN') : '–'],
        ]}
      />
      <section className="card">
        <div className="page-head">
          <h3>Đội xe</h3>
          <button className="btn-primary" onClick={() => setEditing('new')}>
            Thêm xe
          </button>
        </div>
        <Table
          size="small"
          rowKey="id"
          loading={!buses}
          dataSource={buses ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: true }}
          columns={[
            { title: 'Biển số', dataIndex: 'plateNumber', render: (v) => <b>{v}</b> },
            { title: 'Loại xe', dataIndex: 'busType' },
            { title: 'Sơ đồ ghế', render: (_, b) => b.layout.name },
            { title: 'Số ghế', render: (_, b) => seatsOf(b.seatLayoutId), align: 'right' },
            {
              title: '',
              render: (_, b) => (
                <button className="btn-ghost" onClick={() => setEditing(b)} aria-label={`Sửa xe ${b.plateNumber}`}>
                  Sửa
                </button>
              ),
            },
          ]}
        />
      </section>
      <section className="card">
        <div className="page-head">
          <h3>Sơ đồ ghế</h3>
          <span className="row-actions">
            <Select id="layout-pick" value={layoutId ?? undefined} onChange={setLayoutId} options={layoutOptions} style={{ minWidth: 260 }} aria-label="Chọn sơ đồ ghế" />
            <button className="btn-outline" onClick={() => setNewLayout(true)}>
              Tạo sơ đồ mới
            </button>
          </span>
        </div>
        <p className="hint">
          Bấm vào ghế để đánh dấu <WomanOutlined /> chỉ bán cho khách nữ, bấm lại để bỏ. Áp dụng ngay cho mọi xe dùng sơ đồ này; vé đã bán giữ nguyên.
        </p>
        {!layouts && <Skeleton active />}
        {layout && (
          <SeatGrid
            floors={layout.floors}
            cols={layout.cols}
            seats={layout.seats}
            render={(s, place) => (
              <button key={s.id} className={`seat layout-seat ${s.femaleOnly ? 'female' : ''}`} style={place} aria-pressed={s.femaleOnly} title={s.femaleOnly ? `${s.code} · dành cho nữ` : s.code} onClick={() => toggleFemale(s)}>
                {s.code}
                {s.femaleOnly && <WomanOutlined />}
              </button>
            )}
          />
        )}
      </section>
      <Modal open={!!editing} title={editing && editing !== 'new' ? `Sửa xe ${editing.plateNumber}` : 'Thêm xe'} onCancel={() => setEditing(null)} onOk={() => busForm.submit()} confirmLoading={saving} okText={editing === 'new' ? 'Thêm' : 'Lưu'} cancelText="Hủy" forceRender>
        <Form form={busForm} layout="vertical" onFinish={saveBus} requiredMark={false}>
          <Form.Item name="plateNumber" label="Biển số" rules={[{ required: true, min: 4, max: 20, whitespace: true, message: 'Biển số 4–20 ký tự' }]}>
            <Input id="bus-plate" placeholder="51B-123.45" />
          </Form.Item>
          <Form.Item name="busType" label="Loại xe (hiện cho khách)" rules={[{ required: true, min: 2, max: 100, whitespace: true, message: 'Nhập loại xe' }]}>
            <Input id="bus-type" placeholder="Giường nằm 36 chỗ" />
          </Form.Item>
          <Form.Item name="seatLayoutId" label="Sơ đồ ghế" rules={[{ required: true, message: 'Chọn sơ đồ ghế' }]} extra={editing !== 'new' ? 'Xe còn chuyến chưa chạy thì chưa đổi được sơ đồ.' : undefined}>
            <Select id="bus-layout" options={layoutOptions} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal open={newLayout} title="Tạo sơ đồ ghế mới" onCancel={() => setNewLayout(false)} onOk={() => layoutForm.submit()} confirmLoading={saving} okText="Tạo" cancelText="Hủy" forceRender>
        <Form form={layoutForm} layout="vertical" onFinish={saveLayout} requiredMark={false} initialValues={{ floors: 2, rows: 6, cols: 3 }}>
          <Form.Item name="name" label="Tên sơ đồ" rules={[{ required: true, min: 2, max: 100, whitespace: true, message: 'Nhập tên sơ đồ' }]}>
            <Input id="layout-name" placeholder="Giường nằm 2 tầng 36 chỗ" />
          </Form.Item>
          <div className="three-col">
            <Form.Item name="floors" label="Số tầng" rules={[{ required: true, message: 'Nhập số tầng' }]}>
              <InputNumber id="layout-floors" min={1} max={2} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="rows" label="Số hàng mỗi tầng" rules={[{ required: true, message: 'Nhập số hàng' }]}>
              <InputNumber id="layout-rows" min={1} max={20} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="cols" label="Số ghế mỗi hàng" rules={[{ required: true, message: 'Nhập số ghế' }]}>
              <InputNumber id="layout-cols" min={1} max={6} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <p className="hint">Sẽ tạo {(size?.floors ?? 0) * (size?.rows ?? 0) * (size?.cols ?? 0)} ghế.</p>
        </Form>
      </Modal>
    </div>
  );
}

// ======================= F27: chuyến xe và lịch chạy =======================

interface Schedule {
  id: number;
  departTime: string;
  durationMinutes: number;
  basePrice: number;
  isActive: boolean;
  route: { originCity: string; destinationCity: string };
  bus: { busType: string; plateNumber: string };
}
type TripForm = { routeId: number; busId: number; date?: Dayjs; time: Dayjs; durationMinutes: number; basePrice: number };

/** Cột status chỉ ghi còn bán hay đã hủy, nên tình trạng chạy tính theo giờ hiện tại */
function tripState(t: StaffTrip): { label: string; color: string; open?: boolean } {
  const now = Date.now();
  if (t.status === 'CANCELLED') return { label: 'Đã hủy', color: 'default' };
  if (Date.parse(t.arriveAt) <= now) return { label: 'Đã tới', color: 'blue' };
  if (Date.parse(t.departAt) <= now) return { label: 'Đang chạy', color: 'orange' };
  return { label: 'Đang bán', color: 'green', open: true };
}

export function TripsPanel() {
  const { modal } = App.useApp();
  const [date, setDate] = useState(vnToday());
  const [trips, setTrips] = useState<StaffTrip[] | null>(null);
  const [tick, setTick] = useState(0);
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [routes, setRoutes] = useState<RouteInfo[]>([]);
  const [buses, setBuses] = useState<Bus[]>([]);
  const [days, setDays] = useState(7);
  const [adding, setAdding] = useState<'trip' | 'schedule' | null>(null);
  const [seatTrip, setSeatTrip] = useState<StaffTrip | null>(null);
  const [cancelling, setCancelling] = useState<StaffTrip | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<TripForm>();
  const routeId = Form.useWatch('routeId', form);
  const route = routes.find((r) => r.id === routeId);

  useEffect(() => {
    let live = true; // đổi ngày nhanh: chỉ nhận kết quả của ngày đang chọn
    setTrips(null);
    api<StaffTrip[]>(`/staff/trips?date=${date}`)
      .then((r) => live && setTrips(r))
      .catch((e) => {
        if (!live) return;
        setTrips([]);
        loadFail('chuyến xe')(e);
      });
    return () => {
      live = false;
    };
  }, [date, tick]);
  const loadSchedules = () => api<Schedule[]>('/schedules').then(setSchedules).catch((e) => {
    setSchedules((old) => old ?? []);
    loadFail('lịch chạy')(e);
  });
  useEffect(() => {
    loadSchedules();
    api<RouteInfo[]>('/routes').then(setRoutes).catch(loadFail('danh sách tuyến'));
    api<Bus[]>('/buses').then(setBuses).catch(loadFail('danh sách xe'));
  }, []);

  /** Chạy một thao tác, báo lỗi của máy chủ nếu hỏng */
  const run = async (fail: string, fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      message.error(errMsg(e, fail));
    } finally {
      setBusy(false);
    }
  };

  const open = (kind: 'trip' | 'schedule') => {
    form.resetFields();
    form.setFieldsValue({ date: dayjs(date), basePrice: 300000 });
    setAdding(kind);
  };
  const add = (v: TripForm) =>
    run('Không lưu được', async () => {
      const common = { routeId: v.routeId, busId: v.busId, basePrice: v.basePrice };
      const departTime = v.time.format('HH:mm');
      if (adding === 'trip') {
        const ymd = v.date!.format('YYYY-MM-DD');
        const departAt = new Date(`${ymd}T${departTime}:00+07:00`);
        await api('/trips', { method: 'POST', body: { ...common, departAt: departAt.toISOString(), arriveAt: new Date(departAt.getTime() + v.durationMinutes * 60_000).toISOString() } });
        message.success('Đã thêm chuyến');
        setDate(ymd);
        setTick((n) => n + 1);
      } else {
        await api('/schedules', { method: 'POST', body: { ...common, departTime, durationMinutes: v.durationMinutes } });
        message.success('Đã thêm lịch chạy. Bấm "Tạo chuyến" để sinh chuyến.');
        loadSchedules();
      }
      setAdding(null);
    });

  const generate = () =>
    run('Không tạo được chuyến', async () => {
      const r = await api<{ created: number; skipped: number; conflicts: number }>('/schedules/generate', { method: 'POST', body: { days } });
      message.success(`Đã tạo ${r.created} chuyến${r.skipped ? `, bỏ qua ${r.skipped} chuyến đã có` : ''}.`);
      if (r.conflicts) message.warning(`${r.conflicts} chuyến không tạo được vì xe đã có chuyến khác chồng giờ.`);
      setTick((n) => n + 1);
    });
  const toggleSchedule = (s: Schedule, isActive: boolean) =>
    run('Không cập nhật được lịch', async () => {
      await api(`/schedules/${s.id}`, { method: 'PATCH', body: { isActive } });
      loadSchedules();
    });
  const cancelTrip = () =>
    run('Không hủy được chuyến', async () => {
      const r = await api<{ refundedBookings: number; refundAmount: number; unpaidBookings: number; emails: number }>(`/trips/${cancelling!.id}/cancel`, { method: 'PATCH', body: { reason: reason.trim() || undefined } });
      setCancelling(null);
      setTick((n) => n + 1);
      modal.success({
        title: 'Đã hủy chuyến',
        content: (
          <ul className="plain-list">
            <li>{r.refundedBookings ? `${r.refundedBookings} đơn đã trả tiền, cần hoàn ${money(r.refundAmount)}. Hệ thống mới ghi số tiền, nhà xe phải tự chuyển trả khách.` : 'Không có đơn nào phải hoàn tiền.'}</li>
            {r.unpaidBookings > 0 && <li>{r.unpaidBookings} đơn chưa thanh toán đã hủy.</li>}
            {r.emails > 0 && <li>Đang gửi email báo cho {r.emails} khách.</li>}
          </ul>
        ),
      });
    });

  const running = (trips ?? []).filter((t) => t.status !== 'CANCELLED');
  const sold = running.reduce((n, t) => n + t.soldSeats, 0);
  const seats = running.reduce((n, t) => n + t.totalSeats, 0);
  return (
    <div>
      <MiniKpis
        items={[
          ['Chuyến trong ngày', running.length],
          ['Ghế đã bán', `${sold}/${seats}`],
          ['Lấp đầy', seats ? `${((sold / seats) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%` : '–'],
          ['Chuyến đã hủy', (trips?.length ?? 0) - running.length],
        ]}
      />
      <section className="card">
        <div className="page-head">
          <h3>Chuyến trong ngày</h3>
          <span className="row-actions">
            <DatePicker id="trips-date" value={dayjs(date)} allowClear={false} format="DD/MM/YYYY" onChange={(d) => d && setDate(d.format('YYYY-MM-DD'))} />
            <button className="btn-outline" onClick={() => open('trip')}>
              Thêm chuyến
            </button>
          </span>
        </div>
        <Table
          size="small"
          rowKey="id"
          loading={!trips}
          dataSource={trips ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: true }}
          locale={{ emptyText: <Empty description="Ngày này chưa có chuyến" /> }}
          columns={[
            { title: 'Giờ', dataIndex: 'departAt', render: fmtTime },
            { title: 'Tuyến', render: (_, t) => `${t.originCity} → ${t.destinationCity}` },
            { title: 'Xe', render: (_, t) => `${t.busType} · ${t.plateNumber}` },
            { title: 'Giá', dataIndex: 'basePrice', render: money, align: 'right' },
            { title: 'Đã bán', render: (_, t) => `${t.soldSeats}/${t.totalSeats}${t.blockedSeats ? ` (khóa ${t.blockedSeats})` : ''}`, align: 'right' },
            { title: 'Trạng thái', render: (_, t) => <Tag color={tripState(t).color}>{tripState(t).label}</Tag> },
            {
              title: '',
              render: (_, t) =>
                tripState(t).open && (
                  <span className="row-actions">
                    <button className="btn-ghost" onClick={() => setSeatTrip(t)}>
                      Khóa ghế
                    </button>
                    <button
                      className="btn-ghost danger"
                      onClick={() => {
                        setReason('');
                        setCancelling(t);
                      }}
                    >
                      Hủy chuyến
                    </button>
                  </span>
                ),
            },
          ]}
        />
      </section>
      <section className="card">
        <div className="page-head">
          <h3>Lịch chạy hằng ngày</h3>
          <span className="row-actions">
            <label className="switch-label">
              Tạo chuyến cho <InputNumber id="gen-days" min={1} max={60} precision={0} value={days} onChange={(v) => setDays(v ?? 7)} style={{ width: 64 }} /> ngày tới
            </label>
            <button className="btn-primary" onClick={generate} disabled={busy || !schedules?.some((s) => s.isActive)}>
              Tạo chuyến
            </button>
            <button className="btn-outline" onClick={() => open('schedule')}>
              Thêm lịch
            </button>
          </span>
        </div>
        <Table
          size="small"
          rowKey="id"
          loading={!schedules}
          dataSource={schedules ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: true }}
          locale={{ emptyText: <Empty description="Chưa có lịch chạy" /> }}
          columns={[
            { title: 'Giờ chạy', dataIndex: 'departTime', render: (v) => <b>{v}</b> },
            { title: 'Tuyến', render: (_, s) => `${s.route.originCity} → ${s.route.destinationCity}` },
            { title: 'Xe', render: (_, s) => `${s.bus.busType} · ${s.bus.plateNumber}` },
            { title: 'Thời gian đi', dataIndex: 'durationMinutes', render: minutesText },
            { title: 'Giá', dataIndex: 'basePrice', render: money, align: 'right' },
            { title: 'Bật', dataIndex: 'isActive', render: (v, s) => <Switch size="small" checked={v} disabled={busy} onChange={(x) => toggleSchedule(s, x)} aria-label={`Bật tắt lịch ${s.departTime} xe ${s.bus.plateNumber}`} /> },
          ]}
        />
      </section>
      <Modal open={!!adding} title={adding === 'schedule' ? 'Thêm lịch chạy hằng ngày' : 'Thêm một chuyến'} onCancel={() => setAdding(null)} onOk={() => form.submit()} confirmLoading={busy} okText="Thêm" cancelText="Hủy" forceRender>
        <Form
          form={form}
          layout="vertical"
          onFinish={add}
          requiredMark={false}
          onValuesChange={(v: Partial<TripForm>) => {
            // Chọn tuyến: điền sẵn thời gian đi của tuyến, bỏ xe của nhà xe khác
            const r = v.routeId && routes.find((x) => x.id === v.routeId);
            if (r) form.setFieldsValue({ durationMinutes: r.durationMinutes ?? undefined, busId: undefined });
          }}
        >
          <Form.Item name="routeId" label="Tuyến" rules={[{ required: true, message: 'Chọn tuyến' }]}>
            <Select id="tr-route" options={routes.map((r) => ({ value: r.id, label: `${r.originCity} → ${r.destinationCity}` }))} />
          </Form.Item>
          <Form.Item name="busId" label="Xe" rules={[{ required: true, message: 'Chọn xe' }]}>
            <Select id="tr-bus" options={buses.filter((b) => !route || b.operatorId === route.operatorId).map((b) => ({ value: b.id, label: `${b.busType} · ${b.plateNumber}` }))} />
          </Form.Item>
          <div className="two-col">
            {adding === 'trip' && (
              <Form.Item name="date" label="Ngày chạy" rules={[{ required: true, message: 'Chọn ngày' }]}>
                <DatePicker id="tr-date" format="DD/MM/YYYY" style={{ width: '100%' }} />
              </Form.Item>
            )}
            <Form.Item name="time" label="Giờ khởi hành" rules={[{ required: true, message: 'Chọn giờ' }]}>
              <TimePicker id="tr-time" format="HH:mm" minuteStep={5} needConfirm={false} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="durationMinutes" label="Thời gian đi (phút)" rules={[{ required: true, message: 'Nhập số phút' }]}>
              <InputNumber id="tr-dur" min={10} max={2880} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="basePrice" label="Giá vé (đ)" rules={[{ required: true, message: 'Nhập giá vé' }]}>
              <InputNumber id="tr-price" min={1000} step={10000} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </div>
        </Form>
      </Modal>
      <Modal open={!!cancelling} title="Hủy chuyến này?" onCancel={() => setCancelling(null)} onOk={cancelTrip} confirmLoading={busy} okText="Hủy chuyến" okButtonProps={{ danger: true }} cancelText="Không hủy">
        {cancelling && (
          <>
            <p>
              <b>
                {fmtTime(cancelling.departAt)} · {cancelling.originCity} → {cancelling.destinationCity}
              </b>{' '}
              · đã bán {cancelling.soldSeats} ghế
            </p>
            <p>Mọi vé bị hủy, vé đã trả tiền được ghi hoàn 100%, khách nhận email. Không mở lại chuyến được.</p>
            <label htmlFor="tr-reason">Lý do (ghi trong email gửi khách)</label>
            <Input id="tr-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: xe gặp sự cố kỹ thuật" />
          </>
        )}
      </Modal>
      <Modal
        open={!!seatTrip}
        title={seatTrip ? `Khóa ghế · ${fmtTime(seatTrip.departAt)} ${seatTrip.originCity} → ${seatTrip.destinationCity}` : ''}
        footer={null}
        width={560}
        destroyOnHidden
        onCancel={() => {
          setSeatTrip(null);
          setTick((n) => n + 1);
        }}
      >
        {seatTrip && <BlockSeats tripId={seatTrip.id} />}
      </Modal>
    </div>
  );
}

const SEAT_TEXT: Record<string, string> = { AVAILABLE: 'trống', BLOCKED: 'đang khóa', SOLD: 'đã bán', HELD: 'khách đang giữ', HELD_BY_ME: 'bạn đang giữ' };

function BlockSeats({ tripId }: { tripId: number }) {
  const [map, setMap] = useState<SeatMap | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<SeatMap>(`/trips/${tripId}/seats`).then(setMap).catch(loadFail('sơ đồ ghế'));
  useEffect(() => {
    load();
  }, [tripId]);
  if (!map) return <Skeleton active />;
  const toggle = async (seatId: number, blocked: boolean) => {
    setBusy(true);
    try {
      await api(`/trips/${tripId}/seats/${seatId}/block`, { method: 'POST', body: { blocked } });
    } catch (e) {
      message.error(errMsg(e, 'Không đổi được ghế'));
    }
    await load();
    setBusy(false);
  };
  return (
    <div>
      <p className="hint">Bấm ghế trống để khóa (ghế hỏng, để cho phụ xe), bấm lại để mở. Ghế đã bán hoặc khách đang giữ thì không khóa được.</p>
      <SeatGrid
        floors={map.layout.floors}
        cols={map.layout.cols}
        seats={map.seats}
        render={(s, place) => (
          <button key={s.seatId} className={`seat layout-seat ${s.status === 'BLOCKED' ? 'admin-blocked' : s.status === 'AVAILABLE' ? '' : s.status}`} style={place} disabled={busy || !['AVAILABLE', 'BLOCKED'].includes(s.status)} aria-pressed={s.status === 'BLOCKED'} title={`${s.code} · ${SEAT_TEXT[s.status]}`} onClick={() => toggle(s.seatId, s.status !== 'BLOCKED')}>
            {s.code}
            {s.status === 'BLOCKED' && <small>khóa</small>}
          </button>
        )}
      />
    </div>
  );
}
