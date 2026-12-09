import { z } from 'zod';

export const assetSymbolParamSchema = z.object({
  symbol: z
    .string()
    .min(1, 'Asset symbol is required')
    .transform((s) => s.trim().toUpperCase()),
});

export const listAssetsQuerySchema = z.object({
  search: z.string().optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'RETIRED']).optional(),
});

export const createAssetSchema = z.object({
  symbol: z
    .string()
    .min(1, 'Symbol is required')
    .max(16, 'Symbol must be at most 16 characters')
    .transform((s) => s.trim().toUpperCase())
    .refine((s) => /^[A-Z0-9]{1,16}$/.test(s), 'Symbol must be alphanumeric uppercase (e.g. BTC, USDT)'),
  name: z.string().trim().min(1, 'Asset name is required').max(64, 'Asset name too long'),
  decimals: z.coerce.number().int().min(0, 'Decimals must be >= 0').max(18, 'Decimals must be <= 18').default(8),
  description: z.string().trim().max(280, 'Description too long').optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).default('ACTIVE'),
});

export const updateAssetSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  decimals: z.coerce.number().int().min(0).max(18).optional(),
  description: z.string().trim().max(280).nullable().optional(),
});

export const listUsersQuerySchema = z.object({
  search: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const createFundingSchema = z.object({
  userId: z.string().min(1, 'Target userId is required'),
  asset: z
    .string()
    .min(1, 'Asset symbol is required')
    .transform((s) => s.trim().toUpperCase()),
  amount: z
    .string()
    .regex(/^\d+$/, 'Amount must be a positive integer in scaled 1e8 units')
    .refine((v) => BigInt(v) > 0n, 'Amount must be greater than zero'),
  reason: z.string().trim().min(3, 'Administrative reason must be at least 3 characters').max(280),
  idempotencyKey: z.string().trim().min(4, 'Idempotency key is required').max(128),
});

export const listFundingQuerySchema = z.object({
  userId: z.string().optional(),
  asset: z
    .string()
    .optional()
    .transform((s) => (s ? s.trim().toUpperCase() : undefined)),
  search: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const creditRequestIdParamSchema = z.object({
  id: z.string().min(1, 'Credit request id is required'),
});

export const createCreditRequestSchema = z.object({
  asset: z
    .string()
    .min(1, 'Asset symbol is required')
    .transform((s) => s.trim().toUpperCase()),
  amount: z
    .string()
    .regex(/^\d+$/, 'Amount must be a positive integer in scaled 1e8 units')
    .refine((v) => BigInt(v) > 0n, 'Amount must be greater than zero'),
  reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(280),
});

export const listCreditRequestsQuerySchema = z.object({
  status: z.enum(['PENDING', 'PROCESSING', 'APPROVED', 'REJECTED']).optional(),
  asset: z
    .string()
    .optional()
    .transform((s) => (s ? s.trim().toUpperCase() : undefined)),
  search: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const approveCreditRequestSchema = z.object({
  adminNote: z.string().trim().max(280).optional(),
});

export const rejectCreditRequestSchema = z.object({
  adminNote: z.string().trim().min(3, 'Administrative note must be at least 3 characters').max(280),
});
