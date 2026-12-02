/**
 * Read-only views over the game document. Everything the UI shows is derived
 * here, so no piece of state is stored twice.
 */

export function playerById(state, playerId) {
  return state.players.find(p => p.id === playerId) || null;
}

/** VP sources for one seat — used by scoring UI and end-of-game analytics. */
export function playerScoreBreakdown(state, playerId) {
  const player = playerById(state, playerId);
  if (!player) {
    return { secrets: 0, objectives: 0, custodians: 0, support: 0, extra: 0, total: 0 };
  }

  const objectives = (state.objectives?.active || []).reduce((sum, objective) => (
    state.objectives.completions[`${playerId}_${objective.id}`] ? sum + (Number(objective.points) || 0) : sum
  ), 0);

  const track = state.vpTrack || {};
  const custodians = track.custodiansPlayerId === playerId ? 1 : 0;
  const holders = track.supportHolders || {};
  const support = Object.values(holders).filter(holderId => holderId === playerId).length;
  const secrets = Number(player.secrets) || 0;
  const extra = Number(player.extra) || 0;

  return {
    secrets,
    objectives,
    custodians,
    support,
    extra,
    total: secrets + extra + objectives + custodians + support,
  };
}

export function playerScore(state, playerId) {
  return playerScoreBreakdown(state, playerId).total;
}

export function activePlayers(state) {
  return state.players.filter(p => !p.eliminated);
}

export function objectiveScoring(state) {
  return state.statusPhase?.scoring || { active: false, responses: {}, orderIds: [], currentIdx: 0 };
}

export function isObjectiveScoringActive(state) {
  return !!objectiveScoring(state).active;
}

export function strategyResolution(state) {
  return state.round?.strategyResolution || {
    active: false,
    cardId: null,
    playerId: null,
    startedAt: null,
    responses: {},
    resolvedAt: {},
  };
}

export function isStrategyResolutionActive(state) {
  return !!strategyResolution(state).active;
}

export function strategyResolutionResponseFor(state, playerId) {
  return strategyResolution(state).responses?.[playerId] ?? null;
}

export function imperialClaim(state) {
  return state.round?.imperialClaim || {
    active: false,
    playerId: null,
    publicId: null,
    mecatol: false,
    secret: false,
  };
}

export function isImperialClaimActive(state) {
  return !!imperialClaim(state).active;
}

export function techResearch(state) {
  return state.round?.techResearch || {
    active: false,
    concurrent: false,
    playerId: null,
    mode: 'primary',
    picks: [],
    ignorePrereq: 0,
    queueIds: [],
    primaryPlayerId: null,
    byPlayer: {},
  };
}

export function isTechResearchActive(state) {
  return !!techResearch(state).active;
}

/** Per-seat view of concurrent Technology (7) research during the shared poll. */
export function techResearchSessionFor(state, playerId) {
  const session = techResearch(state);
  if (!session.active || playerId == null) return null;
  if (!session.concurrent) {
    if (session.playerId !== playerId) return null;
    return session;
  }
  const resolution = strategyResolution(state);
  if (!resolution.active || resolution.cardId !== 7) return null;
  const status = resolution.responses?.[playerId]
    ?? resolution.responses?.[String(playerId)]
    ?? resolution.responses?.[Number(playerId)];
  if (status !== 'pending') return null;
  const entry = session.byPlayer?.[playerId]
    || session.byPlayer?.[String(playerId)]
    || {};
  const player = state.players?.find(p => p.id === playerId);
  const isPrimaryOwner = playerId === session.primaryPlayerId;
  const isJolNarBrilliant = player?.factionId === 'jolnar';
  return {
    active: true,
    concurrent: true,
    playerId,
    mode: (isPrimaryOwner || isJolNarBrilliant) ? 'primary' : 'secondary',
    picks: Array.isArray(entry.picks) ? entry.picks : [],
    ignorePrereq: entry.ignorePrereq ? 1 : 0,
    queueIds: [],
    primaryPlayerId: session.primaryPlayerId,
    brilliant: !isPrimaryOwner && isJolNarBrilliant,
  };
}

export function expedition(state) {
  return state.expedition || {
    slices: {
      resources: null,
      actionCards: null,
      influence: null,
      secret: null,
      techPlanet: null,
      tradeGoods: null,
    },
    completed: false,
    controllerId: null,
    placedById: null,
    awaitingControlPick: false,
  };
}

