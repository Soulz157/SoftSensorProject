import { derivedFeatureDisplays } from './feature-display';

describe('derivedFeatureDisplays', () => {
  it('shows a platform formula by its own display', () => {
    expect(
      derivedFeatureDisplays([
        {
          name: 'Spgr_in_feed_Header_1',
          kind: 'formula',
          config: {
            display: '(AI001A2.PV*FI001.PV)/(FI003.PV+FI001.PV)',
            expr: '(c0*c1)/(c2+c1)',
            vars: { c0: 'AI001A2.PV', c1: 'FI001.PV', c2: 'FI003.PV' },
          },
        },
      ]),
    ).toEqual([
      {
        name: 'Spgr_in_feed_Header_1',
        kind: 'formula',
        display: '(AI001A2.PV*FI001.PV)/(FI003.PV+FI001.PV)',
      },
    ]);
  });

  it('rebuilds an uploaded formula without display from expr and vars', () => {
    const [d] = derivedFeatureDisplays([
      {
        name: 'Total feed to headers (FI001+FI003)',
        kind: 'formula',
        config: { expr: 'c0 + c1', vars: { c0: 'FI001.PV', c1: 'FI003.PV' } },
      },
    ]);
    expect(d?.display).toBe('FI001.PV + FI003.PV');
  });

  it('shows only the equation for a lag or rolling mean of a formula', () => {
    const out = derivedFeatureDisplays([
      {
        name: 'Total gas feed flow',
        kind: 'formula',
        config: { display: '(FIC114A.PV + FIC114B.PV)/1000' },
      },
      {
        name: 'Total gas feed flow_rmean24h',
        kind: 'rolling',
        config: { tag: 'Total gas feed flow', window: 24, agg: 'mean' },
      },
      {
        name: 'Total gas feed flow_lag6h',
        kind: 'lag',
        config: { tag: 'Total gas feed flow', k: 6 },
      },
      // A lag of a plain PI tag: its name already says it.
      {
        name: 'FI003.PV_lag6h',
        kind: 'lag',
        config: { tag: 'FI003.PV', k: 6 },
      },
    ]);
    expect(out.map((d) => [d.name, d.display])).toEqual([
      ['Total gas feed flow', '(FIC114A.PV + FIC114B.PV)/1000'],
      ['Total gas feed flow_rmean24h', '(FIC114A.PV + FIC114B.PV)/1000'],
      ['Total gas feed flow_lag6h', '(FIC114A.PV + FIC114B.PV)/1000'],
    ]);
  });
});
