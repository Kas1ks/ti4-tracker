import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { fetchMiltyHistory } from '../sync/miltyApi.js';
import { HubCosmosBackdrop } from './HubCosmosBackdrop';

function formatWhen(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function MiltyHistoryPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const backToDraftId = location.state?.backToDraftId
    ? String(location.state.backToDraftId).toUpperCase()
    : null;
  const [entries, setEntries] = useState([]);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchMiltyHistory();
        if (cancelled) return;
        const list = Array.isArray(data?.archive)
          ? data.archive
          : (Array.isArray(data?.drafts) ? data.drafts : []);
        setEntries(list);
        setStatus('ready');
      } catch {
        if (cancelled) return;
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openDraft = (entry) => {
    navigate(`/milty/${encodeURIComponent(entry.id)}`);
  };

  const goBack = () => {
    if (backToDraftId) {
      navigate(`/milty/${encodeURIComponent(backToDraftId)}`);
      return;
    }
    navigate('/milty');
  };

  return (
    <div className="hub-shell hub-shell--column">
      <HubCosmosBackdrop />
      <div className="hub-main hub-main--focus">
        <div className="hub-stage hub-stage--lg">
          <button type="button" className="hub-back" onClick={goBack}>
            <i className="fa-solid fa-arrow-left" aria-hidden="true" />
            {backToDraftId ? 'К драфту' : 'Назад'}
          </button>

          <header className="hub-stage-head">
            <h1 className="hub-stage-title">Архив драфтов</h1>
            <p className="hub-stage-lead">
              Только завершённые драфты. Карта, выбор и лог доступны всем. Активные — только в админке.
            </p>
          </header>

          {status === 'loading' ? (
            <p className="hub-stage-msg">Загрузка…</p>
          ) : status === 'error' ? (
            <p className="hub-stage-msg is-error">Не удалось загрузить архив.</p>
          ) : entries.length === 0 ? (
            <p className="hub-stage-msg">
              Архив пуст. Здесь появятся завершённые драфты.
            </p>
          ) : (
            <ul className="milty-history__list">
              {entries.map((entry) => {
                const title = entry.gameName || `Драфт ${entry.id}`;
                const names = (entry.playerNames || []).join(', ');
                const seats = entry.playersTotal != null
                  ? `${entry.claimedCount ?? 0}/${entry.playersTotal} мест`
                  : null;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      className="milty-history__open"
                      onClick={() => openDraft(entry)}
                    >
                      <span className="milty-history__main">
                        <span className="milty-history__title">{title}</span>
                        <span className="milty-history__meta">
                          <span className="milty-history__code">{entry.id}</span>
                          {formatWhen(entry.updatedAt)
                            ? ` · ${formatWhen(entry.updatedAt)}`
                            : ''}
                          {seats ? ` · ${seats}` : ''}
                          {names ? ` · ${names}` : ''}
                        </span>
                      </span>
                      <span className="milty-history__badge is-done">Завершён</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
