import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Inject } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { AuthService, type LoginResult, type RequestContext } from './auth.service.js';
import { clientIp, CurrentPrincipal, Public, Roles } from './decorators.js';
import {
  AccessTokenDto,
  CreatedServiceTokenDto,
  CreateServiceTokenDto,
  createServiceTokenSchema,
  LoginDto,
  loginSchema,
  MeDto,
  parseBody,
  ServiceTokenDto,
} from './dto.js';
import { LoginThrottlerGuard } from './login-throttler.guard.js';
import type { Principal } from './policy.js';

export const REFRESH_COOKIE = 'apm_refresh';
const COOKIE_PATH = '/auth';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private ctx(req: Request): RequestContext {
    const ua = req.headers['user-agent'];
    return { ip: clientIp(req), userAgent: typeof ua === 'string' ? ua.slice(0, 300) : null };
  }

  private refreshToken(req: Request): string | undefined {
    const cookies: unknown = req.cookies;
    if (typeof cookies !== 'object' || cookies === null) return undefined;
    const v = (cookies as Record<string, unknown>)[REFRESH_COOKIE];
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  }

  private issue(res: Response, r: LoginResult): AccessTokenDto {
    res.cookie(REFRESH_COOKIE, r.refreshToken, {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: 'strict',
      path: COOKIE_PATH,
      expires: r.refreshExpiresAt,
    });
    return { accessToken: r.accessToken, expiresIn: r.expiresIn };
  }

  @Post('login')
  @Public()
  @UseGuards(LoginThrottlerGuard)
  @HttpCode(200)
  @ApiOperation({
    summary: 'PM đăng nhập: email + mật khẩu + TOTP. Refresh token đặt trong cookie',
  })
  @ApiBody({ type: LoginDto })
  @ApiOkResponse({ type: AccessTokenDto })
  @ApiUnauthorizedResponse({ description: 'Sai thông tin hoặc tài khoản đang bị khoá' })
  @ApiTooManyRequestsResponse({ description: 'Quá 5 lần / 15 phút từ một IP' })
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessTokenDto> {
    const input = parseBody(loginSchema, body);
    return this.issue(res, await this.auth.login(input, this.ctx(req)));
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Đổi refresh cookie lấy access token mới (refresh token xoay vòng)' })
  @ApiOkResponse({ type: AccessTokenDto })
  @ApiUnauthorizedResponse({ description: 'Cookie không hợp lệ, hết hạn hoặc đã dùng' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessTokenDto> {
    return this.issue(res, await this.auth.refresh(this.refreshToken(req), this.ctx(req)));
  }

  @Post('logout')
  @Public()
  @HttpCode(204)
  @ApiOperation({ summary: 'Đăng xuất: thu hồi phiên của refresh cookie' })
  @ApiNoContentResponse()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(this.refreshToken(req), this.ctx(req));
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @Get('me')
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thông tin người/dịch vụ đang gọi' })
  @ApiOkResponse({ type: MeDto })
  @ApiUnauthorizedResponse()
  me(@CurrentPrincipal() principal: Principal): MeDto {
    return principal;
  }

  @Post('service-tokens')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'PM tạo service token (scheduler/runner/reporter). Token hiện một lần' })
  @ApiBody({ type: CreateServiceTokenDto })
  @ApiCreatedResponse({ type: CreatedServiceTokenDto })
  @ApiForbiddenResponse({ description: 'Chỉ PM' })
  createToken(
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ): Promise<CreatedServiceTokenDto> {
    return this.auth.createServiceToken(parseBody(createServiceTokenSchema, body), principal);
  }

  @Get('service-tokens')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách service token (không có giá trị token)' })
  @ApiOkResponse({ type: ServiceTokenDto, isArray: true })
  listTokens(): Promise<ServiceTokenDto[]> {
    return this.auth.listServiceTokens();
  }

  @Delete('service-tokens/:id')
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thu hồi service token' })
  @ApiNoContentResponse()
  async revokeToken(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<void> {
    await this.auth.revokeServiceToken(id, principal);
  }
}
