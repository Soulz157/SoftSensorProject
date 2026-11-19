import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  SUMMARY_PERIODS,
  SUMMARY_SORTS,
  SUMMARY_STATUSES,
  isLocalDate,
} from '@/lib/summary-period';

const localDate = z.string().refine(isLocalDate, 'Invalid date');
/** "a,b,c" (one query parameter) or repeated parameters, as a list of ids. */
const idList = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) =>
    (Array.isArray(v) ? v : (v ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 200),
  );

export const SummaryQuerySchema = z.object({
  period: z.enum(SUMMARY_PERIODS).default('day'),
  /** Any day inside the period; the period is the calendar one around it. */
  anchor: localDate.optional(),
  /** Older links (`?date=`): a day period anchored there. */
  date: localDate.optional(),
  status: z.enum(SUMMARY_STATUSES).default('all'),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(SUMMARY_SORTS).default('open'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  modelIds: idList,
  workspaceIds: idList,
});

export class SummaryQueryDto extends createZodDto(SummaryQuerySchema) {}
export type SummaryQuery = z.infer<typeof SummaryQuerySchema>;
