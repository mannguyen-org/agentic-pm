import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { SERVICE_ROLES, type ServiceRole } from './policy.js';

/** Validate body bằng zod; lỗi → 400 kèm danh sách lỗi theo trường. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) {
    throw new BadRequestException(
      r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
    );
  }
  return r.data;
}

export const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
  totp: z.string().regex(/^\d{6}$/, 'mã 6 số'),
});

export const createServiceTokenSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'chữ thường, số, . _ -, tối đa 64 ký tự'),
  role: z.enum(SERVICE_ROLES),
});

export class LoginDto {
  @ApiProperty({ example: 'pm@example.com' }) email!: string;
  @ApiProperty({ format: 'password' }) password!: string;
  @ApiProperty({ example: '123456', description: 'Mã TOTP 6 số' }) totp!: string;
}

export class AccessTokenDto {
  @ApiProperty() accessToken!: string;
  @ApiProperty({ example: 900, description: 'Giây' }) expiresIn!: number;
}

export class MeDto {
  @ApiProperty({ enum: ['user', 'service'] }) kind!: 'user' | 'service';
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['pm', 'scheduler', 'runner', 'reporter'] }) role!: string;
  @ApiProperty() name!: string;
}

export class CreateServiceTokenDto {
  @ApiProperty({ example: 'hermes' }) name!: string;
  @ApiProperty({ enum: SERVICE_ROLES }) role!: ServiceRole;
}

export class ServiceTokenDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: SERVICE_ROLES }) role!: ServiceRole;
  @ApiProperty() createdAt!: Date;
  @ApiPropertyOptional({ type: Date, nullable: true }) lastUsedAt!: Date | null;
  @ApiPropertyOptional({ type: Date, nullable: true }) revokedAt!: Date | null;
}

export class CreatedServiceTokenDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: SERVICE_ROLES }) role!: ServiceRole;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ description: 'Chỉ hiện một lần, lưu ngay vào nơi an toàn' }) token!: string;
}
