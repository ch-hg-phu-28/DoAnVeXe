-- F27: lịch chạy hằng ngày, dùng để tạo chuyến hàng loạt
CREATE TABLE "trip_schedules" (
    "id" SERIAL NOT NULL,
    "route_id" INTEGER NOT NULL,
    "bus_id" INTEGER NOT NULL,
    "depart_time" TEXT NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "base_price" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trip_schedules_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "trips" ADD COLUMN "schedule_id" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "trips_schedule_id_depart_at_key" ON "trips"("schedule_id", "depart_at");

-- AddForeignKey
ALTER TABLE "trip_schedules" ADD CONSTRAINT "trip_schedules_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trip_schedules" ADD CONSTRAINT "trip_schedules_bus_id_fkey" FOREIGN KEY ("bus_id") REFERENCES "buses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trips" ADD CONSTRAINT "trips_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "trip_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
