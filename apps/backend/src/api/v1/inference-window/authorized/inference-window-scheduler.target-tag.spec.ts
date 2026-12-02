import { withTargetTag } from './inference-window-scheduler.service';

/** MODEL-IMPORT-021. The lab target is fetched with the inputs, so its held
 *  value can be drawn as "Actual" on Monitoring. */
describe('withTargetTag', () => {
  it('adds the target an uploaded model schedule left out', () => {
    expect(
      withTargetTag({ tags: ['FIC505.PV'], intervalTime: '1h' }, 'e701.lab'),
    ).toEqual({ tags: ['FIC505.PV', 'e701.lab'], intervalTime: '1h' });
  });

  it('leaves a platform schedule that already reads it as it is', () => {
    const cfg = { tags: ['Flow-1', 'Lab Quality-1'] };
    expect(withTargetTag(cfg, 'Lab Quality-1')).toBe(cfg);
  });

  it('does not touch a live source override (tags are mapped PI names)', () => {
    const cfg = { tags: ['PI-A'], columnTagMap: { A: 'PI-A' } };
    expect(withTargetTag(cfg, 'x.lab')).toBe(cfg);
  });

  it('does nothing without a target or a tag list', () => {
    const cfg = { tags: ['A'] };
    expect(withTargetTag(cfg, null)).toBe(cfg);
    const sql = { intervalTime: '1h' } as { tags?: string[] };
    expect(withTargetTag(sql, 'x.lab')).toBe(sql);
  });
});
