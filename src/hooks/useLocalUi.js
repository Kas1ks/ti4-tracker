import { useState } from 'react';

/** Process modals that should not stack expanded at once.
 *  Expedition is intentionally excluded — it stays open on the main screen
 *  unless the user minimizes it manually.
 */
export const BLOCKING_MODAL_IDS = [
  'draft',
  'politics',
  'combat',
  'statusPhase',
  'objectiveScoring',
  'strategyResolution',
  'politicsPeek',
  'imperialClaim',
  'techResearch',
  'startingTechDraft',
  'startingTechPlayer',
  'secretDraft',
  'secretDraftHost',
  'fallAppoint',
  'blessing',
];

/** Ephemeral UI that never syncs to other devices. */
export function useLocalUi() {
  const [showEndGameModal, setShowEndGameModal] = useState(false);
  const [showGameSummaryModal, setShowGameSummaryModal] = useState(false);
  const [showCombatModal, setShowCombatModal] = useState(false);
  const [showSpeakerSelectionModal, setShowSpeakerSelectionModal] = useState(false);
  const [showFallAppointModal, setShowFallAppointModal] = useState(false);
  const [showProductionCalculator, setShowProductionCalculator] = useState(false);
  const [showEventLog, setShowEventLog] = useState(false);
  const [showExpeditionModal, setShowExpeditionModal] = useState(false);
  const [showTechModal, setShowTechModal] = useState(false);
  const [techViewPlayerId, setTechViewPlayerId] = useState(null);
  const [minimizedModals, setMinimizedModals] = useState({});
  const [combatOpponentId, setCombatOpponentId] = useState(null);
  const [combatHits, setCombatHits] = useState({ attacker: 0, defender: 0 });
  const [combatRound, setCombatRound] = useState(1);
  const [totalCombatDamage, setTotalCombatDamage] = useState({ attacker: 0, defender: 0 });
  const [expandedObjectives, setExpandedObjectives] = useState({});

  const toggleMinimize = (modalName) => {
    setMinimizedModals(prev => ({ ...prev, [modalName]: !prev[modalName] }));
  };

  const ensureMinimized = (modalName) => {
    setMinimizedModals(prev => (prev[modalName] ? prev : { ...prev, [modalName]: true }));
  };

  const ensureExpanded = (modalName) => {
    setMinimizedModals(prev => (prev[modalName] ? { ...prev, [modalName]: false } : prev));
  };

  /** Expand one blocking modal; dock the rest so only one process fills the screen.
   *  Pass null to only dock blockers (e.g. when opening the persistent expedition dock). */
  const focusBlockingModal = (modalName) => {
    setMinimizedModals((prev) => {
      const next = { ...prev };
      for (const id of BLOCKING_MODAL_IDS) {
        if (modalName && id === modalName) next[id] = false;
        else next[id] = true;
      }
      return next;
    });
  };

  const toggleExpand = (id) => {
    setExpandedObjectives(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const openCombatModal = () => {
    setCombatOpponentId(null);
    setCombatRound(1);
    setTotalCombatDamage({ attacker: 0, defender: 0 });
    setCombatHits({ attacker: 0, defender: 0 });
    setShowCombatModal(true);
    // Expand combat and dock other blocking modals (previously minimized → looked like a no-op).
    setMinimizedModals((prev) => {
      const next = { ...prev, combat: false };
      for (const id of BLOCKING_MODAL_IDS) {
        if (id !== 'combat') next[id] = true;
      }
      return next;
    });
  };

  const closeEndGameUi = () => {
    setShowEndGameModal(false);
    setShowGameSummaryModal(false);
  };

  return {
    showEndGameModal, setShowEndGameModal,
    showGameSummaryModal, setShowGameSummaryModal,
    showCombatModal, setShowCombatModal,
    showSpeakerSelectionModal, setShowSpeakerSelectionModal,
    showFallAppointModal, setShowFallAppointModal,
    showProductionCalculator, setShowProductionCalculator,
    showEventLog, setShowEventLog,
    showExpeditionModal, setShowExpeditionModal,
    showTechModal, setShowTechModal,
    techViewPlayerId, setTechViewPlayerId,
    minimizedModals, toggleMinimize, ensureMinimized, ensureExpanded, focusBlockingModal,
    combatOpponentId, setCombatOpponentId,
    combatHits, setCombatHits,
    combatRound, setCombatRound,
    totalCombatDamage, setTotalCombatDamage,
    expandedObjectives, toggleExpand,
    openCombatModal,
    closeEndGameUi,
  };
}
