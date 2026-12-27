-- F10: ghế dành cho nữ, giới tính hành khách từng ghế
ALTER TABLE "seats" ADD COLUMN "female_only" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "booking_items" ADD COLUMN "gender" "Gender";

-- F19: chuyến trước khi đổi vé
ALTER TABLE "bookings" ADD COLUMN "changed_from_trip_id" INTEGER;
