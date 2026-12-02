import { useState } from 'react';
import objStage1Bg from '../assets/objectives/stage1-bg.jpg';
import objStage2Bg from '../assets/objectives/stage2-bg.jpg';

const STAGE_BG = { 1: objStage1Bg, 2: objStage2Bg };
const PEEK_LIMIT = 3;

/**
 * Tyrant looks at up to 3 upcoming public objectives.
 * Cards start face-down in reveal order; the chosen ones flip after confirm.
 */
export function ForetellPeek({ objectives = [], onClose }) {
  const [picked, setPicked] = useState([]);
  const [flipped, setFlipped] = useState(false);
  const queue = Array.isArray(objectives) ? objectives : [];

  const toggle = (id) => {
    if (flipped) return;
    setPicked((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= PEEK_LIMIT) return current;
      return [...current, id];
    });
  };

  if (!queue.length) {
    return (
      <div className="foretell-peek">
        <p className="tf-muted" style={{ textAlign: 'center' }}>
          Нераскрытых публичных целей больше нет.
        </p>
        <button type="button" className="game-btn-primary" style={{ width: '100%' }} onClick={() => onClose?.()}>
          Закрыть
        </button>
      </div>
    );
  }

  return (
    <div className="foretell-peek">
      <p className="foretell-lead">
        {flipped
          ? 'Выбранные цели. Закройте, когда посмотрите.'
          : `Рубашкой вверх — в порядке открытия. Можно выбрать до ${PEEK_LIMIT}.`}
      </p>
      <ul className="foretell-grid">
        {queue.map((objective, index) => {
          const stage = Number(objective.stage) === 2 ? 2 : 1;
          const selected = picked.includes(objective.id);
          const faceUp = flipped && selected;
          return (
            <li key={objective.id}>
              <button
                type="button"
                className={`foretell-card is-stage${stage}${selected ? ' is-picked' : ''}${faceUp ? ' is-face' : ''}`}
                style={{ '--foretell-bg': `url(${STAGE_BG[stage]})` }}
                disabled={flipped || (!selected && picked.length >= PEEK_LIMIT)}
                aria-pressed={selected}
                aria-label={
                  faceUp
                    ? `${objective.title}. ${objective.desc}`
                    : `Цель ${index + 1}, ступень ${stage === 1 ? 'I' : 'II'}, рубашкой вверх`
                }
                onClick={() => toggle(objective.id)}
              >
                <span className="foretell-order">{index + 1}</span>
                {faceUp ? (
                  <>
                    <span className="foretell-stage">{stage === 1 ? 'Ступень I' : 'Ступень II'}</span>
                    <span className="foretell-title">{objective.title}</span>
                    <span className="foretell-desc">{objective.desc}</span>
                    <span className="foretell-points">{objective.points} ПО</span>
                  </>
                ) : (
                  <span className="foretell-back">
                    <i className="fa-solid fa-eye-slash" aria-hidden="true" />
                    <span>{stage === 1 ? 'I' : 'II'}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="foretell-actions">
        {flipped ? (
          <button type="button" className="game-btn-primary" onClick={() => onClose?.()}>
            Закрыть
          </button>
        ) : picked.length === 0 ? (
          <button type="button" className="game-btn-ghost" onClick={() => onClose?.()}>
            Закрыть без просмотра
          </button>
        ) : (
          <button type="button" className="game-btn-primary" onClick={() => setFlipped(true)}>
            {`Подтвердить · ${picked.length}/${PEEK_LIMIT}`}
          </button>
        )}
      </div>
    </div>
  );
}
