import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SHELVE_DURATION_KEYS } from '@/lib/notification-suppression';

/** MODEL-HEALTH-V2. A note on an episode — the open one when `episodeId`
 *  is omitted. */
export const AddHealthNoteSchema = z
  .object({
    body: z.string().trim().min(1).max(2000),
    episodeId: z.string().uuid().optional(),
  })
  .strict();
export class AddHealthNoteDto extends createZodDto(AddHealthNoteSchema) {}

/** MODEL-HEALTH-V2. Silence a known issue for a fixed time (at most 7 d). */
export const ShelveModelSchema = z
  .object({
    duration: z.enum(SHELVE_DURATION_KEYS),
    reason: z.string().trim().min(1).max(200),
    scope: z.enum(['CATEGORY', 'ALL']),
  })
  .strict();
export class ShelveModelDto extends createZodDto(ShelveModelSchema) {}

/** MODEL-HEALTH-V2. A planned plant shutdown. `startsAt` omitted = now. */
export const PlanMaintenanceSchema = z
  .object({
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime(),
    reason: z.string().trim().min(1).max(200),
  })
  .strict();
export class PlanMaintenanceDto extends createZodDto(PlanMaintenanceSchema) {}
