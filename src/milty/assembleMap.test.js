import { describe, expect, it } from 'vitest';
import {
  assembleDraftMap,
  axialOf,
  layoutForPlayers,
  positionOf,
  sliceSlotsForHome,
  ttsMapExport,
} from './assembleMap.js';
import { createDraftDocument } from './draftEngine.js';

describe('assembleMap', () => {
  it('maps speaker home to top of ring 3', () => {
    expect(axialOf(19)).toEqual([3, 0]);
    expect(positionOf(3, 0)).toBe(19);
  });

  it('puts the 5p gap equidistant on the empty hex, not on a hyperlane', () => {
    const homes = layoutForPlayers(5).homeWorlds;
    const gapHome = homes[2];
    const nextHome = homes[3];
    const slots = sliceSlotsForHome(gapHome, nextHome);
    expect(slots.slots[3]).toBe(positionOf(-2, 0));
    expect(layoutForPlayers(5).hyperlanes.some(([index]) => index === slots.slots[3])).toBe(false);
  });

  it('places 6p slice slots for speaker (north)', () => {
    const slots = sliceSlotsForHome(19);
    expect(slots.slots).toEqual([
      positionOf(2, 1), // home-left
      positionOf(2, 0), // center
      positionOf(3, -1), // home-right
      positionOf(1, 1), // equidistant
      positionOf(1, 0), // mecatol-gate
    ]);
  });

  it('5p layout uses hyperlanes and 5 homes', () => {
    const layout = layoutForPlayers(5);
    expect(layout.homeWorlds).toHaveLength(5);
    expect(layout.hyperlanes.length).toBeGreaterThan(0);
    expect(layout.hyperlanes.some((h) => h[1] === '83A')).toBe(true);
  });

  it('assembles mecatol + hyperlanes before picks', () => {
    const draft = createDraftDocument({
      playerNames: ['A', 'B', 'C', 'D', 'E'],
      numberOfSlices: 5,
      numberOfFactions: 6,
      seed: 1,
      minLegendaries: 0,
      minTwoWormholes: false,
      presetDraftOrder: true,
    });
    const map = assembleDraftMap(draft);
    expect(map.cells[0].tileId).toBe(18);
    const hyper = map.cells.filter((c) => c.kind === 'hyperlane');
    expect(hyper.length).toBe(6);
  });

  it('fills slice tiles when seat has position+slice', () => {
    const draft = createDraftDocument({
      playerNames: ['A', 'B', 'C', 'D', 'E', 'F'],
      numberOfSlices: 6,
      numberOfFactions: 7,
      seed: 2,
      minLegendaries: 0,
      minTwoWormholes: false,
      presetDraftOrder: true,
    });
    const speakerId = draft.playerOrder[0];
    draft.players[speakerId].position = 0;
    draft.players[speakerId].slice = 0;
    const map = assembleDraftMap(draft);
    const sliceCells = map.cells.filter((c) => c.kind === 'slice');
    expect(sliceCells.length).toBe(5);
    expect(map.cells[19].kind).toBe('home');
    expect(map.cells[19].playerName).toBe('A');
    expect(sliceCells.every((c) => c.tileId != null)).toBe(true);
  });

  it('rotates players around home seats without changing draft data', () => {
    const draft = createDraftDocument({
      playerNames: ['A', 'B', 'C', 'D', 'E', 'F'],
      numberOfSlices: 6,
      numberOfFactions: 7,
      seed: 3,
      minLegendaries: 0,
      minTwoWormholes: false,
      presetDraftOrder: true,
    });
    draft.playerOrder.forEach((pid, i) => {
      draft.players[pid].position = i;
      draft.players[pid].slice = i;
    });
    const homes = layoutForPlayers(6).homeWorlds;
    const base = assembleDraftMap(draft);
    expect(base.cells[homes[0]].playerName).toBe('A');
    expect(base.cells[homes[1]].playerName).toBe('B');

    const cw = assembleDraftMap(draft, { seatOffset: 1 });
    // Clockwise: seat slot 0 shows previous last seat's player (F), slot 1 shows A.
    expect(cw.cells[homes[0]].playerName).toBe('F');
    expect(cw.cells[homes[1]].playerName).toBe('A');
    expect(cw.cells[homes[0]].seatIndex).toBe(5);
    expect(draft.players[draft.playerOrder[0]].position).toBe(0);
  });

  it('builds a milty-style TTS string: rings 1–3 from north, mecatol only in the tile list', () => {
    const cells = Array.from({ length: 37 }, () => ({
      tileId: null,
      rotation: 0,
      kind: 'empty',
    }));
    cells[0] = { tileId: 18, rotation: 0, kind: 'mecatol' };
    cells[1] = { tileId: '80', rotation: 0, kind: 'slice' };
    cells[2] = { tileId: '7', rotation: 0, kind: 'slice' };
    cells[3] = { tileId: '7', rotation: 0, kind: 'slice' };
    cells[4] = { tileId: '86A', rotation: 3, kind: 'hyperlane' };
    cells[5] = { tileId: '83A', rotation: 0, kind: 'hyperlane' };
    cells[19] = { tileId: 0, rotation: 0, kind: 'home' };

    const exp = ttsMapExport(cells);
    const tokens = exp.tts.split(' ');
    expect(tokens).toHaveLength(36);
    expect(tokens[0]).toBe('80');
    expect(tokens[1]).toBe('7');
    expect(tokens[2]).toBe('7');
    expect(tokens[3]).toBe('86A3');
    expect(tokens[4]).toBe('83A0');
    expect(tokens[18]).toBe('0');
    expect(tokens.filter((token) => token === '0').length).toBe(31);
    expect(exp.tiles).toBe('7, 18, 80, 83A, 86A');
    expect(tokens.includes('18')).toBe(false);
  });

  it('puts a drafted slice on the speaker spiral and keeps hyperlane rotations', () => {
    const draft = createDraftDocument({
      playerNames: ['A', 'B', 'C', 'D', 'E'],
      numberOfSlices: 5,
      numberOfFactions: 6,
      seed: 4,
      minLegendaries: 0,
      minTwoWormholes: false,
      presetDraftOrder: true,
    });
    const speakerId = draft.playerOrder[0];
    draft.players[speakerId].position = 0;
    draft.players[speakerId].slice = 0;
    const map = assembleDraftMap(draft);
    const exp = ttsMapExport(map.cells);
    const tokens = exp.tts.split(' ');
    const gate = positionOf(1, 0);
    expect(tokens[gate - 1]).toBe(String(draft.slicePool[0].tileIds[4]));
    expect(tokens[positionOf(3, 0) - 1]).toBe('0');
    for (const [index, tileId, rotation] of layoutForPlayers(5).hyperlanes) {
      expect(tokens[index - 1]).toBe(`${tileId}${rotation || 0}`);
    }
    expect(exp.tiles.split(', ')).toContain('18');
    expect(exp.tiles.split(', ')).toContain('86A');
    const rotated = ttsMapExport(assembleDraftMap(draft, { seatOffset: 1 }).cells);
    expect(rotated.tts).not.toBe(exp.tts);
  });
});
