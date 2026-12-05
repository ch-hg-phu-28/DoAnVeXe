import { CloseOutlined, CustomerServiceOutlined, MessageOutlined, SendOutlined } from '@ant-design/icons';
import { Input } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api } from '../api';
import { useAuth } from '../auth';
import { fmtTime, money } from '../format';
import { message as notify } from '../notify';
import type { ChatTrip } from '../types';

interface Msg {
  role: 'user' | 'bot';
  text: string;
  trips?: ChatTrip[];
  handoff?: boolean;
}

interface ChatReply {
  sessionId: string;
  reply: string;
  trips: ChatTrip[];
  mode: 'ai' | 'rule';
  link: string | null;
  suggestHandoff: boolean;
}

const SID_KEY = 'chat_session_id';
const SUGGESTIONS = ['Tối nay có xe đi Đà Lạt không?', 'Chính sách hủy vé thế nào?', 'Được mang bao nhiêu kg hành lý?'];

/** Ngày "2026-12-10" theo giờ Việt Nam, để mở trang tìm chuyến đúng ngày */
const ymdVN = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(iso));

/**
 * F21, F22: khung chat nổi ở góc phải mọi trang.
 * - Hỏi chatbot (POST /chat): tìm chuyến còn chỗ, tra vé, chính sách. Chuyến tìm được hiện thành thẻ có nút "Chọn ghế".
 * - Chatbot không trả lời được thì hiện nút "Gặp nhân viên": tạo yêu cầu hỗ trợ loại HANDOFF (POST /support) kèm mã cuộc trò chuyện,
 *   nhân viên xem lại toàn bộ đoạn chat ở trang quản trị. Khách chưa đăng nhập phải để lại số điện thoại.
 * - Bấm ra ngoài khung hoặc nhấn Esc thì đóng, để khung chat không che nút trên trang.
 */
export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: 'bot', text: 'Xin chào! Mình là trợ lý đặt vé. Bạn có thể hỏi chuyến xe (ví dụ "mai có xe đi Cần Thơ buổi sáng không"), tra vé, hoặc hỏi chính sách hủy, đổi, hành lý.' },
  ]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState('');
  const [askPhone, setAskPhone] = useState(false);
  const sid = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const nav = useNavigate();
  const { user } = useAuth();

  // Giữ cuộc trò chuyện khi tải lại trang (trong cùng tab)
  useEffect(() => {
    try {
      sid.current = sessionStorage.getItem(SID_KEY);
    } catch {
      /* trình duyệt chặn lưu trữ: bỏ qua */
    }
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [msgs, open, askPhone]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (boxRef.current?.contains(t) || fabRef.current?.contains(t)) return;
      if ((t as Element).closest?.('.ant-select-dropdown, .ant-modal, .ant-message')) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const send = async (q: string) => {
    const m = q.trim();
    if (!m || busy) return;
    setText('');
    setMsgs((x) => [...x, { role: 'user', text: m }]);
    setBusy(true);
    try {
      const r = await api<ChatReply>('/chat', { method: 'POST', body: { sessionId: sid.current ?? undefined, message: m } });
      sid.current = r.sessionId;
      try {
        sessionStorage.setItem(SID_KEY, r.sessionId);
      } catch {
        /* bỏ qua */
      }
      setMsgs((x) => [...x, { role: 'bot', text: r.reply, trips: r.trips, handoff: r.suggestHandoff }]);
    } catch (e) {
      setMsgs((x) => [...x, { role: 'bot', text: e instanceof ApiError ? e.message : 'Xin lỗi, mình đang gặp sự cố. Bạn thử lại sau nhé.', handoff: true }]);
    } finally {
      setBusy(false);
    }
  };

  const handoff = async () => {
    if (!user && !/^0\d{9}$/.test(phone)) {
      setAskPhone(true);
      return;
    }
    try {
      const last = [...msgs].reverse().find((x) => x.role === 'user')?.text ?? 'Khách cần nhân viên hỗ trợ';
      await api('/support', {
        method: 'POST',
        body: {
          type: 'HANDOFF',
          subject: 'Chatbot chuyển nhân viên',
          message: last.length >= 5 ? last : `Khách cần hỗ trợ: ${last}`,
          contactPhone: user ? undefined : phone,
          chatSessionId: sid.current ?? undefined,
        },
      });
      setAskPhone(false);
      setMsgs((x) => [...x, { role: 'bot', text: 'Đã chuyển cho nhân viên. Nhân viên sẽ liên hệ lại với bạn qua email hoặc số điện thoại sớm nhất.' }]);
    } catch (e) {
      notify.error(e instanceof ApiError ? e.message : 'Không gửi được yêu cầu');
    }
  };

  return (
    <>
      {open && (
        <section className="chat-box" aria-label="Trợ lý đặt vé" ref={boxRef}>
          <header>
            <b>Trợ lý đặt vé</b>
            <button aria-label="Đóng" onClick={() => setOpen(false)}>
              <CloseOutlined />
            </button>
          </header>
          <div className="chat-msgs" ref={listRef}>
            {msgs.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                <div className="msg-text">{m.text}</div>
                {m.trips?.map((t) => (
                  <button
                    key={t.id}
                    className="chat-trip"
                    onClick={() => {
                      nav(`/tim-chuyen?${new URLSearchParams({ from: t.originCity, to: t.destinationCity, date: ymdVN(t.departAt), trip: String(t.id) })}`);
                      setOpen(false);
                    }}
                  >
                    <b>{fmtTime(t.departAt)}</b> {t.busType} · {money(t.basePrice)} · còn {t.availableSeats} chỗ <span>Chọn ghế ›</span>
                  </button>
                ))}
                {m.handoff && (
                  <button className="chat-handoff" onClick={handoff}>
                    <CustomerServiceOutlined /> Gặp nhân viên
                  </button>
                )}
              </div>
            ))}
            {askPhone && (
              <div className="msg bot">
                Bạn để lại số điện thoại để nhân viên gọi lại nhé:
                <div className="chat-phone">
                  <Input id="chat-phone" size="small" placeholder="0901234567" value={phone} onChange={(e) => setPhone(e.target.value)} onPressEnter={handoff} />
                  <button className="btn-primary" onClick={handoff}>
                    Gửi
                  </button>
                </div>
              </div>
            )}
            {busy && <div className="msg bot typing">Đang trả lời…</div>}
            {msgs.length === 1 && (
              <div className="chat-suggest">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <footer>
            <input
              id="chat-input"
              value={text}
              placeholder="Nhập câu hỏi…"
              maxLength={500}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && send(text)}
            />
            <button aria-label="Gửi" onClick={() => send(text)} disabled={busy || !text.trim()}>
              <SendOutlined />
            </button>
          </footer>
        </section>
      )}
      <button ref={fabRef} className="chat-fab" aria-label="Mở trợ lý đặt vé" onClick={() => setOpen((o) => !o)}>
        <MessageOutlined />
      </button>
    </>
  );
}
