import { z } from 'zod';

const email = z.email().toLowerCase();
const name = z.string().min(1).max(60);

export const RegisterSchema = z.object({
  firstName: name,
  lastName: name,
  email,
  password: z.string().min(8),
  acceptTerms: z.literal(true),
  newsletter: z.boolean().default(false),
});

export const LoginSchema = z.object({ email, password: z.string() });
export const VerifyEmailSchema = z.object({ token: z.string().min(1) });
export const ResendVerificationSchema = z.object({ email });
export const AccountMessageSchema = z.object({ message: z.string() });

export const ProfileSchema = z.object({
  id: z.string(),
  firstName: name,
  lastName: name,
  email,
  isEmailVerified: z.boolean(),
  dni: z.string().max(8).optional(),
  phone: z.string().max(20).optional(),
  birthDate: z.iso.date().optional(),
  createdAt: z.iso.datetime(),
});

export const AddressSchema = z.object({
  id: z.string(),
  label: z.string().max(60).optional(),
  street: z.string().min(1).max(120),
  number: z.string().min(1).max(10),
  floor: z.string().max(10).optional(),
  apartment: z.string().max(10).optional(),
  city: z.string().min(1).max(60),
  province: z.string().min(1).max(60),
  postalCode: z.string().regex(/^\d{4}$/),
  country: z.string().regex(/^[A-Z]{2}$/),
  isDefault: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const PreferencesSchema = z.object({
  newsletter: z.boolean(),
  defaultSize: z.string().max(10).nullable(),
});

export const AccountErrorCodes = {
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  WEAK_PASSWORD: 'WEAK_PASSWORD',
  TERMS_REQUIRED: 'TERMS_REQUIRED',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  EMAIL_ALREADY_VERIFIED: 'EMAIL_ALREADY_VERIFIED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  NOT_FOUND: 'NOT_FOUND',
} as const;

export type RegisterDto = z.infer<typeof RegisterSchema>;
export type LoginDto = z.infer<typeof LoginSchema>;
export type ProfileDto = z.infer<typeof ProfileSchema>;
export type AddressDto = z.infer<typeof AddressSchema>;
export type PreferencesDto = z.infer<typeof PreferencesSchema>;
export type AccountErrorCode = (typeof AccountErrorCodes)[keyof typeof AccountErrorCodes];
