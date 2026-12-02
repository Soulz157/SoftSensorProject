import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** Body for POST /me/notifications/read. Omitting `ids` marks every unread
 *  notice read; listing ids marks just those. */
export const MarkUserNotificationsReadSchema = z
  .object({
    ids: z.array(z.uuid()).max(100).optional(),
  })
  .strict();

export class MarkUserNotificationsReadDto extends createZodDto(
  MarkUserNotificationsReadSchema,
) {}

export const UpdateNotificationPreferencesSchema = z
  .object({
    subscriptionEmailOptIn: z.boolean(),
  })
  .strict();

export class UpdateNotificationPreferencesDto extends createZodDto(
  UpdateNotificationPreferencesSchema,
) {}
