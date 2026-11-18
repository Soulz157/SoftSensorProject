import {
  ACTIVITY,
  activityHeadline,
  activityHref,
  BELL_MODEL_KINDS,
  changedWorkspaceFields,
  personName,
} from './activity-events';

describe('activityHeadline', () => {
  const ws = { workspaceName: 'Olefins Unit' };

  it('words every catalogued kind for a person, not a code', () => {
    const cases: [string, Record<string, unknown>, string][] = [
      [ACTIVITY.PLAN_ASSIGNED, { planName: 'Pro' }, 'Your plan is now Pro'],
      [
        ACTIVITY.ADDED_TO_WORKSPACE,
        { ...ws, actorName: 'Ada Lovelace', role: 'STAFF' },
        'Ada Lovelace added you to “Olefins Unit” as Staff',
      ],
      [
        ACTIVITY.WORKSPACE_ROLE_CHANGED,
        { ...ws, role: 'VIEWER' },
        'Your role in “Olefins Unit” is now Viewer',
      ],
      [
        ACTIVITY.REMOVED_FROM_WORKSPACE,
        ws,
        'You were removed from “Olefins Unit”',
      ],
      [
        ACTIVITY.WORKSPACE_UPDATED,
        { ...ws, actorName: 'Ada Lovelace', changed: ['name', 'icon'] },
        'Ada Lovelace changed the name, icon of “Olefins Unit”',
      ],
      [
        ACTIVITY.WORKSPACE_DELETED,
        { ...ws, actorName: 'Ada Lovelace' },
        'Ada Lovelace deleted the workspace “Olefins Unit”',
      ],
      [
        ACTIVITY.MEMBER_JOINED,
        { ...ws, targetName: 'Grace Hopper' },
        'Grace Hopper joined “Olefins Unit”',
      ],
      [
        ACTIVITY.MEMBER_REMOVED,
        { ...ws, targetName: 'Grace Hopper' },
        'Grace Hopper was removed from “Olefins Unit”',
      ],
      [
        ACTIVITY.MEMBER_LEFT,
        { ...ws, targetName: 'Grace Hopper' },
        'Grace Hopper left “Olefins Unit”',
      ],
      [
        ACTIVITY.DATA_SOURCE_SHARED,
        { ...ws, actorName: 'Ada Lovelace', sourceName: 'Plant PI' },
        'Ada Lovelace shared the data source “Plant PI” with “Olefins Unit”',
      ],
      [
        ACTIVITY.DATA_SOURCE_UNSHARED,
        { ...ws, sourceName: 'Plant PI' },
        'The data source “Plant PI” is no longer in “Olefins Unit”',
      ],
      [
        ACTIVITY.WORKSPACE_AT_LIMIT,
        { ...ws, limitKind: 'members', limit: 5 },
        '“Olefins Unit” has reached its member limit (5)',
      ],
      [
        ACTIVITY.USER_REGISTERED,
        { targetName: 'Grace Hopper' },
        'Grace Hopper signed up',
      ],
      [
        ACTIVITY.WORKSPACE_CREATED,
        { ...ws, actorName: 'Ada Lovelace' },
        'Ada Lovelace created the workspace “Olefins Unit”',
      ],
      [
        ACTIVITY.USER_PLAN_EXPIRING,
        { targetName: 'Grace Hopper', planName: 'Pro', daysLeft: 1 },
        'Grace Hopper’s Pro plan ends in 1 day',
      ],
      [
        ACTIVITY.USER_PLAN_EXPIRED,
        { targetName: 'Grace Hopper', planName: 'Pro' },
        'Grace Hopper’s Pro plan has expired',
      ],
    ];
    for (const [kind, payload, text] of cases) {
      expect(activityHeadline(kind, payload)).toBe(text);
    }
    // Every kind in the catalogue has wording of its own.
    for (const kind of Object.values(ACTIVITY)) {
      expect(activityHeadline(kind, {})).not.toBe(kind);
    }
  });

  it('missing names read as plain words, never "undefined" or a double space', () => {
    for (const kind of Object.values(ACTIVITY)) {
      const text = activityHeadline(kind, {});
      expect(text).not.toMatch(/undefined|null|\s{2}/);
    }
  });

  it('the daily summary says how many alerted and how many are still open', () => {
    const p = { workspaceName: 'Olefins Unit', watched: 12, alerted: 3 };
    expect(
      activityHeadline(ACTIVITY.DAILY_SUMMARY, { ...p, stillOpen: 1 }),
    ).toBe(
      'Daily summary · Olefins Unit: 3 of 12 models alerted, 1 still open',
    );
    // Everything recovered by 08:00: no "0 still open" noise.
    expect(
      activityHeadline(ACTIVITY.DAILY_SUMMARY, { ...p, stillOpen: 0 }),
    ).toBe('Daily summary · Olefins Unit: 3 of 12 models alerted');
  });

  it('a test summary says so', () => {
    expect(
      activityHeadline(ACTIVITY.DAILY_SUMMARY, {
        workspaceName: 'Olefins Unit',
        watched: 12,
        alerted: 0,
        test: true,
      }),
    ).toBe('Test · Daily summary · Olefins Unit: 0 of 12 models alerted');
  });

  it('an unknown kind still reads as something', () => {
    expect(activityHeadline('SOME_FUTURE_KIND', {})).toBe('SOME_FUTURE_KIND');
  });
});

