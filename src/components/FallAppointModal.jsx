import { useEffect, useState } from 'react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { playerIdentity } from '../twilightFall/playerIdentity';

function sameId(a, b) {
  return a != null && b != null && Number(a) === Number(b);
}

function SeatButton({
  player,
  selected = false,
  disabled = false,
  tags = [],
  onClick,
}) {
  const identity = playerIdentity(player);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`spk-seat ${selected ? 'is-current' : ''} ${disabled ? 'is-readonly' : ''}`}
      style={{ '--seat-color': player.color || '#64748b' }}
    >
      <span className="spk-seat-avatar" style={{ borderColor: player.color || '#64748b' }}>
        {identity.iconUrl ? (
          <img src={identity.iconUrl} alt="" />
        ) : (
          <span className="spk-seat-dot" style={{ backgroundColor: player.color || '#64748b' }} />
        )}
      </span>
      <span className="spk-seat-meta">
        <span className="spk-seat-name truncate">{player.name}</span>
        {tags.length ? (
          <span className="spk-seat-tags">
            {tags.map((tag) => (
              <span key={tag.label} className={`spk-tag${tag.kind ? ` ${tag.kind}` : ''}`}>
                {tag.label}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      {!disabled ? (
        <span className="spk-seat-cta" aria-hidden="true">
          <i className="fa-solid fa-chevron-right" />
        </span>
      ) : null}
    </button>
  );
}

export function FallAppointModal({
  show,
  minimized = false,
  activePlayer,
  activePlayers = [],
  speakerId = null,
  tyrantId = null,
  onConfirm,
  onMinimize,
  readOnly = false,
}) {
  const wantOpen = !!(show && !minimized && activePlayer);
  const EXIT_MS = 420;
  const [mounted, setMounted] = useState(wantOpen);
  const [entered, setEntered] = useState(false);
  const [step, setStep] = useState('speaker');
  const [speakerPick, setSpeakerPick] = useState(null);

  useEscapeKey(wantOpen ? onMinimize : null, wantOpen);
  useBodyScrollLock(wantOpen);

  // Fresh open of the appoint flow — not restore from minimize.
  useEffect(() => {
    if (!show) {
      setStep('speaker');
      setSpeakerPick(null);
      return undefined;
    }
    setStep('speaker');
    setSpeakerPick(null);
    return undefined;
  }, [show, activePlayer?.id]);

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

  if (!mounted || !activePlayer || !wantOpen) return null;

  const seats = (activePlayers || []).filter((player) => !player.eliminated);
  const speakerName = seats.find((player) => sameId(player.id, speakerPick))?.name;
  const isSpeakerStep = step === 'speaker';

  const chooseSpeaker = (playerId) => {
    if (readOnly || sameId(playerId, speakerId)) return;
    setSpeakerPick(playerId);
    setStep('tyrant');
  };

  const chooseTyrant = (playerId) => {
    if (readOnly || !Number.isFinite(Number(speakerPick))) return;
    if (sameId(playerId, speakerPick) || sameId(playerId, tyrantId)) return;
    onConfirm?.({ speakerId: speakerPick, tyrantId: playerId });
  };

  return (
    <div
      className={`spk-overlay fixed inset-0 z-[57] game-modal-overlay flex items-stretch md:items-center justify-center md:p-4 modal-overlay ${entered ? 'is-open' : ''}`}
      role="presentation"
      style={entered ? undefined : { pointerEvents: 'none' }}
      onClick={onMinimize}
    >
      <div
        className={`game-hud-chassis spk-shell relative w-full max-md:h-full md:w-[min(920px,96vw)] md:max-w-[min(920px,96vw)] md:h-auto md:max-h-[min(92vh,900px)] flex flex-col md:overflow-hidden ${entered ? 'is-open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fall-appoint-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="spk-shell-head flex-shrink-0">
          <div className="min-w-0">
            <h2 id="fall-appoint-title" className="game-modal-title spk-shell-title">
              {isSpeakerStep ? 'Выбор спикера' : 'Выбор тирана'}
            </h2>
            <p className="spk-shell-sub truncate">
              3. Тираннус
              {' · '}
              {readOnly
                ? 'Ожидание выбора…'
                : (
                  <>
                    Выбирает{' '}
                    <span className="spk-shell-em">{activePlayer.name}</span>
                    {!isSpeakerStep && speakerName ? (
                      <>
                        {' · '}
                        спикер:{' '}
                        <span className="spk-shell-em">{speakerName}</span>
                      </>
                    ) : null}
                  </>
                )}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="spk-shell-badge" title="Тираннус">
              <i className={`fa-solid ${isSpeakerStep ? 'fa-gavel' : 'fa-crown'}`} aria-hidden="true" />
              <span>{isSpeakerStep ? '1 / 2' : '2 / 2'}</span>
            </div>
            {onMinimize ? (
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
          {isSpeakerStep ? (
            <section className="spk-col-seats" aria-label="Спикер">
              <header className="spk-col-head">Кто станет спикером? Нельзя выбрать текущего.</header>
              <ul className="spk-seat-grid">
                {seats.map((player) => {
                  const isCurrent = sameId(player.id, speakerId);
                  const tags = [];
                  if (isCurrent) tags.push({ label: 'Текущий спикер', kind: 'is-speaker' });
                  return (
                    <li key={`spk-${player.id}`}>
                      <SeatButton
                        player={player}
                        disabled={readOnly || isCurrent}
                        tags={tags}
                        onClick={() => chooseSpeaker(player.id)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : (
            <section className="spk-col-seats" aria-label="Тиран">
              <header className="spk-col-head">
                Кто станет тираном? Нельзя выбрать нового спикера и текущего тирана.
              </header>
              {!readOnly ? (
                <button
                  type="button"
                  className="hub-back"
                  style={{ marginBottom: '0.75rem', alignSelf: 'flex-start' }}
                  onClick={() => setStep('speaker')}
                >
                  <i className="fa-solid fa-arrow-left" aria-hidden="true" />
                  Назад к спикеру
                </button>
              ) : null}
              <ul className="spk-seat-grid">
                {seats.map((player) => {
                  const isNewSpeaker = sameId(player.id, speakerPick);
                  const isCurrentTyrant = sameId(player.id, tyrantId);
                  const blocked = isNewSpeaker || isCurrentTyrant;
                  const tags = [];
                  if (isNewSpeaker) tags.push({ label: 'Новый спикер', kind: 'is-speaker' });
                  if (isCurrentTyrant) tags.push({ label: 'Текущий тиран', kind: 'is-tyrant' });
                  return (
                    <li key={`tyr-${player.id}`}>
                      <SeatButton
                        player={player}
                        disabled={readOnly || blocked}
                        tags={tags}
                        onClick={() => chooseTyrant(player.id)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
