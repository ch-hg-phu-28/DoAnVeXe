import { Alert, Checkbox, DatePicker, Form, Input, InputNumber, Modal, Segmented, Switch, Table, Tag } from 'antd';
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
