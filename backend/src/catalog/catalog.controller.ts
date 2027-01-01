import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Public, Roles } from '../common/decorators/auth.decorators';
import { CatalogService } from './catalog.service';
import {
  CreateBusDto,
  CreateRouteDto,
  CreateSeatLayoutDto,
  CreateTripDto,
  GenerateTripsDto,
  ListRoutesQuery,
  ScheduleDto,
  SearchTripsDto,
  UpdateBusDto,
  UpdateRouteDto,
  UpdateScheduleDto,
  UpdateSeatDto,
} from './dto/catalog.dto';

@ApiTags('Tuyến đường')
@ApiBearerAuth()
@Controller('routes')
export class RoutesController {
  constructor(private readonly catalog: CatalogService) {}

  @Public()
  @ApiOperation({ summary: 'Danh sách tuyến; quản trị gửi ?all=1 để xem cả tuyến ngừng bán' })
  @Get()
  list(@Query() q: ListRoutesQuery, @CurrentUser() user?: AuthUser) {
    return this.catalog.listRoutes(q.all === '1' && user?.role === Role.ADMIN);
  }

  @Public()
  @ApiOperation({ summary: 'Chi tiết tuyến' })
  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.catalog.getRoute(id);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F25: thêm tuyến [ADMIN]' })
  @Post()
  create(@Body() dto: CreateRouteDto) {
    return this.catalog.createRoute(dto);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F25: sửa tuyến, điểm đón/trả, ngừng bán [ADMIN]' })
  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateRouteDto) {
    return this.catalog.updateRoute(id, dto);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Xóa tuyến [ADMIN]' })
  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.catalog.deleteRoute(id);
  }
}

@ApiTags('Xe và sơ đồ ghế')
@ApiBearerAuth()
@Controller()
export class FleetController {
  constructor(private readonly catalog: CatalogService) {}

  @Roles(Role.ADMIN, Role.STAFF)
  @ApiOperation({ summary: 'Danh sách sơ đồ ghế [ADMIN, STAFF]' })
  @Get('seat-layouts')
  listLayouts() {
    return this.catalog.listSeatLayouts();
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Tạo sơ đồ ghế [ADMIN]' })
  @Post('seat-layouts')
  createLayout(@Body() dto: CreateSeatLayoutDto) {
    return this.catalog.createSeatLayout(dto);
  }

  @Roles(Role.ADMIN, Role.STAFF)
  @ApiOperation({ summary: 'Danh sách xe [ADMIN, STAFF]' })
  @Get('buses')
  listBuses() {
    return this.catalog.listBuses();
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Thêm xe [ADMIN]' })
  @Post('buses')
  createBus(@Body() dto: CreateBusDto) {
    return this.catalog.createBus(dto);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F26: sửa xe [ADMIN]' })
  @Patch('buses/:id')
  updateBus(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateBusDto) {
    return this.catalog.updateBus(id, dto);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F10, F26: đánh dấu ghế dành cho nữ trên sơ đồ [ADMIN]' })
  @Patch('seats/:id')
  updateSeat(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSeatDto) {
    return this.catalog.updateSeat(id, dto);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F27: danh sách lịch chạy [ADMIN]' })
  @Get('schedules')
  listSchedules() {
    return this.catalog.listSchedules();
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F27: thêm lịch chạy hằng ngày [ADMIN]' })
  @Post('schedules')
  createSchedule(@Body() dto: ScheduleDto) {
    return this.catalog.createSchedule(dto);
  }

  @Roles(Role.ADMIN)
  @HttpCode(200)
  @ApiOperation({ summary: 'F27: tạo chuyến hàng loạt từ lịch chạy [ADMIN]' })
  @Post('schedules/generate')
  generate(@Body() dto: GenerateTripsDto) {
    return this.catalog.generateTrips(dto.days);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'F27: bật/tắt lịch chạy, đổi giá [ADMIN]' })
  @Patch('schedules/:id')
  updateSchedule(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateScheduleDto) {
    return this.catalog.updateSchedule(id, dto);
  }
}

@ApiTags('Chuyến xe')
@ApiBearerAuth()
@Controller('trips')
export class TripsController {
  constructor(private readonly catalog: CatalogService) {}

  @Public()
  @ApiOperation({ summary: 'F05, F06: tìm chuyến theo điểm đi, điểm đến, ngày' })
  @Get()
  search(@Query() q: SearchTripsDto) {
    return this.catalog.searchTrips(q);
  }

  @Public()
  @ApiOperation({ summary: 'Chi tiết chuyến' })
  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.catalog.getTrip(id);
  }

  /** F20: đánh giá gần đây của tuyến (không cần đăng nhập) */
  @Public()
  @ApiOperation({ summary: 'F20: đánh giá gần đây của tuyến' })
  @Get(':id/reviews')
  reviews(@Param('id', ParseIntPipe) id: number) {
    return this.catalog.tripReviews(id);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Tạo chuyến [ADMIN]' })
  @Post()
  create(@Body() dto: CreateTripDto) {
    return this.catalog.createTrip(dto);
  }
}
