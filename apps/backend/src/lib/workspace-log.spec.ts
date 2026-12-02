/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- jest mocks are `any` by design */
import {
  ACTION_CATEGORY,
  LOG_CATEGORIES,
  actionsForCategory,
  isLogCategory,
  logEntry,
  readDetails,
  roleWord,
  workspaceSettingChanges,
  workspaceLogSentence,
} from './workspace-log';

const S = workspaceLogSentence;

describe('workspaceLogSentence', () => {
  it('words members’ changes with both roles', () => {
    expect(
      S('MEMBER_ROLE_CHANGED', 'Ada', {
        target: 'Bob',
        from: 'VIEWER',
        to: 'STAFF',
      }),
    ).toBe('Ada changed Bob’s role from Viewer to Staff');
    // Grants changed, role the same: never "from Viewer to Viewer".
    expect(
      S('MEMBER_ROLE_CHANGED', 'Ada', {
        target: 'Bob',
        from: 'VIEWER',
        to: 'VIEWER',
      }),
    ).toBe('Ada changed Bob’s access as Viewer');
    expect(S('MEMBER_INVITED', 'Ada', { target: 'Bob', to: 'STAFF' })).toBe(
      'Ada invited Bob as Staff',
    );
    expect(S('MEMBER_REMOVED', 'Ada', { target: 'Bob' })).toBe(
      'Ada removed Bob from the workspace',
    );
    expect(S('MEMBER_LEFT', 'Bob', {})).toBe('Bob left the workspace');
    expect(
      S('MEMBER_MOVED', 'Ada', { target: 'Bob', from: 'MOC', to: 'ROC' }),
    ).toBe('Ada moved Bob from “MOC” to “ROC”');
  });

  it('says what a settings change was, before to after when it is one field', () => {
    expect(
      S('UPDATED', 'Ada', {
        changed: [{ field: 'name', from: 'Old', to: 'New' }],
      }),
    ).toBe('Ada changed the name from “Old” to “New”');
    expect(
      S('UPDATED', 'Ada', {
        changed: [{ field: 'name' }, { field: 'icon' }],
      }),
    ).toBe('Ada changed the name, icon');
    expect(S('UPDATED', 'Ada', {})).toBe('Ada updated the workspace settings');
  });

  it('words model lifecycle with the version and the model', () => {
    expect(
      S('VERSION_PROMOTED', 'Ada', { subject: 'Soft Sensor C', version: 3 }),
    ).toBe('Ada promoted version 3 of “Soft Sensor C” to production');
    expect(
      S('VERSION_ROLLED_BACK', 'Ada', { subject: 'Soft Sensor C', version: 2 }),
    ).toBe('Ada rolled “Soft Sensor C” back to version 2');
    expect(S('MODEL_STARTED', 'Ada', { subject: 'M' })).toBe('Ada started “M”');
  });

  it('a dataset saved as a new version says which', () => {
    expect(S('DATASET_CREATED', 'Ada', { subject: 'D', version: 1 })).toBe(
      'Ada created the dataset “D” (version 1)',
    );
    expect(S('DATASET_UPDATED', 'Ada', { subject: 'D', version: 3 })).toBe(
      'Ada updated the dataset “D” (new version 3)',
    );
  });

  it('a name snapshotted at write time still reads after the thing is gone', () => {
    expect(S('DATASET_DELETED', 'Ada', { subject: 'Plant Dataset' })).toBe(
      'Ada deleted the dataset “Plant Dataset”',
    );
  });

  it('an older row still reads as something true', () => {
    // A bare string, as the first build wrote it.
    expect(S('UPDATED', 'Ada', 'Workspace updated by Ada Lovelace')).toBe(
      'Ada updated the workspace settings',
    );
    // A node delete logged under the workspace DELETED action.
    expect(S('DELETED', 'Ada', { nodeId: 'n1' })).toBe(
      'Ada removed an item from the canvas',
    );
    expect(S('DELETED', 'Ada', null)).toBe('Ada deleted the workspace');
  });

  it('missing names read as plain words, never "undefined"', () => {
    for (const action of Object.keys(ACTION_CATEGORY)) {
      const text = S(action, 'Ada', {});
      expect(text).not.toMatch(/undefined|null|\s{2}/);
      expect(text.startsWith('Ada')).toBe(true);
    }
  });

  it('an unknown action still reads', () => {
    expect(S('SOMETHING_NEW', 'Ada', {})).toBe(
      'Ada did something (SOMETHING_NEW)',
    );
  });

  it('never prints an e-mail address it was not given', () => {
    expect(
      S('MEMBER_INVITED', 'Ada', { target: 'Bob', to: 'STAFF' }),
    ).not.toMatch(/@/);
  });
});

