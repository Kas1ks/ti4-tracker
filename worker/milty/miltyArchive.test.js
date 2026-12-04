import { describe, expect, it, beforeEach } from 'vitest';
import { handleMiltyApi } from './miltyApi.js';
import { memoryMiltyDrop } from './memoryMilty.js';
import { resetMiltyArchiveForTests } from './miltyArchive.js';

function post(body) {
  return new Request('https://example.test/api/milty', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const env = { ROOM_CREATE_SECRET: 'host-only' };

describe('public milty history', () => {
  beforeEach(() => {
    resetMiltyArchiveForTests();
  });

  it('lists a created draft for anyone and keeps it after the live draft is gone', async () => {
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

    const listRes = await handleMiltyApi(
      new Request('https://example.test/api/milty/history'),
      env,
    );
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    const row = list.drafts.find((d) => d.id === created.id);
    expect(row).toMatchObject({
      id: created.id,
      gameName: 'Общий стол',
      done: false,
    });
    expect(row.playerNames.slice().sort()).toEqual(['Анна', 'Борис', 'Вера']);
    expect(JSON.stringify(list)).not.toContain(created.adminSecret);

    memoryMiltyDrop(created.id);

    const archivedRes = await handleMiltyApi(
      new Request(`https://example.test/api/milty/${created.id}`),
      env,
    );
    expect(archivedRes.status).toBe(200);
    const archived = await archivedRes.json();
    expect(archived.archived).toBe(true);
    expect(archived.draft.id).toBe(created.id);
    expect(archived.draft.settings.gameName).toBe('Общий стол');
    expect(archived.draft.adminSecret).toBeUndefined();
    expect(JSON.stringify(archived)).not.toContain(created.adminSecret);
  });
});
