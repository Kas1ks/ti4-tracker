import { useEffect, useState } from 'react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { blessingById } from '../twilightFall/blessings';
import { playerIdentity } from '../twilightFall/playerIdentity';
import { ForetellPeek } from './ForetellPeek';

const EDICT_ICONS = {
  arbitrate: 'fa-scale-balanced',
  arise: 'fa-arrow-up',
  artifice: 'fa-gem',
  bless: 'fa-hands-praying',
  censure: 'fa-ban',
  convene: 'fa-users',
  execute: 'fa-skull',
  foretell: 'fa-eye',
  legacy_of_ixth: 'fa-dice',
  splice: 'fa-link',
};

function EdictFace({ card, featured = false, disabled = false, selected = false, onClick = null }) {
  const icon = EDICT_ICONS[card.key] || 'fa-scroll';
  return (
    <button
      type="button"
      disabled={disabled || !onClick}
      className={[
        'edict-card',
        featured ? 'is-featured' : '',
        selected ? 'is-selected' : '',
        card.lasting ? 'is-lasting' : '',
        disabled || !onClick ? 'is-static' : '',
      ].filter(Boolean).join(' ')}
      onClick={() => onClick?.(card.id)}
    >
      <span className="edict-card-crest" aria-hidden="true">
        <i className={`fa-solid ${icon}`} />
      </span>
      <span className="edict-card-kicker">{card.titleEn}</span>
      <span className="edict-card-title">{card.title}</span>
      <span className="edict-card-rule">{card.effect}</span>
      <span className="edict-card-foot">
        {card.lasting ? 'До конца статуса' : 'Эдикт'}
      </span>
      {selected ? (
        <span className="edict-card-check" aria-hidden="true">
          <i className="fa-solid fa-check" />
        </span>
      ) : null}
    </button>
  );
}

function HiddenSlot({ index }) {
  return (
    <div className="edict-card edict-card--back" aria-hidden="true">
      <span className="edict-card-crest">
        <i className="fa-solid fa-scroll" />
      </span>
      <span className="edict-card-kicker">Скрыто</span>
      <span className="edict-card-title">Эдикт {index + 1}</span>
      <span className="edict-card-foot">Благословение</span>
    </div>
  );
}

