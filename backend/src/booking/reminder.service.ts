import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BookingStatus, TripStatus } from '@prisma/client';
import { reminderEmail } from '../mail/mail-templates';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';

/** Gửi nhắc lịch cho chuyến khởi hành trong khoảng này */
export const REMINDER_BEFORE_MS = 3 * 3_600_000;

/** F33: tác vụ tự động gửi email nhắc lịch trước giờ chạy 3 tiếng */
@Injectable()
export class ReminderService {
  private readonly logger = new Logger(ReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** Chạy mỗi phút. Mỗi vé chỉ được nhắc 1 lần (đánh dấu reminder_sent_at trước khi gửi). */
  @Cron(CronExpression.EVERY_MINUTE)
  async sendDue(now = new Date()) {
    const due = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.PAID,
        reminderSentAt: null,
        contactEmail: { not: '' },
        trip: { status: TripStatus.SCHEDULED, departAt: { gt: now, lte: new Date(now.getTime() + REMINDER_BEFORE_MS) } },
      },
      include: { trip: { include: { route: true } }, pickupStop: true },
      take: 100,
    });
    let sent = 0;
    for (const b of due) {
      // Đánh dấu có điều kiện: nếu 2 tiến trình server cùng chạy thì chỉ 1 bên gửi
      const claimed = await this.prisma.booking.updateMany({ where: { id: b.id, reminderSentAt: null }, data: { reminderSentAt: new Date() } });
      if (!claimed.count) continue;
      const m = reminderEmail(
        { code: b.code, contactName: b.contactName, originCity: b.trip.route.originCity, destinationCity: b.trip.route.destinationCity, departAt: b.trip.departAt },
        b.pickupStop,
      );
      await this.mail.send({ to: b.contactEmail, ...m });
      sent++;
    }
    if (sent) this.logger.log(`Đã gửi ${sent} email nhắc lịch`);
    return sent;
  }
}
