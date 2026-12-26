import { Body, Controller, Delete, Get, HttpStatus, Injectable, Module, Param, ParseIntPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/decorators/auth.decorators';
import { AppException, ErrorCode, notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { StatsQuery, StatsService } from './stats.service';

export class UpdateUserDto {
  /** Đổi vai trò: CUSTOMER, STAFF, ADMIN */
  @IsOptional() @IsEnum(Role) role?: Role;
  /** Khóa / mở khóa tài khoản */
  @IsOptional() @IsBoolean() isLocked?: boolean;
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** F32: tài liệu tri thức của chatbot */
export class KbDto {
  @Transform(trim) @IsString() @Length(2, 200) title: string;
  @Transform(trim) @IsString() @Length(2, 10_000) content: string;
}

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------- F29 quản lý người dùng, phân quyền ----------

  /** Tìm theo email, họ tên hoặc số điện thoại */
  users(q?: string) {
    const s = q?.trim();
    return this.prisma.user.findMany({
      where: s ? { OR: [{ email: { contains: s, mode: 'insensitive' } }, { fullName: { contains: s, mode: 'insensitive' } }, { phone: { contains: s } }] } : {},
      select: { id: true, fullName: true, email: true, phone: true, role: true, isLocked: true, createdAt: true, _count: { select: { bookings: true } } },
      orderBy: { id: 'asc' },
      take: 300,
    });
  }

  async updateUser(id: number, me: AuthUser, dto: UpdateUserDto) {
    if (id === me.id) throw new AppException(ErrorCode.FORBIDDEN, 'Không tự đổi quyền hoặc tự khóa chính mình', HttpStatus.FORBIDDEN);
    if (!(await this.prisma.user.findUnique({ where: { id } }))) throw notFound('người dùng');
    return this.prisma.user.update({ where: { id }, data: dto, select: { id: true, role: true, isLocked: true } });
  }

  // ---------- F32 tri thức chatbot, lịch sử chat ----------

  kbList() {
    return this.prisma.kbDocument.findMany({ orderBy: { id: 'asc' } });
  }

  kbCreate(dto: KbDto) {
    return this.prisma.kbDocument.create({ data: dto });
  }

  async kbUpdate(id: number, dto: KbDto) {
    if (!(await this.prisma.kbDocument.findUnique({ where: { id } }))) throw notFound('tài liệu');
    return this.prisma.kbDocument.update({ where: { id }, data: dto });
  }

  async kbDelete(id: number) {
    if (!(await this.prisma.kbDocument.findUnique({ where: { id } }))) throw notFound('tài liệu');
    await this.prisma.kbDocument.delete({ where: { id } });
    return { id };
  }

  /** 100 cuộc trò chuyện gần nhất kèm nội dung (mỗi cuộc tối đa 60 tin, xem ChatService) */
  async chats() {
    const sessions = await this.prisma.chatSession.findMany({
      include: { user: { select: { fullName: true } }, messages: { orderBy: { id: 'asc' }, select: { id: true, role: true, content: true, createdAt: true } } },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });
    return sessions.map((s) => ({ id: s.id, startedAt: s.startedAt, user: s.user?.fullName ?? 'Khách', count: s.messages.length, messages: s.messages }));
  }
}

@ApiTags('Quản trị')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly mail: MailService,
    private readonly statsService: StatsService,
  ) {}

  /** F30: thống kê theo ngày khởi hành trong khoảng ?from=&to= (YYYY-MM-DD, giờ Việt Nam, tối đa 366 ngày) */
  @ApiOperation({ summary: 'F30: thống kê doanh thu, tỉ lệ lấp đầy theo khoảng ngày [ADMIN]' })
  @Get('stats')
  stats(@Query() q: StatsQuery) {
    return this.statsService.stats(q);
  }

  /** F30: tải thống kê dạng Excel (.xlsx), cùng khoảng ngày và cách tính với /admin/stats */
  @ApiOperation({ summary: 'F30: tải thống kê dạng Excel [ADMIN]' })
  @Get('stats/export')
  async statsExcel(@Query() q: StatsQuery, @Res() res: Response) {
    const buf = await this.statsService.excel(q);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="thong-ke-${q.from}_${q.to}.xlsx"`);
    res.end(buf);
  }

  /** F33: hộp thư thử nghiệm – 100 email server gửi gần nhất (mới nhất trước) */
  @ApiOperation({ summary: 'F33: 100 email server gửi gần nhất [ADMIN]' })
  @Get('mails')
  mails() {
    return this.mail.recent();
  }

  @ApiOperation({ summary: 'F29: danh sách người dùng, tìm theo email, họ tên, số điện thoại [ADMIN]' })
  @Get('users')
  users(@Query('q') q?: string) {
    return this.admin.users(q);
  }

  @ApiOperation({ summary: 'F29: đổi vai trò, khóa hoặc mở khóa tài khoản [ADMIN]' })
  @Patch('users/:id')
  updateUser(@Param('id', ParseIntPipe) id: number, @CurrentUser() me: AuthUser, @Body() dto: UpdateUserDto) {
    return this.admin.updateUser(id, me, dto);
  }

  /** F32: tài liệu chatbot dùng để trả lời câu hỏi chính sách */
  @ApiOperation({ summary: 'F32: danh sách tài liệu tri thức của chatbot [ADMIN]' })
  @Get('kb')
  kb() {
    return this.admin.kbList();
  }

  @ApiOperation({ summary: 'F32: thêm tài liệu tri thức [ADMIN]' })
  @Post('kb')
  kbCreate(@Body() dto: KbDto) {
    return this.admin.kbCreate(dto);
  }

  @ApiOperation({ summary: 'F32: sửa tài liệu tri thức [ADMIN]' })
  @Patch('kb/:id')
  kbUpdate(@Param('id', ParseIntPipe) id: number, @Body() dto: KbDto) {
    return this.admin.kbUpdate(id, dto);
  }

  @ApiOperation({ summary: 'F32: xóa tài liệu tri thức [ADMIN]' })
  @Delete('kb/:id')
  kbDelete(@Param('id', ParseIntPipe) id: number) {
    return this.admin.kbDelete(id);
  }

  /** F32: lịch sử trò chuyện với chatbot (100 cuộc gần nhất) */
  @ApiOperation({ summary: 'F32: 100 cuộc trò chuyện với chatbot gần nhất [ADMIN]' })
  @Get('chats')
  chats() {
    return this.admin.chats();
  }
}

@Module({ controllers: [AdminController], providers: [AdminService, StatsService] })
export class AdminModule {}
