import { Alert, Checkbox, DatePicker, Empty, Form, Input, InputNumber, Modal, Popconfirm, Segmented, Skeleton, Switch, Table, Tag } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../api';
import { fmtDateTime, fmtDay } from '../format';
import { message } from '../notify';
import { SUPPORT_STATUS, SUPPORT_TYPE, type SupportItem } from './Support';

const errMsg = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);

/** F31: dòng trong danh sách mã giảm giá */
interface Coupon {
  id: number;
  code: string;
  description: string | null;
  /** Điều kiện do backend ghi, ví dụ "Giảm 10%, tối đa 50.000đ" */
  rule: string;
  usageLimit: number | null;
  usedCount: number;
  validFrom: string;
  validTo: string;
  isActive: boolean;
}

/** F31: danh sách mã giảm giá, tạo mã, bật/tạm ngừng */
export function CouponsPanel() {
  const [rows, setRows] = useState<Coupon[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<'percent' | 'amount'>('percent');
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const load = () => api<Coupon[]>('/admin/coupons').then(setRows).catch((e) => {
    setRows([]);
    message.error(errMsg(e, 'Không tải được danh sách mã'));
  });
  useEffect(() => {
    load();
  }, []);

  const toggle = async (c: Coupon, isActive: boolean) => {
    try {
      await api(`/admin/coupons/${c.id}`, { method: 'PATCH', body: { isActive } });
      load();
    } catch (e) {
      message.error(errMsg(e, 'Không cập nhật được'));
    }
  };

  const add = async (v: { code: string; description?: string; value: number; maxDiscount?: number; minOrder?: number; usageLimit?: number; range: [Dayjs, Dayjs] }) => {
    setSaving(true);
    try {
      await api('/admin/coupons', {
        method: 'POST',
        body: {
          code: v.code.trim().toUpperCase(),
          description: v.description || undefined,
          percent: kind === 'percent' ? v.value : undefined,
          amount: kind === 'amount' ? v.value : undefined,
          maxDiscount: kind === 'percent' ? v.maxDiscount ?? undefined : undefined,
          minOrder: v.minOrder ?? 0,
          usageLimit: v.usageLimit ?? undefined,
          validFrom: v.range[0].startOf('day').toISOString(),
          validTo: v.range[1].endOf('day').toISOString(),
        },
      });
      setAdding(false);
      form.resetFields();
      setKind('percent');
      load();
      message.success('Đã tạo mã giảm giá');
    } catch (e) {
      message.error(errMsg(e, 'Không tạo được mã'));
    } finally {
      setSaving(false);
    }
  };

  const now = new Date().toISOString();
  return (
    <div>
      <div className="toolbar">
        <button className="btn-primary" onClick={() => setAdding(true)}>
          Tạo mã giảm giá
        </button>
      </div>
      <Table
        size="small"
        rowKey="id"
        loading={!rows}
        dataSource={rows ?? []}
        pagination={false}
        scroll={{ x: true }}
        columns={[
          { title: 'Mã', dataIndex: 'code', render: (v) => <b>{v}</b> },
          { title: 'Điều kiện', dataIndex: 'rule' },
          { title: 'Mô tả', dataIndex: 'description', render: (v: string | null) => v ?? '' },
          { title: 'Đã dùng', render: (_, c) => `${c.usedCount}${c.usageLimit ? `/${c.usageLimit}` : ''}`, align: 'right' },
          { title: 'Hiệu lực', render: (_, c) => `${fmtDay(c.validFrom)} – ${fmtDay(c.validTo)}` },
          { title: 'Tình trạng', render: (_, c) => (c.validTo < now ? <Tag>Hết hạn</Tag> : c.validFrom > now ? <Tag color="blue">Chưa tới ngày</Tag> : <Tag color="green">Trong hạn</Tag>) },
          { title: 'Bật', dataIndex: 'isActive', render: (v, c) => <Switch size="small" checked={v} onChange={(x) => toggle(c, x)} aria-label={`Bật tắt mã ${c.code}`} /> },
        ]}
      />
      <Modal open={adding} title="Tạo mã giảm giá" onCancel={() => setAdding(false)} onOk={() => form.submit()} confirmLoading={saving} okText="Tạo" cancelText="Hủy" forceRender>
        <Form form={form} layout="vertical" onFinish={add} requiredMark={false} initialValues={{ range: [dayjs(), dayjs().add(30, 'day')], minOrder: 0 }}>
          <Form.Item name="code" label="Mã (chữ in hoa, số)" rules={[{ required: true, pattern: /^[A-Za-z0-9]{3,20}$/, message: '3–20 ký tự chữ hoặc số' }]}>
            <Input id="cp-code" />
          </Form.Item>
          <Form.Item name="description" label="Mô tả">
            <Input id="cp-desc" maxLength={200} />
          </Form.Item>
          <Segmented value={kind} onChange={(v) => {
            setKind(v as typeof kind);
            form.setFieldValue('value', undefined); // 10% khác 10đ: đổi kiểu giảm thì nhập lại
          }} options={[{ value: 'percent', label: 'Giảm theo %' }, { value: 'amount', label: 'Giảm số tiền' }]} style={{ marginBottom: 12 }} />
          <div className="two-col">
            <Form.Item name="value" label={kind === 'percent' ? 'Phần trăm giảm' : 'Số tiền giảm (đ)'} rules={[{ required: true, message: 'Nhập mức giảm' }]}>
              <InputNumber id="cp-value" precision={0} min={kind === 'percent' ? 1 : 1000} max={kind === 'percent' ? 100 : undefined} style={{ width: '100%' }} />
            </Form.Item>
            {kind === 'percent' && (
              <Form.Item name="maxDiscount" label="Giảm tối đa (đ)">
                <InputNumber id="cp-max" min={1000} step={10000} style={{ width: '100%' }} />
              </Form.Item>
            )}
            <Form.Item name="minOrder" label="Đơn tối thiểu (đ)">
              <InputNumber id="cp-min" min={0} step={10000} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="usageLimit" label="Số lượt dùng tối đa">
              <InputNumber id="cp-limit" min={1} style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <Form.Item name="range" label="Thời gian hiệu lực" rules={[{ required: true }]}>
            <DatePicker.RangePicker id="cp-range" format="DD/MM/YYYY" style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

/** F34: danh sách yêu cầu hỗ trợ / khiếu nại, trả lời khách */
export function SupportPanel() {
  const [status, setStatus] = useState<'' | SupportItem['status']>('OPEN');
  const [rows, setRows] = useState<SupportItem[] | null>(null);
  const [replying, setReplying] = useState<SupportItem | null>(null);
  const [text, setText] = useState('');
  const [close, setClose] = useState(false);
  const [sending, setSending] = useState(false);
  const load = () => {
    setRows(null);
    api<SupportItem[]>(`/admin/support${status ? `?status=${status}` : ''}`).then(setRows).catch((e) => {
      setRows([]);
      message.error(errMsg(e, 'Không tải được yêu cầu hỗ trợ'));
    });
  };
  useEffect(load, [status]);

  const send = async () => {
    if (!replying) return;
    setSending(true);
    try {
      await api(`/admin/support/${replying.id}/reply`, { method: 'POST', body: { reply: text, close } });
      setReplying(null);
      setText('');
      load();
      message.success(replying.user ? 'Đã lưu câu trả lời, hệ thống sẽ gửi email cho khách.' : `Đã lưu câu trả lời. Hãy gọi khách theo số ${replying.contactPhone ?? ''}.`);
    } catch (e) {
      message.error(errMsg(e, 'Không gửi được'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <div className="toolbar">
        <Segmented
          value={status}
          onChange={(v) => setStatus(v as typeof status)}
          options={[
            { value: 'OPEN', label: 'Chờ xử lý' },
            { value: 'ANSWERED', label: 'Đã trả lời' },
            { value: 'CLOSED', label: 'Đã đóng' },
            { value: '', label: 'Tất cả' },
          ]}
        />
      </div>
      <Table
        size="small"
        rowKey="id"
        loading={!rows}
        dataSource={rows ?? []}
        scroll={{ x: true }}
        columns={[
          { title: 'Thời gian', dataIndex: 'createdAt', render: fmtDateTime },
          { title: 'Loại', dataIndex: 'type', render: (v: SupportItem['type']) => <Tag color={v === 'COMPLAINT' ? 'volcano' : v === 'HANDOFF' ? 'purple' : undefined}>{SUPPORT_TYPE[v]}</Tag> },
          { title: 'Khách', render: (_, s) => s.user?.fullName ?? s.contactPhone ?? 'Khách' },
          { title: 'Tiêu đề', dataIndex: 'subject' },
          { title: 'Nội dung', dataIndex: 'message', ellipsis: true },
          { title: 'Vé', dataIndex: 'bookingCode' },
          { title: 'Trạng thái', dataIndex: 'status', render: (v: SupportItem['status']) => <Tag color={SUPPORT_STATUS[v].color}>{SUPPORT_STATUS[v].label}</Tag> },
          {
            title: '',
            render: (_, s) => (
              <button className="btn-ghost" onClick={() => { setReplying(s); setText(s.reply ?? ''); setClose(s.status === 'CLOSED'); }}>
                {s.reply ? 'Xem / sửa' : 'Trả lời'}
              </button>
            ),
          },
        ]}
      />
      <Modal open={!!replying} title={`Trả lời: ${replying?.subject ?? ''}`} onCancel={() => setReplying(null)} onOk={send} okText="Gửi trả lời" cancelText="Hủy" okButtonProps={{ disabled: text.trim().length < 2 }} confirmLoading={sending}>
        {replying && (
          <>
            <Alert type="info" message={replying.message} description={replying.user ? `Câu trả lời sẽ được gửi tới ${replying.user.email}` : `Khách không có tài khoản, hãy gọi số ${replying.contactPhone ?? ''}`} style={{ marginBottom: 12 }} />
            <Input.TextArea id="sup-reply" rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={3000} placeholder={replying.user ? 'Nội dung trả lời gửi cho khách' : 'Ghi lại nội dung đã trả lời khách'} />
            <Checkbox checked={close} onChange={(e) => setClose(e.target.checked)} style={{ marginTop: 8 }}>
              Đóng yêu cầu sau khi trả lời
            </Checkbox>
          </>
        )}
      </Modal>
    </div>
  );
}

/** F32: tài liệu chatbot dùng để trả lời chính sách */
interface KbDoc {
  id: number;
  title: string;
  content: string;
  updatedAt: string;
}

/** F32: thêm, sửa, xóa tri thức chatbot */
export function KbPanel() {
  const [rows, setRows] = useState<KbDoc[] | null>(null);
  const [editing, setEditing] = useState<Partial<KbDoc> | null>(null);
  const [form] = Form.useForm();
  const load = () => api<KbDoc[]>('/admin/kb').then(setRows).catch((e) => {
    setRows([]);
    message.error(errMsg(e, 'Không tải được tài liệu'));
  });
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if (editing) form.setFieldsValue({ title: editing.title, content: editing.content });
    else form.resetFields();
  }, [editing]);

  const save = async (v: { title: string; content: string }) => {
    try {
      if (editing?.id) await api(`/admin/kb/${editing.id}`, { method: 'PATCH', body: v });
      else await api('/admin/kb', { method: 'POST', body: v });
      setEditing(null);
      load();
      message.success('Đã lưu. Chatbot dùng nội dung mới ngay ở câu hỏi tiếp theo.');
    } catch (e) {
      message.error(errMsg(e, 'Không lưu được'));
    }
  };
  const del = async (id: number) => {
    try {
      await api(`/admin/kb/${id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      message.error(errMsg(e, 'Không xóa được'));
    }
  };

  return (
    <div>
      <p className="hint">Chatbot tra cứu các tài liệu này khi khách hỏi về chính sách, hành lý, đổi trả… Sửa ở đây thì câu trả lời đổi theo, không cần sửa code.</p>
      <div className="toolbar">
        <button className="btn-primary" onClick={() => setEditing({})}>
          Thêm tài liệu
        </button>
      </div>
      {!rows && <Skeleton active />}
      {rows?.length === 0 && <Empty description="Chưa có tài liệu nào" />}
      {rows?.map((d) => (
        <section key={d.id} className="card kb-item">
          <div className="page-head">
            <h3>{d.title}</h3>
            <span className="row-actions">
              <button className="btn-ghost" onClick={() => setEditing(d)}>
                Sửa
              </button>
              <Popconfirm title="Xóa tài liệu này?" okText="Xóa" cancelText="Không" onConfirm={() => del(d.id)}>
                <button className="btn-ghost danger">Xóa</button>
              </Popconfirm>
            </span>
          </div>
          <p>{d.content}</p>
          <small className="muted">Cập nhật {fmtDateTime(d.updatedAt)}</small>
        </section>
      ))}
      <Modal open={!!editing} title={editing?.id ? 'Sửa tài liệu' : 'Thêm tài liệu'} onCancel={() => setEditing(null)} onOk={() => form.submit()} okText="Lưu" cancelText="Hủy" width={640} forceRender>
        <Form form={form} layout="vertical" onFinish={save} requiredMark={false}>
          <Form.Item name="title" label="Tiêu đề" rules={[{ required: true, whitespace: true, min: 2, max: 200, message: 'Tiêu đề từ 2 đến 200 ký tự' }]}>
            <Input id="kb-title" />
          </Form.Item>
          <Form.Item name="content" label="Nội dung" rules={[{ required: true, whitespace: true, min: 2, max: 10000, message: 'Nội dung từ 2 đến 10.000 ký tự' }]}>
            <Input.TextArea id="kb-content" rows={6} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

interface ChatSession {
  id: string;
  startedAt: string;
  user: string;
  count: number;
  messages: { id: number; role: string; content: string; createdAt: string }[];
}

/** F32: 100 cuộc trò chuyện với chatbot gần nhất, bấm dấu + để xem nội dung */
export function ChatsPanel() {
  const [rows, setRows] = useState<ChatSession[] | null>(null);
  useEffect(() => {
    api<ChatSession[]>('/admin/chats').then(setRows).catch((e) => {
      setRows([]);
      message.error(errMsg(e, 'Không tải được lịch sử chat'));
    });
  }, []);
  return (
    <Table
      size="small"
      rowKey="id"
      loading={!rows}
      dataSource={rows ?? []}
      scroll={{ x: true }}
      expandable={{
        expandedRowRender: (s) => (
          <div className="chat-log">
            {s.messages.map((m) => (
              <div key={m.id} className={`msg ${m.role === 'user' ? 'user' : 'bot'}`}>
                <div className="msg-text">{m.content}</div>
              </div>
            ))}
          </div>
        ),
      }}
      columns={[
        { title: 'Bắt đầu', dataIndex: 'startedAt', render: fmtDateTime },
        { title: 'Người dùng', dataIndex: 'user' },
        { title: 'Số tin', dataIndex: 'count', align: 'right' },
        { title: 'Câu hỏi đầu', render: (_, s) => s.messages.find((m) => m.role === 'user')?.content ?? '' },
      ]}
    />
  );
}
