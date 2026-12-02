import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { LOG_CATEGORIES } from '@/lib/workspace-log';

export const InviteMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(['OWNER', 'STAFF', 'VIEWER']).default('VIEWER'),
});

export const UpdateMemberRoleSchema = z.object({
  role: z.enum(['OWNER', 'STAFF', 'VIEWER']),
  // Grants, stored per role (normalizePermissions): read-only feature grants
  // for a VIEWER, member-management grants for a STAFF (MODEL-SERVE-034).
  // Omitted → the member keeps their current grants.
  permissions: z
    .array(
      z.enum([
        'MONITORING_VIEW',
        'NOTIFICATIONS_VIEW',
        'MEMBER_ROLE_ASSIGN',
        'MEMBER_INVITE',
      ]),
    )
    .max(4)
    .optional(),
});

const LOCAL_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const GetLogsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  /** Only this person's actions. */
  userId: z.string().uuid().optional(),
  category: z.enum(LOG_CATEGORIES).optional(),
  /** Plant-local days (YYYY-MM-DD), inclusive. */
  from: LOCAL_DATE.optional(),
  to: LOCAL_DATE.optional(),
});

export class InviteMemberDto extends createZodDto(InviteMemberSchema) {}
export class UpdateMemberRoleDto extends createZodDto(UpdateMemberRoleSchema) {}
export class GetLogsQueryDto extends createZodDto(GetLogsQuerySchema) {}