export function expeditionSliceCounts(state) {
  const counts = {};
  Object.values(expedition(state).slices || {}).forEach(playerId => {
    if (playerId == null) return;
    counts[playerId] = (counts[playerId] || 0) + 1;
  });
  return counts;
}

export function expeditionLeaders(state) {
  const counts = expeditionSliceCounts(state);
  let best = 0;
  Object.values(counts).forEach(n => { if (n > best) best = n; });
  if (best <= 0) return [];
  return Object.entries(counts)
    .filter(([, n]) => n === best)
    .map(([id]) => Number(id));
}

export function claimedExpeditionCount(state) {
  return Object.values(expedition(state).slices || {}).filter(id => id != null).length;
}

export function scoringResponseFor(state, playerId) {
  return objectiveScoring(state).responses?.[playerId] || null;
}

export function currentScoringPlayerId(state) {
  const scoring = objectiveScoring(state);
  if (!scoring.active) return null;
  return scoring.orderIds?.[scoring.currentIdx] ?? null;
}

/** Turn order as player objects, always resolved against the current players. */
export function turnOrder(state) {
  const byId = new Map(state.players.map(p => [p.id, p]));
  return state.round.turnOrderIds.map(id => byId.get(id)).filter(Boolean);
}

export function activePlayer(state) {
  return turnOrder(state)[state.round.activeTurnIdx] || null;
}

function playedIdsOf(player) {
  if (!player) return [];
  if (Array.isArray(player.playedCardIds) && player.playedCardIds.length > 0) {
    return player.playedCardIds;
  }
  // Legacy: single boolean meant every held card was resolved.
  if (player.strategyPlayed && player.cards?.length) {
    return player.cards.map(c => c.id);
  }
  return [];
}

export function isStrategyCardPlayed(player, cardId) {
  return playedIdsOf(player).includes(cardId);
}

/** True once every strategy card the player holds has been played this round. */
export function areAllStrategiesPlayed(player) {
  if (!player) return false;
  if (!player.cards?.length) return !!player.strategyPlayed;
  const played = new Set(playedIdsOf(player));
  return player.cards.every(c => played.has(c.id));
}

/** Strategy cards of the active player, low initiative first. */
export function activePlayerStrategyCards(state) {
  const player = activePlayer(state);
  if (!player?.cards?.length) return [];
  return [...player.cards].sort((a, b) => a.id - b.id);
}

/** Lowest-numbered unplayed strategy card (legacy single-card helpers). */
export function activeStrategyCard(state) {
  const player = activePlayer(state);
  if (!player?.cards?.length) return null;
  const played = new Set(playedIdsOf(player));
  const unplayed = [...player.cards].filter(c => !played.has(c.id)).sort((a, b) => a.id - b.id);
  return unplayed[0] || null;
}

export function isActiveStrategyPlayed(state) {
  return areAllStrategiesPlayed(activePlayer(state));
}

export function playersNotPassed(state) {
  return turnOrder(state).filter(p => !state.round.passed[p.id]);
}

/**
 * Табло игроков: в начале (все 0 ПО) — порядок посадки;
 * после набора очков — по убыванию ПО, при равенстве — исходный порядок мест.
 */
export function playersForBoard(state) {
  const seats = state.players || [];
  const seatIndex = new Map(seats.map((p, i) => [p.id, i]));
  return [...seats].sort((a, b) => {
    const diff = playerScore(state, b.id) - playerScore(state, a.id);
    if (diff !== 0) return diff;
    return (seatIndex.get(a.id) ?? 0) - (seatIndex.get(b.id) ?? 0);
  });
}

export function canStartRound(state) {
  const active = activePlayers(state);
  return active.length > 0 && active.every(p => p.cards && p.cards.length > 0);
}

/** Host may end the action phase only after every seat in turn order has passed. */
export function canEndRound(state) {
  if (!state.round?.active) return false;
  // Status checklist (and scoring window) must finish before another end-round.
  if (state.statusPhase?.show) return false;
  if (state.statusPhase?.scoring?.active) return false;
  const order = turnOrder(state);
  if (order.length === 0) return false;
  return playersNotPassed(state).length === 0;
}

