import {
  TAG_BULLET,
  inColumns,
  readTagBlock,
  writeTagBlock,
} from './notification-tags';

describe('writeTagBlock / readTagBlock', () => {
  it('writes one tag per line and reads the same parts back', () => {
    const text = writeTagBlock(
      'PI returned no reading for these tags:',
      ['AI001A2.PV', 'FI001.PV'],
      'Check the mapping.',
    );
    expect(text).toBe(
      [
        'PI returned no reading for these tags:',
        '• AI001A2.PV',
        '• FI001.PV',
        'Check the mapping.',
      ].join('\n'),
    );
    expect(readTagBlock(text)).toEqual({
      lead: 'PI returned no reading for these tags:',
      tags: ['AI001A2.PV', 'FI001.PV'],
      tail: 'Check the mapping.',
    });
  });

  it('a list with no tail reads tail null', () => {
    expect(readTagBlock(writeTagBlock('Lead:', ['A', 'B']))).toEqual({
      lead: 'Lead:',
      tags: ['A', 'B'],
      tail: null,
    });
  });

  it('plain text — or a message from before tag lists — has no block', () => {
    expect(readTagBlock('PI returned no reading for A, B, C.')).toBeNull();
    expect(readTagBlock('')).toBeNull();
  });

  it('tags may contain spaces, arrows and dots; a bare marker is skipped', () => {
    const block = readTagBlock(
      `Lead:\n${TAG_BULLET}Flow-10 → PI.FIC318\n${TAG_BULLET}\n${TAG_BULLET}Reflux_ratio_per_total_feed_of_Quench_oil_tower`,
    );
    expect(block?.tags).toEqual([
      'Flow-10 → PI.FIC318',
      'Reflux_ratio_per_total_feed_of_Quench_oil_tower',
    ]);
  });
});

describe('inColumns', () => {
  it('fills down each column, so a long list scans top to bottom', () => {
    expect(inColumns(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 3)).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
      ['g'],
    ]);
  });

  it('never makes an empty column, and a short list is one column per item at most', () => {
    expect(inColumns(['a', 'b'], 3)).toEqual([['a'], ['b']]);
    expect(inColumns([], 3)).toEqual([]);
    expect(inColumns(['a'], 3)).toEqual([['a']]);
  });
});
