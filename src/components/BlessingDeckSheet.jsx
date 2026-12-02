import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { BLESSING_CARDS, blessingById } from '../twilightFall/blessings';

/** Host/player reference for the Fall edict (blessing) deck. */
export function BlessingDeckSheet({
  show,
  onClose,
  deck = [],
  discard = [],
  hand = [],
  chosenId = null,
}) {
  const [entered, setEntered] = useState(false);
  useEscapeKey(show && onClose);
  useBodyScrollLock(show);

  useEffect(() => {
    if (!show) {
      setEntered(false);
      return undefined;
    }
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, [show]);

  if (!show) return null;

  const deckIds = (deck || []).map(Number);
  const discardIds = (discard || []).map(Number);
  const handIds = (hand || []).map(Number);
  const last = chosenId != null ? blessingById(chosenId) : null;
  const inPlay = new Set([...handIds, ...discardIds]);

  return createPortal(
    <div
      className={`pol-overlay fixed inset-0 z-50 game-modal-overlay flex items-stretch md:items-center justify-center md:p-4 modal-overlay ${entered ? 'is-open' : ''}`}
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="blessing-deck-title"
        className={`pol-shell relative w-full max-md:h-full md:w-full md:max-w-2xl md:h-auto md:max-h-[min(90vh,820px)] flex flex-col overflow-hidden ${entered ? 'is-open' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="pol-shell-head">
          <div className="pol-shell-head-main">
            <span className="pol-shell-mark" aria-hidden="true">
              <i className="fa-solid fa-scroll" />
            </span>
            <div>
              <h2 id="blessing-deck-title" className="pol-shell-title">Колода благословения</h2>
              <p className="pol-shell-sub">
                Эдикты · в колоде {deckIds.length}
                {handIds.length ? ` · тянут ${handIds.length}` : ''}
                {discardIds.length ? ` · вне колоды ${discardIds.length}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="pol-icon-btn pol-icon-btn--corner"
            onClick={onClose}
            aria-label="Закрыть"
            title="Закрыть"
          >
            <i className="fa-solid fa-xmark text-base" aria-hidden="true" />
          </button>
        </header>

        <div className="pol-shell-body modal-scroll space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-amber-700/40 bg-slate-950/60 px-3 py-3 text-center">
              <div className="text-[0.65rem] uppercase tracking-wider text-amber-300/80 font-bold">Колода</div>
              <div className="text-2xl font-bold text-amber-200 tabular-nums">{deckIds.length}</div>
            </div>
            <div className="rounded-xl border border-violet-600/40 bg-slate-950/60 px-3 py-3 text-center">
              <div className="text-[0.65rem] uppercase tracking-wider text-violet-300/80 font-bold">Рука</div>
              <div className="text-2xl font-bold text-violet-200 tabular-nums">{handIds.length}</div>
            </div>
            <div className="rounded-xl border border-slate-600/50 bg-slate-950/60 px-3 py-3 text-center">
              <div className="text-[0.65rem] uppercase tracking-wider text-slate-400 font-bold">Вне колоды</div>
              <div className="text-2xl font-bold text-slate-200 tabular-nums">{discardIds.length}</div>
            </div>
          </div>

          {last ? (
            <section className="rounded-xl border border-emerald-600/40 bg-emerald-950/25 px-3 py-3">
              <div className="text-[0.65rem] uppercase tracking-wider text-emerald-300/90 font-bold mb-1">
                Последний выбор
              </div>
              <div className="font-bold text-emerald-100">{last.title}</div>
              <p className="text-sm text-slate-300 mt-1 leading-snug">{last.effect}</p>
            </section>
          ) : null}

          {discardIds.length > 0 ? (
            <section>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                Активные / вне колоды
              </h3>
              <ul className="space-y-2">
                {discardIds.map((id) => {
                  const card = blessingById(id);
                  if (!card) return null;
                  return (
                    <li
                      key={`out-${id}`}
                      className="rounded-xl border border-rose-700/40 bg-rose-950/20 px-3 py-2.5"
                    >
                      <div className="font-bold text-rose-100">{card.title}</div>
                      <p className="text-sm text-slate-300 mt-1 leading-snug">{card.effect}</p>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
              Все эдикты
            </h3>
            <ul className="space-y-2">
              {BLESSING_CARDS.map((card) => {
                const status = handIds.includes(card.id)
                  ? 'в руке'
                  : discardIds.includes(card.id)
                    ? 'вне колоды'
                    : 'в колоде';
                const muted = inPlay.has(card.id);
                return (
                  <li
                    key={card.id}
                    className={`rounded-xl border px-3 py-2.5 ${
                      muted
                        ? 'border-violet-600/35 bg-violet-950/20'
                        : 'border-slate-700/60 bg-slate-950/50'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="font-bold text-slate-100">
                        {card.title}
                        <span className="ml-2 text-[0.65rem] font-semibold uppercase tracking-wider text-slate-500">
                          {card.titleEn}
                        </span>
                      </div>
                      <span className="text-[0.65rem] font-bold uppercase tracking-wider text-slate-400 flex-none">
                        {status}
                      </span>
                    </div>
                    <p className="text-sm text-slate-300 mt-1 leading-snug">{card.effect}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