/** Live wall-clock seconds for the current action phase (0 if not running). */
export function liveRoundElapsed(state, at = Date.now()) {
  const started = state.round?.roundStartedAt;
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, Math.floor((at - started) / 1000));
}

/**
 * Round durations for display / end-game save.
 * Includes a live (or just-finished) entry for the current roundNumber when the clock is running.
 */
export function finalizeRoundTimes(state, at = Date.now()) {
  const times = Array.isArray(state?.meta?.roundTimes) ? [...state.meta.roundTimes] : [];
  const roundNum = state?.meta?.roundNumber || 1;
  const live = liveRoundElapsed(state, at);
  if (live > 0 || Number.isFinite(state?.round?.roundStartedAt)) {
    return [
      ...times.filter(entry => entry.round !== roundNum),
      { round: roundNum, seconds: live },
    ].sort((a, b) => a.round - b.round);
  }
  return times.sort((a, b) => a.round - b.round);
}

/** Seconds to show for the current round (live clock, else last banked value). */
export function currentRoundDisplayTime(state, liveSecs = 0) {
  if (Number.isFinite(state?.round?.roundStartedAt)) {
    return Math.max(0, liveSecs);
  }
  const roundNum = state?.meta?.roundNumber || 1;
  const entry = (state?.meta?.roundTimes || []).find(e => e.round === roundNum);
  return entry ? entry.seconds : 0;
}

export function isDraftInProgress(state) {
  return state.draft.queue.length > 0;
}

/** True once every non-eliminated player holds cards and no draft is running. */
export function isDraftLocked(state) {
  return canStartRound(state) && !isDraftInProgress(state);
}

export function currentDraftPlayerId(state) {
  return state.draft.queue[state.draft.currentQueueIndex] ?? null;
}

/** Speaker token passes clockwise to the next player still in the game. */
export function nextSpeakerAfter(state, playerId) {
  const seatIndex = state.players.findIndex(p => p.id === playerId);
  if (seatIndex !== -1) {
    for (let offset = 1; offset < state.players.length; offset += 1) {
      const candidate = state.players[(seatIndex + offset) % state.players.length];
      if (candidate.id !== playerId && !candidate.eliminated) return candidate.id;
    }
  }
  return state.players.find(p => p.id !== playerId && !p.eliminated)?.id ?? null;
}

/**
 * Active seats clockwise starting after the speaker; speaker last.
 * Used for Imperial (8) secondary Сыграно sequencing.
 */
export function speakerClockwiseOrder(state) {
  const seats = activePlayers(state);
  if (seats.length === 0) return [];
  const speakerId = state.meta?.speakerId;
  let speakerIdx = seats.findIndex((p) => p.id === speakerId);
  if (speakerIdx === -1) speakerIdx = 0;
  const order = [];
  for (let i = 1; i < seats.length; i += 1) {
    order.push(seats[(speakerIdx + i) % seats.length]);
  }
  order.push(seats[speakerIdx]);
  return order;
}

function strategyResponseOf(resolution, playerId) {
  return resolution?.responses?.[playerId] ?? resolution?.responses?.[String(playerId)];
}

function isStrategyResponseSettled(status) {
  return status === 'played' || status === 'passed';
}

/**
 * Imperial (8): Сыграно only in speaker-clockwise order (pass anytime).
 * Other strategy cards: any pending seat may mark Сыграно.
 */
export function canMarkStrategyPlayed(state, playerId) {
  const resolution = state?.round?.strategyResolution;
  if (!resolution?.active) return false;
  if (strategyResponseOf(resolution, playerId) !== 'pending') return false;
  // Twilight's Fall: no Imperial speaker-order gate.
  if (state?.meta?.module === 'twilight-fall' || resolution.cardId !== 8) return true;

  for (const seat of speakerClockwiseOrder(state)) {
    if (String(seat.id) === String(playerId)) return true;
    if (!isStrategyResponseSettled(strategyResponseOf(resolution, seat.id))) {
      return false;
    }
  }
  return false;
}

/** Seat whose Сыграно is currently allowed on Imperial (8), or null while discarding/blocked. */
export function nextImperialPlaySeatId(state) {
  const resolution = state?.round?.strategyResolution;
  if (!resolution?.active || resolution.cardId !== 8) return null;
  for (const seat of speakerClockwiseOrder(state)) {
    const status = strategyResponseOf(resolution, seat.id);
    if (isStrategyResponseSettled(status)) continue;
    if (status === 'pending') return seat.id;
    return null;
  }
  return null;
}

