import { beforeEach, describe, expect, it } from 'vitest';
import { handleAdminMiltyApi } from './adminMiltyApi.js';
import { handleMiltyApi } from './miltyApi.js';
import { resetMiltyArchiveForTests } from './miltyArchive.js';

const env = {
  ADMIN_PIN: 'correct-pin',
  ROOM_CREATE_SECRET: 'host-only',
};

function createReq(body) {
  return new Request('https://example.test/api/milty', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function adminReq(body, path = '/api/admin/milty') {
  return new Request(`https://example.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('admin milty history', () => {
  beforeEach(() => {
    resetMiltyArchiveForTests();
  });

  it('lists drafts with ADMIN_PIN and can delete them', async () => {
    const createdRes = await handleMiltyApi(createReq({
      createSecret: 'host-only',
      settings: {
        gameName: 'На удаление',
        playerNames: ['А', 'Б', 'В'],
        numberOfSlices: 6,
        numberOfFactions: 9,
      },
    }), env);
    const created = await createdRes.json();

    const denied = await handleAdminMiltyApi(adminReq({ pin: 'wrong' }), env);
    expect(denied.status).toBe(401);

    const listRes = await handleAdminMiltyApi(adminReq({ pin: 'correct-pin' }), env);
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    const activeRow = list.active.find((d) => d.id === created.id);
    expect(activeRow).toBeTruthy();
    expect(activeRow.done).toBe(false);
    expect(list.archive.some((d) => d.id === created.id)).toBe(false);
    expect(list.drafts.some((d) => d.id === created.id)).toBe(true);

    const hostRes = await handleAdminMiltyApi(
      adminReq({ pin: 'correct-pin' }, `/api/admin/milty/${created.id}/host`),
      env,
    );
    expect(hostRes.status).toBe(200);
    const host = await hostRes.json();
    expect(host.adminSecret).toBe(created.adminSecret);
    expect(host.path).toContain(`admin=${encodeURIComponent(created.adminSecret)}`);

    const delRes = await handleAdminMiltyApi(
      adminReq({ pin: 'correct-pin' }, `/api/admin/milty/${created.id}/delete`),
      env,
    );
    expect(delRes.status).toBe(200);

    const hostGone = await handleAdminMiltyApi(
      adminReq({ pin: 'correct-pin' }, `/api/admin/milty/${created.id}/host`),
      env,
    );
    expect(hostGone.status).toBe(404);

    const after = await handleAdminMiltyApi(adminReq({ pin: 'correct-pin' }), env);
    const afterData = await after.json();
    expect(afterData.drafts.some((d) => d.id === created.id)).toBe(false);

    const publicHistory = await handleMiltyApi(
      new Request('https://example.test/api/milty/history'),
      env,
    );
    const publicData = await publicHistory.json();
    expect(publicData.drafts.some((d) => d.id === created.id)).toBe(false);
  });
});
