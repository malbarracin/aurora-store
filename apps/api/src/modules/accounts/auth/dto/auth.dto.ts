import { HttpException } from '@nestjs/common';
import {
  ForgotPasswordSchema,
  LoginSchema,
  RegisterSchema,
  ResendVerificationSchema,
  ResetPasswordSchema,
  VerifyEmailSchema,
} from '@aurora/contracts/accounts';
import type { z } from 'zod';

function parse<T>(schema: z.ZodType<T>, input: unknown, registration = false): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => ({ field: issue.path.join('.') || 'body', message: issue.message }));
  const fields = new Set(details.map((detail) => detail.field));
  if (registration && fields.size === 1 && fields.has('acceptTerms')) {
    throw new HttpException({ code: 'TERMS_REQUIRED', message: 'Aceptá los términos para registrarte' }, 422);
  }
  const password = (input as Record<string, unknown> | null)?.password;
  if (registration && fields.size === 1 && fields.has('password') && typeof password === 'string' && password.length < 8) {
    throw new HttpException({ code: 'WEAK_PASSWORD', message: 'La contraseña es demasiado débil' }, 422);
  }
  throw new HttpException({ code: 'VALIDATION_ERROR', message: 'Datos inválidos', details }, 422);
}

export const parseRegister = (input: unknown) => parse(RegisterSchema, input, true);
export const parseLogin = (input: unknown) => parse(LoginSchema, input);
export const parseVerifyEmail = (input: unknown) => parse(VerifyEmailSchema, input);
export const parseResendVerification = (input: unknown) => parse(ResendVerificationSchema, input);
export const parseForgotPassword = (input: unknown) => parse(ForgotPasswordSchema, input);
export const parseResetPassword = (input: unknown) => parse(ResetPasswordSchema, input);