export function BlessingModal({
  show = false,
  reveal = false,
  minimized = false,
  tyrant = null,
  hand = [],
  handCount = 0,
  chosenId = null,
  awaitingTarget = false,
  awaitingPeek = false,
  objectives = [],
  players = [],
  censureTarget = null,
  canPick = false,
  canDismissReveal = false,
  canMinimize = false,
  onPick,
  onAssignTarget,
  onFinishPeek,
  onDismissReveal,
  onMinimize,
}) {
  const wantOpen = !!(show || reveal) && !minimized;
  const EXIT_MS = 420;
  const [mounted, setMounted] = useState(wantOpen);
  const [entered, setEntered] = useState(false);
  const [pendingId, setPendingId] = useState(null);

  useEscapeKey(wantOpen && canMinimize ? onMinimize : null, wantOpen && canMinimize);
  useBodyScrollLock(wantOpen);

  const handKey = Array.isArray(hand) ? hand.join(',') : '';

  useEffect(() => {
    if (!(show || reveal)) setPendingId(null);
  }, [show, reveal]);

  useEffect(() => {
    setPendingId(null);
  }, [handKey]);

  useEffect(() => {
    if (wantOpen) {
      setMounted(true);
      setEntered(false);
      const frame = requestAnimationFrame(() => {
        requestAnimationFrame(() => setEntered(true));
      });
      return () => cancelAnimationFrame(frame);
    }
    setEntered(false);
    const t = window.setTimeout(() => setMounted(false), EXIT_MS);
    return () => window.clearTimeout(t);
  }, [wantOpen]);

  if (!mounted || !wantOpen) return null;

  const identity = playerIdentity(tyrant);
  const cards = (hand || []).map((id) => blessingById(id)).filter(Boolean);
  const chosen = chosenId != null ? blessingById(chosenId) : null;
  const hiddenSlots = Math.max(handCount || 0, cards.length ? 0 : 3);
  const isPick = !!show && !reveal;
  const showFaces = isPick && canPick && cards.length > 0;

  return (
    <div
      className={`spk-overlay fixed inset-0 z-[57] game-modal-overlay flex items-stretch md:items-center justify-center md:p-4 modal-overlay ${entered ? 'is-open' : ''}`}
      role="presentation"
      style={entered ? undefined : { pointerEvents: 'none' }}
      onClick={canMinimize ? onMinimize : undefined}
    >
      <div
        className={`game-hud-chassis spk-shell relative w-full max-md:h-full md:w-[min(920px,96vw)] md:max-w-[min(920px,96vw)] md:h-auto md:max-h-[min(92vh,900px)] flex flex-col md:overflow-hidden ${entered ? 'is-open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="blessing-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="spk-shell-head flex-shrink-0">
          <div className="min-w-0">
            <h2 id="blessing-title" className="game-modal-title spk-shell-title">
              {awaitingPeek ? 'Предсказать' : awaitingTarget ? 'Порицание' : reveal ? 'Эдикт выбран' : 'Благословение'}
            </h2>
            <p className="spk-shell-sub">
              {awaitingPeek
                ? (canPick
                  ? 'Нераскрытые цели в порядке открытия. Лица видите только вы.'
                  : `Тиран ${tyrant?.name || ''} смотрит нераскрытые цели.`)
                : awaitingTarget
                ? (canPick
                  ? 'Выберите игрока: ему запрещены сделки до конца следующей фазы статуса.'
                  : `Тиран ${tyrant?.name || ''} выбирает, кому запретить сделки.`)
                : reveal
                  ? (
                    <>
                      Тиран{' '}
                      <span className="spk-shell-em">{tyrant?.name || '—'}</span>
                      {' '}выбрал эдикт
                      {censureTarget?.name ? (
                        <>
                          {' · '}
                          запрет:{' '}
                          <span className="spk-shell-em">{censureTarget.name}</span>
                        </>
                      ) : null}
                    </>
                  )
                  : canPick
                    ? (
                      <>
                        Тиран{' '}
                        <span className="spk-shell-em">{tyrant?.name || '—'}</span>
                        {' '}— выберите 1 из 3
                      </>
                    )
                    : `Тиран выбирает эдикт${tyrant?.name ? `: ${tyrant.name}` : ''}`}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="spk-shell-badge" title="Тиран">
              {identity.iconUrl ? (
                <img src={identity.iconUrl} alt="" style={{ width: '1.4rem', height: '1.4rem' }} />
              ) : (
                <i className="fa-solid fa-scroll" aria-hidden="true" />
              )}
              <span>Эдикт</span>
            </div>
            {canMinimize && onMinimize ? (
              <button
                type="button"
                className="spk-shell-minimize"
                aria-label="Свернуть"
                title="Свернуть"
                onClick={onMinimize}
              >
                <i className="fa-solid fa-window-minimize" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </header>

        <div className="spk-shell-body">
          {awaitingPeek && canPick ? (
            <ForetellPeek objectives={objectives} onClose={() => onFinishPeek?.()} />
          ) : awaitingPeek ? (
            <p className="tf-muted" style={{ textAlign: 'center', margin: '1.5rem 0' }}>
              Тиран смотрит до трёх нераскрытых целей. Лица карт видит только он.
            </p>
          ) : awaitingTarget && canPick ? (
            <div className="blessing-pick">
              {chosen ? <EdictFace card={chosen} featured disabled /> : null}
              <ul className="spk-seat-grid blessing-pick-cards">
                {(players || []).filter((player) => !player.eliminated).map((player) => {
                  const seat = playerIdentity(player);
                  return (
                    <li key={player.id}>
                      <button
                        type="button"
                        className="spk-seat"
                        style={{ '--seat-color': player.color || '#64748b' }}
                        onClick={() => onAssignTarget?.(player.id)}
                      >
                        <span className="spk-seat-avatar" style={{ borderColor: player.color || '#64748b' }}>
                          {seat.iconUrl ? (
                            <img src={seat.iconUrl} alt="" />
                          ) : (
                            <span className="spk-seat-dot" style={{ backgroundColor: player.color || '#64748b' }} />
                          )}
                        </span>
                        <span className="spk-seat-meta">
                          <span className="spk-seat-name truncate">{player.name}</span>
                        </span>
                        <span className="spk-seat-cta" aria-hidden="true">
                          <i className="fa-solid fa-ban" />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : awaitingTarget ? (
            <p className="tf-muted" style={{ textAlign: 'center', margin: '1.5rem 0' }}>
              Тиран указывает игрока. Карта откроется вместе с именем.
            </p>
          ) : reveal && chosen ? (
            <div className="edict-reveal">
              <EdictFace card={chosen} featured disabled />
              {censureTarget?.name ? (
                <p className="edict-censure-note">
                  <i className="fa-solid fa-ban" aria-hidden="true" />
                  {' '}
                  {censureTarget.name} не может заключать сделки до конца следующей фазы статуса.
                </p>
              ) : null}
              {canDismissReveal ? (
                <button
                  type="button"
                  className="game-btn-primary"
                  style={{ width: '100%', marginTop: '1rem' }}
                  onClick={() => onDismissReveal?.()}
                >
                  Продолжить
                </button>
              ) : (
                <p className="tf-muted" style={{ textAlign: 'center', marginTop: '1rem' }}>
                  Ждём подтверждения хоста…
                </p>
              )}
            </div>
          ) : showFaces ? (
            <div className="blessing-pick">
              <ul
                className="spk-seat-grid blessing-pick-cards"
                style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))' }}
              >
                {cards.map((card) => (
                  <li key={card.id}>
                    <EdictFace
                      card={card}
                      selected={pendingId === card.id}
                      onClick={(id) => setPendingId(id)}
                    />
                  </li>
                ))}
              </ul>
              <div className="blessing-pick-actions">
                <button
                  type="button"
                  className="game-btn-ghost"
                  disabled={pendingId == null}
                  onClick={() => setPendingId(null)}
                >
                  Сбросить
                </button>
                <button
                  type="button"
                  className="game-btn-primary"
                  disabled={pendingId == null}
                  onClick={() => {
                    if (pendingId == null) return;
                    onPick?.(pendingId);
                    setPendingId(null);
                  }}
                >
                  Подтвердить
                </button>
              </div>
            </div>
          ) : (
            <div>
              <ul
                className="spk-seat-grid"
                style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(9rem, 1fr))' }}
              >
                {Array.from({ length: hiddenSlots }, (_, index) => (
                  <li key={`hidden-${index}`}>
                    <HiddenSlot index={index} />
                  </li>
                ))}
              </ul>
              <p className="tf-muted" style={{ textAlign: 'center', marginTop: '1rem' }}>
                Карты скрыты — результат появится после выбора тирана.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
