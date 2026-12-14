import { CheckCircleOutlined, ClockCircleOutlined, QrcodeOutlined, SafetyCertificateOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { SearchBar, useRoutes } from '../components/SearchBar';
import { addDays, vnToday } from '../format';

const FEATURES = [
  { icon: <ThunderboltOutlined />, title: 'Chọn ghế trực tiếp', text: 'Sơ đồ ghế từng tầng, đổi màu ngay khi có người chọn.' },
  { icon: <ClockCircleOutlined />, title: 'Giữ ghế 10 phút', text: 'Ghế được giữ riêng trong lúc bạn nhập thông tin.' },
  { icon: <SafetyCertificateOutlined />, title: 'Không bán trùng ghế', text: 'Mỗi ghế chỉ bán cho đúng một người.' },
  { icon: <QrcodeOutlined />, title: 'Vé điện tử QR', text: 'Tra cứu, đổi, hủy vé ngay trên web.' },
];

/** Trang chủ theo giao diện bản mẫu: ô tìm chuyến (F05) và các tuyến đang chạy để đi nhanh */
export function Home() {
  const { user, openLogin } = useAuth();
  const nav = useNavigate();
  const routes = useRoutes();
  // Đi nhanh: tìm chuyến ngày mai của tuyến được bấm
  const go = (from: string, to: string) => nav(`/tim-chuyen?${new URLSearchParams({ from, to, date: addDays(vnToday(), 1) })}`);
  return (
    <>
      <section className="th-hero" style={{ backgroundImage: 'url(/du-lich/da-lat.jpg)' }}>
        <div className="container th-hero-inner">
          <span className="th-pill">
            <CheckCircleOutlined /> Đặt vé xe khách liên tỉnh, chọn đúng ghế bạn muốn
          </span>
          <h1>
            Khám phá Việt Nam
            <span>trên mỗi chuyến xe</span>
          </h1>
          <p>So sánh nhà xe, xem sơ đồ ghế trực tiếp và nhận vé điện tử ngay sau khi thanh toán.</p>
          <div className="th-search">
            <SearchBar />
            {routes.length > 0 && (
              <div className="th-quick">
                <span>Đi nhanh:</span>
                {routes.slice(0, 6).map((r) => (
                  <button key={r.id} type="button" onClick={() => go(r.originCity, r.destinationCity)}>
                    {r.originCity} → {r.destinationCity}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="home-cta">
            {user ? (
              <Link className="btn-outline on-dark" to="/ve-cua-toi">
                Vé của tôi
              </Link>
            ) : (
              <button className="btn-outline on-dark" onClick={openLogin}>
                Đăng nhập / Đăng ký
              </button>
            )}
          </div>
        </div>
      </section>
      <div className="container th-benefits">
        {FEATURES.map((f) => (
          <div key={f.title} className="th-benefit">
            <span className="th-benefit-icon">{f.icon}</span>
            <div>
              <b>{f.title}</b>
              <small>{f.text}</small>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
