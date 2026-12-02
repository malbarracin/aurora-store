import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email());
const name = z.string().trim().min(1).max(60);
const password = z.string().min(8);
const birthDate = z.iso.date().refine((value) => {
  const today = new Date();
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const age = today.getUTCFullYear() - year -
    (today.getUTCMonth() + 1 < month || (today.getUTCMonth() + 1 === month && today.getUTCDate() < day) ? 1 : 0);
  return age >= 13 && age < 100;
}, 'La edad debe ser de al menos 13 y menos de 100 años');
const size = z.enum(['XS', 'S', 'M', 'L', 'XL', 'XXL', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46']);

export const RegisterSchema = z.object({
  firstName: name, lastName: name, email, password,
  acceptTerms: z.literal(true), newsletter: z.boolean().default(false),
});
export const VerifyEmailSchema = z.object({ token: z.string().min(1) });
export const ResendVerificationSchema = z.object({ email });
export const AccountMessageSchema = z.object({ message: z.string() });
export const LoginSchema = z.object({ email, password: z.string() });
export const ForgotPasswordSchema = z.object({ email });
export const ResetPasswordSchema = z.object({ token: z.string().min(1), newPassword: password });
export const UpdateProfileSchema = z.object({
  firstName: name.optional(), lastName: name.optional(),
  dni: z.string().regex(/^\d{7,8}$/).optional(),
  phone: z.string().regex(/^\+[1-9]\d{1,14}$/).optional(),
  birthDate: birthDate.optional(),
});
export const ChangePasswordSchema = z.object({ currentPassword: z.string(), newPassword: password });
export const ChangeEmailSchema = z.object({ newEmail: email });

const addressFields = {
  label: z.string().trim().min(1).max(60).optional(),
  street: z.string().trim().min(1).max(120), number: z.string().trim().min(1).max(10),
  floor: z.string().trim().min(1).max(10).optional(), apartment: z.string().trim().min(1).max(10).optional(),
  city: name, province: name, postalCode: z.string().regex(/^\d{4}$/),
  country: z.string().regex(/^[A-Z]{2}$/), isDefault: z.boolean(),
};
const addressSchema = z.object(addressFields);
export const CreateAddressSchema = addressSchema.extend({
  country: addressFields.country.default('AR'), isDefault: z.boolean().default(false),
});
export const UpdateAddressSchema = addressSchema.partial();
export const AddressSchema = addressSchema.extend({
  id: z.string(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
export const PreferencesSchema = z.object({ newsletter: z.boolean(), defaultSize: z.string().max(10).nullable() });
export const UpdatePreferencesSchema = z.object({ newsletter: z.boolean().optional(), defaultSize: size.nullable().optional() });
export const ProfileSchema = z.object({
  id: z.string(), firstName: name, lastName: name, email, isEmailVerified: z.boolean(),
  dni: z.string().max(8).optional(), phone: z.string().max(20).optional(), birthDate: z.iso.date().optional(),
  createdAt: z.iso.datetime(),
});
export const SessionClientSchema = z.object({ id: z.string(), email, isEmailVerified: z.boolean() });
export const GuestIdSchema = z.uuidv4();

export const AccountErrorCodes = {
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  EMAIL_ALREADY_VERIFIED: 'EMAIL_ALREADY_VERIFIED',
  WEAK_PASSWORD: 'WEAK_PASSWORD',
  TERMS_REQUIRED: 'TERMS_REQUIRED',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  NOT_FOUND: 'NOT_FOUND',
} as const;
export type AccountErrorCode = typeof AccountErrorCodes[keyof typeof AccountErrorCodes];

export type RegisterDto = z.infer<typeof RegisterSchema>;
export type LoginDto = z.infer<typeof LoginSchema>;
export type ForgotPasswordDto = z.infer<typeof ForgotPasswordSchema>;
export type ResetPasswordDto = z.infer<typeof ResetPasswordSchema>;
export type UpdateProfileDto = z.infer<typeof UpdateProfileSchema>;
export type ChangePasswordDto = z.infer<typeof ChangePasswordSchema>;
export type ChangeEmailDto = z.infer<typeof ChangeEmailSchema>;
export type CreateAddressDto = z.infer<typeof CreateAddressSchema>;
export type UpdateAddressDto = z.infer<typeof UpdateAddressSchema>;
export type ProfileDto = z.infer<typeof ProfileSchema>;
export type AddressDto = z.infer<typeof AddressSchema>;
export type PreferencesDto = z.infer<typeof PreferencesSchema>;
export type UpdatePreferencesDto = z.infer<typeof UpdatePreferencesSchema>;
export type SessionClientDto = z.infer<typeof SessionClientSchema>;
export type GuestIdDto = z.infer<typeof GuestIdSchema>;
