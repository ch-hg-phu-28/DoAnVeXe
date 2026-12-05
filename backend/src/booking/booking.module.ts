import { Module } from '@nestjs/common';
import { CouponsModule } from '../coupons/coupons.module';
import { RealtimeModule } from '../realtime/seats.gateway';
import { BookingController, SeatsController } from './booking.controller';
import { BookingService } from './booking.service';
import { HoldService } from './hold.service';
import { ReminderService } from './reminder.service';

@Module({
  imports: [RealtimeModule, CouponsModule],
  controllers: [SeatsController, BookingController],
  providers: [BookingService, HoldService, ReminderService],
  exports: [BookingService],
})
export class BookingModule {}