describe('categories', () => {
  it('every action is in exactly one category, and every category is used', () => {
    const seen = new Set<string>();
    for (const c of LOG_CATEGORIES) {
      const actions = actionsForCategory(c);
      expect(actions.length).toBeGreaterThan(0);
      for (const a of actions) {
        expect(seen.has(a)).toBe(false);
        seen.add(a);
      }
    }
    expect(seen.size).toBe(Object.keys(ACTION_CATEGORY).length);
  });

  it('files the actions the user asked about where they expect', () => {
    expect(ACTION_CATEGORY.MEMBER_ROLE_CHANGED).toBe('MEMBERS');
    expect(ACTION_CATEGORY.DATASET_CREATED).toBe('DATA');
    expect(ACTION_CATEGORY.VERSION_PROMOTED).toBe('MODELS');
    expect(ACTION_CATEGORY.NODE_ADDED).toBe('CANVAS');
    expect(ACTION_CATEGORY.ALERT_SHELVED).toBe('ALERTS');
    expect(ACTION_CATEGORY.CHANNEL_CREATED).toBe('SETTINGS');
  });

  it('validates a category from the query string', () => {
    expect(isLogCategory('MODELS')).toBe(true);
    expect(isLogCategory('models')).toBe(false);
    expect(isLogCategory(undefined)).toBe(false);
  });
});

describe('helpers', () => {
  it('roleWord and readDetails', () => {
    expect(roleWord('OWNER')).toBe('Owner');
    expect(roleWord(null)).toBe('a member');
    expect(readDetails('text')).toEqual({});
    expect(readDetails([1])).toEqual({});
    expect(readDetails({ subject: 'x' })).toEqual({ subject: 'x' });
  });

  it('logEntry builds the create a transaction can carry, with names only', () => {
    const create = jest.fn().mockReturnValue('PROMISE');
    const out = logEntry({ workspaceLog: { create } } as never, {
      workspaceId: 'w1',
      userId: 'u1',
      action: 'DATASET_CREATED',
      details: { subject: 'D' },
    });
    expect(out).toBe('PROMISE');
    expect(create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'w1',
        userId: 'u1',
        action: 'DATASET_CREATED',
        details: { subject: 'D' },
      },
    });
  });

  it('a log with no details is stored as an empty object, not null', () => {
    const create = jest.fn();
    logEntry({ workspaceLog: { create } } as never, {
      workspaceId: 'w1',
      userId: 'u1',
      action: 'CREATED',
    });
    expect(create.mock.calls[0][0].data.details).toEqual({});
  });
});

describe('workspaceSettingChanges', () => {
  const before = {
    name: 'Olefins',
    color: '#111111',
    icon: 'factory',
    description: null as string | null,
  };

  it('lists only what differs, before to after', () => {
    expect(
      workspaceSettingChanges(before, {
        name: 'Olefins Unit',
        icon: 'factory',
      }),
    ).toEqual([{ field: 'name', from: 'Olefins', to: 'Olefins Unit' }]);
  });

  it('a save that changed nothing is no change at all', () => {
    expect(
      workspaceSettingChanges(before, { name: 'Olefins', color: '#111111' }),
    ).toEqual([]);
    expect(workspaceSettingChanges(before, {})).toEqual([]);
  });

  it('clearing or setting a description counts, and long text is clipped', () => {
    expect(
      workspaceSettingChanges(
        { ...before, description: 'old' },
        { description: null },
      ),
    ).toEqual([{ field: 'description', from: 'old', to: null }]);
    const long = 'x'.repeat(200);
    const [c] = workspaceSettingChanges(before, { description: long });
    expect(c?.to?.length).toBe(78);
    expect(c?.to?.endsWith('…')).toBe(true);
  });
});

// MODEL-IMPORT-004. The trail of who let an uploaded model file run.
describe('uploaded model files', () => {
  it('reads who uploaded, approved and withdrew approval of which file', () => {
    expect(
      S('MODEL_IMPORT_UPLOADED', 'Ada', { subject: 'boiler.joblib' }),
    ).toBe('Ada uploaded the model file “boiler.joblib”');
    expect(
      S('MODEL_IMPORT_APPROVED', 'Root', { subject: 'boiler.joblib' }),
    ).toBe('Root approved the model file “boiler.joblib” to run');
    expect(
      S('MODEL_IMPORT_REVOKED', 'Root', { subject: 'boiler.joblib' }),
    ).toBe('Root withdrew the approval of the model file “boiler.joblib”');
  });

  it('files all three under Models', () => {
    for (const action of [
      'MODEL_IMPORT_UPLOADED',
      'MODEL_IMPORT_APPROVED',
      'MODEL_IMPORT_REVOKED',
    ] as const) {
      expect(ACTION_CATEGORY[action]).toBe('MODELS');
    }
  });
});
