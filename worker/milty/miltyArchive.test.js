import { beforeEach, describe, expect, it } from 'vitest';
import { handleAdminMiltyApi } from './adminMiltyApi.js';
import { handleMiltyApi } from './miltyApi.js';
import { memoryMiltyDrop } from './memoryMilty.js';
import {
  publishMiltyArchive,
  resetMiltyArchiveForTests,
} from './miltyArchive.js';

function post(body) {
  return new Request('https://example.test/api/milty', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function adminPost(body, path = '/api/admin/milty') {
  return new Request(`https://example.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const env = {
  ROOM_CREATE_SECRET: 'host-only',
  ADMIN_PIN: 'correct-pin',
};

describe('public milty history', () => {
  beforeEach(() => {
    resetMiltyArchiveForTests();
  });

  it('hides active drafts from public archive; admin still lists them live', async () => {
    const createdRes = await handleMiltyApi(post({
      createSecret: 'host-only',
      settings: {
        gameName: 'Общий стол',
        playerNames: ['Анна', 'Борис', 'Вера'],
        numberOfSlices: 6,
        numberOfFactions: 9,
      },
    }), env);
    expect(createdRes.status).toBe(201);
    const created = await createdRes.json();

    const publicWhileLive = await handleMiltyApi(
      new Request('https://example.test/api/milty/history'),
      env,
    );
    const publicLiveList = await publicWhileLive.json();
    expect(publicLiveList.archive.find((d) => d.id === created.id)).toBeUndefined();
    expect(publicLiveList.drafts.find((d) => d.id === created.id)).toBeUndefined();
    expect(publicLiveList.active).toBeUndefined();

    const adminListRes = await handleAdminMiltyApi(
      adminPost({ pin: 'correct-pin' }),
      env,
    );
    expect(adminListRes.status).toBe(200);
    const adminList = await adminListRes.json();
    const live = adminList.active.find((d) => d.id === created.id);
    expect(live).toMatchObject({
      id: created.id,
      gameName: 'Общий стол',
      done: false,
      playersTotal: 3,
    });
    expect(live.health?.seq).toBeTypeOf('number');
    expect(JSON.stringify(adminList)).not.toContain(created.adminSecret);

    await publishMiltyArchive(null, {
      ...created.draft,
      id: created.id,
      done: true,
      adminSecret: undefined,
      you: null,
    });
    memoryMiltyDrop(created.id);

    const publicDone = await handleMiltyApi(
      new Request('https://example.test/api/milty/history'),
      env,
    );
    const doneList = await publicDone.json();
    expect(doneList.archive.find((d) => d.id === created.id)).toMatchObject({
      id: created.id,
      done: true,
    });

    const archivedRes = await handleMiltyApi(
      new Request(`https://example.test/api/milty/${created.id}`),
      env,
    );
    expect(archivedRes.status).toBe(200);
    const archived = await archivedRes.json();
    expect(archived.archived).toBe(true);
    expect(archived.draft.id).toBe(created.id);
    expect(archived.draft.adminSecret).toBeUndefined();
  });
});
