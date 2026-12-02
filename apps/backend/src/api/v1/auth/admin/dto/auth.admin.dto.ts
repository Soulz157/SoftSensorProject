import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { createStandardResponseSchema } from '@/lib/dto';

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ActivityLogQuerySchema = PaginationQuerySchema.extend({
  action: z.enum(['LOGIN', 'LOGOUT']).optional(),
  userId: z.string().optional(),
});

export const ActivityLogItemSchema = z.object({
  id: z.string(),
  userId: z.string(),
  action: z.enum(['LOGIN', 'LOGOUT']),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.iso.datetime(),
  user: z.object({
    id: z.string(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    email: z.string(),
  }),
});

/** A user's place in one workspace (WorkspaceMember + 7 days of WorkspaceLog). */
export const UserWorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  color: z.string(),
  /** Null: worked there without being a member. */
  role: z.enum(['OWNER', 'STAFF', 'VIEWER']).nullable(),
  actions7d: z.number().int().nonnegative(),
  lastActionAt: z.iso.datetime().nullable(),
});

export const UserStatItemSchema = z.object({
  id: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  email: z.string(),
  role: z.enum(['USER', 'ADMIN']),
  createdAt: z.iso.datetime(),
  logins7d: z.number().int().nonnegative(),
  workspaces: z.array(UserWorkspaceSchema),
});

export const ActivitySummarySchema = z.object({
  signedInUsers7d: z.number().int().nonnegative(),
  logins7d: z.number().int().nonnegative(),
  activeUsers7d: z.number().int().nonnegative(),
  activeWorkspaces7d: z.number().int().nonnegative(),
  actions7d: z.number().int().nonnegative(),
  workspaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      icon: z.string(),
      color: z.string(),
      activeUsers: z.number().int().nonnegative(),
      actions7d: z.number().int().nonnegative(),
      lastActionAt: z.iso.datetime().nullable(),
    }),
  ),
});

export const ActivitySummaryResponseSchema = createStandardResponseSchema(
  ActivitySummarySchema,
);

export const ActivityLogResponseSchema = createStandardResponseSchema(
  z.object({
    items: z.array(ActivityLogItemSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
  }),
);

export const UserStatsResponseSchema = createStandardResponseSchema(
  z.object({
    items: z.array(UserStatItemSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
  }),
);

export class PaginationQueryDto extends createZodDto(PaginationQuerySchema) {}

export class ActivityLogQueryDto extends createZodDto(ActivityLogQuerySchema) {}

export class ActivityLogResponseDto extends createZodDto(
  ActivityLogResponseSchema,
) {}

export class ActivitySummaryResponseDto extends createZodDto(
  ActivitySummaryResponseSchema,
) {}

export class UserStatsResponseDto extends createZodDto(
  UserStatsResponseSchema,
) {}

// ─── Admin User Management ────────────────────────────────────────────────────

export const AdminUserQuerySchema = PaginationQuerySchema.extend({
  search: z.string().optional(),
  role: z.enum(['USER', 'ADMIN']).optional(),
  status: z.enum(['active', 'blocked', 'deleted']).optional(),
});

export const UpdateUserRoleSchema = z.object({
  role: z.enum(['USER', 'ADMIN']),
});

/** The plan to show for a user: the current one, or the latest that ended. */
export const AdminUserPlanSchema = z.object({
  status: z.enum(['ACTIVE', 'TRIALING', 'EXPIRED']),
  startDate: z.iso.datetime(),
  endDate: z.iso.datetime(),
  plan: z.object({ id: z.string(), name: z.string() }),
});

export const AdminUserItemSchema = z.object({
  id: z.string(),
  email: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  company: z.string().nullable(),
  role: z.enum(['USER', 'ADMIN']),
  createdAt: z.iso.datetime(),
  blockedAt: z.iso.datetime().nullable(),
  deletedAt: z.iso.datetime().nullable(),
  _count: z.object({ workspaces: z.number().int() }),
  /** One entry, or none for a user who never had a plan. */
  subscriptions: z.array(AdminUserPlanSchema),
});

export const UsersSummarySchema = z.object({
  totalUsers: z.number().int().nonnegative(),
  /** Paid plans still running (FREE is not counted: it never expires). */
  paidRunning: z.number().int().nonnegative(),
  /** Of those, ending within 30 days. */
  endingSoon: z.number().int().nonnegative(),
  /** People whose paid plan ended and who have not renewed. */
  expired: z.number().int().nonnegative(),
});

export const UsersSummaryResponseSchema =
  createStandardResponseSchema(UsersSummarySchema);

export const AdminUserListResponseSchema = createStandardResponseSchema(
  z.object({
    items: z.array(AdminUserItemSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
  }),
);

export class UsersSummaryResponseDto extends createZodDto(
  UsersSummaryResponseSchema,
) {}

export class AdminUserQueryDto extends createZodDto(AdminUserQuerySchema) {}
export class UpdateUserRoleDto extends createZodDto(UpdateUserRoleSchema) {}
export class AdminUserListResponseDto extends createZodDto(
  AdminUserListResponseSchema,
) {}
