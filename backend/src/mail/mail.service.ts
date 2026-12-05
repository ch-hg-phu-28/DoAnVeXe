import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';

export interface MailInput {
  to: string;
  subject: string;
  html: string;
  /** Ảnh nhúng vào nội dung: trong html dùng <img src="cid:<cid>"> */
  images?: { cid: string; filename: string; content: Buffer }[];
}

/**
 * Dịch vụ gửi email dùng chung (quên mật khẩu, vé điện tử, báo hủy chuyến, đổi vé, hoàn tiền, nhắc giờ chạy).
 * Có SMTP_HOST thì gửi thật qua SMTP; để trống thì chỉ lưu lại.
 * F33: mọi email đều được ghi vào bảng mail_logs (via = SMTP | OUTBOX | ERROR) để xem lại khi chưa có SMTP.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: nodemailer.Transporter | null;
  private readonly from: string;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const host = config.get<string>('SMTP_HOST');
    this.from = config.get<string>('MAIL_FROM') || 'Đặt vé xe <no-reply@example.com>';
    this.transport = host
      ? nodemailer.createTransport({
          host,
          port: Number(config.get('SMTP_PORT') ?? 587),
          auth: { user: config.get<string>('SMTP_USER'), pass: config.get<string>('SMTP_PASS') },
        })
      : null;
  }

  /** Trả về true nếu đã gửi qua SMTP. Lỗi gửi mail chỉ ghi log, không làm hỏng thao tác chính. */
  async send(m: MailInput): Promise<boolean> {
    if (!m.to) return false;
    if (!this.transport) {
      this.logger.log(`[chưa cấu hình SMTP] Email tới ${m.to}: ${m.subject}`);
      await this.record(m, 'OUTBOX');
      return false;
    }
    try {
      await this.transport.sendMail({
        from: this.from,
        to: m.to,
        subject: m.subject,
        html: m.html,
        attachments: (m.images ?? []).map((i) => ({ cid: i.cid, filename: i.filename, content: i.content })),
      });
      await this.record(m, 'SMTP');
      return true;
    } catch (e) {
      this.logger.error(`Gửi email tới ${m.to} lỗi: ${e instanceof Error ? e.message : e}`);
      await this.record(m, 'ERROR');
      return false;
    }
  }

  /** Lưu bản sao email. Ảnh nhúng (cid) được đổi thành ảnh base64 để mở xem được trong trình duyệt. */
  private async record(m: MailInput, via: 'SMTP' | 'OUTBOX' | 'ERROR') {
    let html = m.html;
    for (const i of m.images ?? []) html = html.split(`cid:${i.cid}`).join(`data:image/png;base64,${i.content.toString('base64')}`);
    try {
      await this.prisma.mailLog.create({ data: { to: m.to, subject: m.subject, html, via } });
    } catch (e) {
      this.logger.error(`Không lưu được email vào mail_logs: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Quản trị: các email gần nhất (mới nhất trước) */
  recent(take = 100) {
    return this.prisma.mailLog.findMany({ orderBy: { id: 'desc' }, take });
  }
}

/** Chống chèn HTML cho dữ liệu do người dùng hoặc quản trị nhập */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Khung HTML chung cho email gửi khách (tiêu đề + nội dung + chân trang). Tiêu đề được chống chèn HTML. */
export function mailLayout(title: string, body: string): string {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #dfe6e4;border-radius:10px;overflow:hidden">
<div style="background:#0b7a5e;color:#fff;padding:14px 18px;font-size:18px;font-weight:bold">Đặt vé xe · ${esc(title)}</div>
<div style="padding:18px;color:#1c2a28;font-size:14px;line-height:1.6">${body}</div>
<div style="padding:10px 18px;background:#f3f5f4;color:#5f6f6c;font-size:12px">Email tự động từ đồ án Website đặt vé xe khách.</div>
</div>`;
}

@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
