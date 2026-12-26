import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public, Roles } from '../common/decorators/auth.decorators';
import { CatalogService } from './catalog.service';
import {
  CreateBusDto,
  CreateRouteDto,
  CreateSeatLayoutDto,
  CreateTripDto,
  SearchTripsDto,
  UpdateRouteDto,
} from './dto/catalog.dto';

@ApiTags('Tuyến đường')
@ApiBearerAuth()
@Controller('routes')
export class RoutesController {
  constructor(private readonly catalog: CatalogService) {}

  @Public()
  @ApiOperation({ summary: 'Danh sách tuyến' })
  @Get()
  list() {
    return this.catalog.listRoutes();
  }

  @Public()
  @ApiOperation({ summary: 'Chi tiết tuyến' })
  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.catalog.getRoute(id);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Thêm tuyến [ADMIN]' })
  @Post()
  create(@Body() dto: CreateRouteDto) {
    return this.catalog.createRoute(dto);
  }

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Sửa tuyến [ADMIN]' })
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

  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Hủy chuyến [ADMIN]' })
  @Patch(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number) {
    return this.catalog.cancelTrip(id);
  }
}
