import { describe, expect, it } from 'vitest'
import { TAG_BULLET, readTagBlock } from '../notification-tags'

describe('readTagBlock', () => {
  it('reads the lead, the tags and the tail', () => {
    expect(
      readTagBlock(
        'PI returned nothing for:\n• AI001A2.PV\n• FI001.PV\nCheck the mapping.',
      ),
    ).toEqual({
      lead: 'PI returned nothing for:',
      tags: ['AI001A2.PV', 'FI001.PV'],
      tail: 'Check the mapping.',
    })
  })

  it('no tail reads null; no bullets is not a block at all', () => {
    expect(readTagBlock('Lead:\n• A')?.tail).toBeNull()
    expect(readTagBlock('PI returned nothing for A, B, C.')).toBeNull()
    expect(readTagBlock('')).toBeNull()
  })

  it('tags keep their spaces and arrows; an empty bullet is skipped', () => {
    expect(
      readTagBlock(
        `Lead:\n${TAG_BULLET}Flow-10 → PI.FIC318\n${TAG_BULLET}\n${TAG_BULLET}X`,
      )?.tags,
    ).toEqual(['Flow-10 → PI.FIC318', 'X'])
  })
})