export function currentAgenda(state) {
  return state.politics.agendas[state.politics.currentAgendaIndex] || null;
}

/**
 * Agenda voting order: clockwise (or reverse) from the seat after the speaker,
 * with the speaker always last. Argent Flight (Zeal) always votes first.
 */
export function votingOrder(state) {
  const seats = activePlayers(state);
  if (seats.length === 0) return [];

  const speakerId = state.meta.speakerId;
  let speakerIdx = seats.findIndex(p => p.id === speakerId);
  if (speakerIdx === -1) speakerIdx = 0;

  const reversed = !!state.politics.voteReversed;
  const others = [];
  for (let i = 1; i < seats.length; i += 1) {
    const idx = reversed
      ? (speakerIdx - i + seats.length) % seats.length
      : (speakerIdx + i) % seats.length;
    others.push(seats[idx]);
  }
  let order = [...others, seats[speakerIdx]];

  // Zeal: Argent Flight always votes first (even when order is reversed).
  const argentIdx = order.findIndex(p => p.factionId === 'argent');
  if (argentIdx > 0) {
    const [argent] = order.splice(argentIdx, 1);
    order = [argent, ...order];
  }
  return order;
}

/** Extra votes Argent casts when they spend ≥1 influence on a choice (player count). */
export function argentFlightVoteBonus(state) {
  return activePlayers(state).length;
}

export function isArgentFlightPlayer(player) {
  return player?.factionId === 'argent';
}

/** XXCha Kingdom: +1 vote per planet exhausted while casting. */
export function isXxchaPlayer(player) {
  return player?.factionId === 'xxcha';
}

/**
 * Votes that count toward the outcome for a locked ballot.
 * oneVoteLaw: exactly 1 (no Argent Zeal / XXCha planets / influence spend).
 * Argent: spent amount + playerCount when amount ≥ 1 and not abstaining.
 * XXCha: spent influence + exhausted planets (each planet +1).
 */
export function effectiveVoteAmount(state, player, vote) {
  if (!vote || vote.choice === 'abstain') return 0;
  if (state?.politics?.oneVoteLaw) return 1;
  const spent = Number(vote.amount) || 0;
  const planets = Math.max(0, Number(vote.planets) || 0);
  if (isXxchaPlayer(player)) {
    const total = spent + planets;
    return total > 0 ? total : 0;
  }
  if (spent <= 0) return 0;
  if (isArgentFlightPlayer(player)) return spent + argentFlightVoteBonus(state);
  return spent;
}

/** First player in voting order who has not locked their vote on the current agenda. */
export function currentVoterId(state) {
  const agenda = currentAgenda(state);
  if (!agenda?.type) return null;
  const order = votingOrder(state);
  const pending = order.find(p => !agenda.locked?.[p.id]);
  return pending?.id ?? null;
}

export function allInfluenceLocked(state) {
  const seats = activePlayers(state);
  if (seats.length === 0) return false;
  const locked = state.politics.influenceLocked || {};
  return seats.every(p => !!locked[p.id]);
}

export function availableFactions(state, allFactions) {
  return allFactions.filter(faction => {
    if (faction.exp === 'base') return true;
    if (faction.exp === 'pok') return state.meta.usePok;
    if (faction.exp === 'te') return state.meta.useTe;
    return false;
  });
}

export function isFactionTaken(state, factionId, currentPlayerId) {
  return state.players.some(p => p.id !== currentPlayerId && p.factionId === factionId);
}

export function isColorTaken(state, colorHex, currentPlayerId) {
  return state.players.some(p => p.id !== currentPlayerId && p.color === colorHex);
}

export function startingTechDraft(state) {
  return state.startingTechDraft || {
    needed: false,
    active: false,
    responses: {},
  };
}

export function isStartingTechDraftNeeded(state) {
  const draft = startingTechDraft(state);
  return !!draft.needed && !draft.active;
}

export function isStartingTechDraftActive(state) {
  return !!startingTechDraft(state).active;
}

export function startingTechDraftResponseFor(state, playerId) {
  return startingTechDraft(state).responses?.[playerId] ?? null;
}
