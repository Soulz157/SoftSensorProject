import {
  allTagList,
  buildImpact,
  datasetTags,
  scheduleTags,
  type RunningInput,
  type TrainedOnInput,
} from './data-source-impact';

const model = (id: string, ws = 'w1', wsName = 'Olefins Unit') => ({
  id,
  name: `Model ${id}`,
  workspaceId: ws,
  workspaceName: wsName,
});
const running = (
  id: string,
  tags: string[] | null,
  ws?: string,
): RunningInput => ({
  ...model(id, ws),
  tags,
});
const trained = (id: string, tags: string[], ws?: string): TrainedOnInput => ({
  ...model(id, ws),
  tags,
});
const NONE = new Map<string, string[]>();
const base = { frozen: NONE, visible: 'ALL' as const };

describe('buildImpact', () => {
  it('splits running from trained-on, per tag', () => {
    const r = buildImpact({
      ...base,
      running: [running('a', ['T1', 'T2']), running('b', ['T1'])],
      trainedOn: [trained('c', ['T1', 'T3'])],
    });
    const t = (tag: string) => r.tags.find((x) => x.tag === tag);
    expect(t('T1')?.running.map((m) => m.id)).toEqual(['a', 'b']);
    expect(t('T1')?.trainedOn.map((m) => m.id)).toEqual(['c']);
    expect(t('T2')?.running.map((m) => m.id)).toEqual(['a']);
    expect(t('T3')?.running).toEqual([]);
    expect(r.totals).toEqual({ tags: 3, runningModels: 2, trainedOnModels: 1 });
  });

  it('a model running from this source is never also "trained on" it', () => {
    const r = buildImpact({
      ...base,
      running: [running('a', ['T1'])],
      trainedOn: [trained('a', ['T1', 'T9'])],
    });
    expect(r.tags.find((t) => t.tag === 'T1')?.trainedOn).toEqual([]);
    expect(r.tags.find((t) => t.tag === 'T9')).toBeUndefined();
    expect(r.totals.trainedOnModels).toBe(0);
  });

  it('a duplicate tag in one model counts that model once', () => {
    const r = buildImpact({
      ...base,
      running: [running('a', ['T1', 'T1'])],
      trainedOn: [],
    });
    expect(r.tags[0].running).toHaveLength(1);
  });

  it('counts, never names, models in workspaces the viewer is not in', () => {
    const r = buildImpact({
      ...base,
      visible: new Set(['w1']),
      running: [
        running('a', ['T1'], 'w1'),
        running('x', ['T1'], 'w2'),
        running('y', ['T1'], 'w3'),
      ],
      trainedOn: [trained('z', ['T1'], 'w2')],
    });
    const t = r.tags[0];
    expect(t.running.map((m) => m.id)).toEqual(['a']);
    expect(t.hiddenRunning).toBe(2);
    expect(t.hiddenTrainedOn).toBe(1);
    expect(JSON.stringify(r)).not.toMatch(/Model x|Model y|Model z/);
    // The totals are the true impact, hidden models included.
    expect(r.totals.runningModels).toBe(3);
  });

  it('an admin sees every name', () => {
    const r = buildImpact({
      ...base,
      running: [running('a', ['T1'], 'w1'), running('x', ['T1'], 'w2')],
      trainedOn: [],
    });
    expect(r.tags[0].running).toHaveLength(2);
    expect(r.tags[0].hiddenRunning).toBe(0);
  });

  it('marks a tag frozen only in the running models that report it frozen', () => {
    const r = buildImpact({
      ...base,
      frozen: new Map([
        ['a', ['T1']],
        ['b', ['T2']],
      ]),
      running: [running('a', ['T1', 'T2']), running('b', ['T1', 'T2'])],
      trainedOn: [],
    });
    expect(
      r.tags.find((t) => t.tag === 'T1')?.frozenIn.map((m) => m.id),
    ).toEqual(['a']);
    expect(
      r.tags.find((t) => t.tag === 'T2')?.frozenIn.map((m) => m.id),
    ).toEqual(['b']);
  });

  it('a frozen model in a hidden workspace is not named', () => {
    const r = buildImpact({
      ...base,
      visible: new Set(['w1']),
      frozen: new Map([['x', ['T1']]]),
      running: [running('x', ['T1'], 'w2')],
      trainedOn: [],
    });
    expect(r.tags[0].frozenIn).toEqual([]);
  });

  it('lists running models whose fetch config names no tags, instead of guessing', () => {
    const r = buildImpact({
      ...base,
      running: [running('a', null), running('b', ['T1'])],
      trainedOn: [],
    });
    expect(r.runningWithoutTags.map((m) => m.id)).toEqual(['a']);
    expect(r.totals.runningModels).toBe(2);
  });

  it('orders most-exposed first, then frozen, then by name', () => {
    const r = buildImpact({
      ...base,
      frozen: new Map([['a', ['B']]]),
      running: [
        running('a', ['A', 'B', 'C']),
        running('b', ['C']),
        running('c', ['C']),
      ],
      trainedOn: [],
    });
    expect(r.tags.map((t) => t.tag)).toEqual(['C', 'B', 'A']);
  });

  it('is empty, not an error, for a source nothing uses', () => {
    const r = buildImpact({ ...base, running: [], trainedOn: [] });
    expect(r).toMatchObject({
      tags: [],
      totals: { tags: 0, runningModels: 0, trainedOnModels: 0 },
    });
  });
});

describe('tag sources', () => {
  it('reads a schedule’s baseTags, or null when it names none', () => {
    expect(scheduleTags({ baseTags: ['A', 'B', 3] })).toEqual(['A', 'B']);
    expect(scheduleTags({ baseTags: [] })).toBeNull();
    expect(scheduleTags({})).toBeNull();
    expect(scheduleTags(null)).toBeNull();
  });

  it('a dataset’s base tags win over its tag list', () => {
    expect(datasetTags({ baseTags: ['A'] }, ['X', 'Y'])).toEqual(['A']);
    expect(datasetTags({ baseTags: [] }, ['X', 'Y'])).toEqual(['X', 'Y']);
    expect(datasetTags(null, ['X'])).toEqual(['X']);
  });

  it('allTagList follows the exposure order', () => {
    const r = buildImpact({
      ...base,
      running: [running('a', ['B']), running('b', ['A', 'B'])],
      trainedOn: [trained('c', ['Z'])],
    });
    expect(allTagList(r)).toEqual(['B', 'A', 'Z']);
  });
});
