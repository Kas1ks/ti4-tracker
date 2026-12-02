import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { assembleDraftMap, ttsMapExport } from '../milty/assembleMap.js';
import { createDraftDocument } from '../milty/draftEngine.js';
import { MiltyDraftMap } from './MiltyDraftMap.jsx';

function filledDraft() {
  const draft = createDraftDocument({
    playerNames: ['Аня', 'Боря', 'Вера', 'Глеб', 'Дина', 'Егор'],
    numberOfSlices: 7,
    numberOfFactions: 9,
    presetDraftOrder: true,
    seed: 7,
    minLegendaries: 0,
    minTwoWormholes: false,
  });
  draft.playerOrder.forEach((pid, index) => {
    draft.players[pid].position = index;
    draft.players[pid].slice = index;
    draft.players[pid].faction = draft.factionPool[index].id;
  });
  return draft;
}

describe('MiltyDraftMap TTS export', () => {
  it('shows the tile list and the import string for the real seating', () => {
    const draft = filledDraft();
    const expected = ttsMapExport(assembleDraftMap(draft).cells);
    const html = renderToStaticMarkup(createElement(MiltyDraftMap, { draft }));
    expect(html).toContain('Тайлы');
    expect(html).toContain('Строка карты TTS');
    expect(html).toContain(expected.tiles);
    expect(html).toContain(expected.tts);
    expect(expected.tts.split(' ')).toHaveLength(36);
    expect(expected.tiles.split(', ')).toContain('18');
  });
});