describe('activityHref', () => {
  it('goes where the reader can act', () => {
    expect(activityHref(ACTIVITY.PLAN_ASSIGNED, 'ACCOUNT', null)).toBe(
      '/settings?tab=plans',
    );
    expect(activityHref(ACTIVITY.ADDED_TO_WORKSPACE, 'ACCOUNT', 'w')).toBe(
      '/plants/w',
    );
    expect(activityHref(ACTIVITY.MEMBER_JOINED, 'WORKSPACE', 'w')).toBe(
      '/workspaces/w/settings',
    );
    expect(activityHref(ACTIVITY.DATA_SOURCE_SHARED, 'WORKSPACE', 'w')).toBe(
      '/data-sources',
    );
    expect(activityHref(ACTIVITY.WORKSPACE_AT_LIMIT, 'ADMIN', 'w')).toBe(
      '/admin/workspaces/w',
    );
    expect(activityHref(ACTIVITY.USER_REGISTERED, 'ADMIN', null)).toBe(
      '/admin/users',
    );
  });

  it('the daily summary opens that day on the workspace Alerts page', () => {
    expect(
      activityHref(ACTIVITY.DAILY_SUMMARY, 'WORKSPACE', 'w', {
        localDate: '2026-11-11',
      }),
    ).toBe('/workspaces/w/alerts?tab=summary&period=day&anchor=2026-11-11');
    // An old row without a date still lands on the tab (latest day).
    expect(activityHref(ACTIVITY.DAILY_SUMMARY, 'WORKSPACE', 'w')).toBe(
      '/workspaces/w/alerts?tab=summary&period=day',
    );
    expect(activityHref(ACTIVITY.DAILY_SUMMARY, 'WORKSPACE', null)).toBeNull();
  });

  it('nowhere when there is nothing left to open', () => {
    expect(
      activityHref(ACTIVITY.REMOVED_FROM_WORKSPACE, 'ACCOUNT', 'w'),
    ).toBeNull();
    expect(
      activityHref(ACTIVITY.WORKSPACE_DELETED, 'WORKSPACE', 'w'),
    ).toBeNull();
    expect(activityHref(ACTIVITY.MEMBER_JOINED, 'WORKSPACE', null)).toBeNull();
  });
});

describe('BELL_MODEL_KINDS', () => {
  it('keeps model lifecycle and leaves health off the bell', () => {
    expect(BELL_MODEL_KINDS).toEqual(
      expect.arrayContaining([
        'PREFLIGHT_FAILED',
        'MODEL_STARTED',
        'MODEL_STOPPED',
        'VERSION_PROMOTED',
        'ROLLED_BACK',
        'RETRAIN_SUCCEEDED',
        'RETRAIN_FAILED',
      ]),
    );
    for (const health of [
      'MONITORING_ALERT',
      'MONITORING_WARNING',
      'SENSOR_FROZEN',
      'MONITORING_RECOVERED',
    ]) {
      expect(BELL_MODEL_KINDS).not.toContain(health);
    }
  });
});

describe('helpers', () => {
  it('names the settings that changed', () => {
    expect(changedWorkspaceFields({ name: 'X' })).toEqual(['name']);
    expect(
      changedWorkspaceFields({ color: 'blue', icon: 'box', description: '' }),
    ).toEqual(['description', 'icon']);
    expect(changedWorkspaceFields({})).toEqual([]);
  });

  it('a person always has a name', () => {
    expect(personName({ firstName: 'Ada', lastName: 'Lovelace' })).toBe(
      'Ada Lovelace',
    );
    expect(personName({ firstName: null, lastName: '' })).toBe('Someone');
    expect(personName(null, 'A user')).toBe('A user');
  });
});
