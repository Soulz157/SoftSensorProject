import type { ArgumentMetadata } from '@nestjs/common';
import { ZodValidationPipe } from '@softsensor/common';
import { SummaryQueryDto } from './summary-query.dto';

/** The global pipe (`APP_PIPE`) on the Summary's query string, as Fastify
 *  hands it over: every value a string. */
const pipe = new ZodValidationPipe();
const meta: ArgumentMetadata = { type: 'query', metatype: SummaryQueryDto };
const run = (value: Record<string, unknown>): unknown =>
  pipe.transform(value, meta);

describe('SummaryQueryDto through the global ZodValidationPipe', () => {
  it('defaults: a day, everything, still-open first, page 1', () => {
    expect(run({})).toEqual({
      period: 'day',
      status: 'all',
      sort: 'open',
      page: 1,
      modelIds: [],
      workspaceIds: [],
    });
  });

  it('turns the query strings into lists and numbers', () => {
    expect(
      run({
        period: 'month',
        anchor: '2026-11-05',
        page: '2',
        modelIds: 'm1, m2',
        workspaceIds: ['w1', 'w2'],
        q: '  boiler ',
      }),
    ).toMatchObject({
      period: 'month',
      anchor: '2026-11-05',
      page: 2,
      modelIds: ['m1', 'm2'],
      workspaceIds: ['w1', 'w2'],
      q: 'boiler',
    });
  });

  it.each([
    ['an unknown period', { period: 'decade' }],
    ['an impossible date', { anchor: '2026-02-31' }],
    ['a malformed older date', { date: '11/11/2026' }],
    ['an unknown status', { status: 'maybe' }],
    ['an unknown order', { sort: 'random' }],
    ['page 0', { page: '0' }],
  ])('refuses %s with 400', (_, value) => {
    expect(() => run(value)).toThrow(
      expect.objectContaining({ statusCode: 400 }) as Error,
    );
  });
});
