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
        const drafts = await fetchMiltyHistory();
        if (cancelled) return;
        setEntries(Array.isArray(drafts) ? drafts : []);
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
            <h1 className="hub-stage-title">История драфтов</h1>
            <p className="hub-stage-lead">
              Общий список. Любой может открыть драфт и посмотреть карту, выбор и лог.
            </p>
          </header>

          {status === 'loading' ? (
            <p className="hub-stage-msg">Загрузка…</p>
          ) : status === 'error' ? (
            <p className="hub-stage-msg is-error">Не удалось загрузить историю.</p>
          ) : entries.length === 0 ? (
            <p className="hub-stage-msg">
              Пока пусто. История появится, когда кто-нибудь создаст драфт.
            </p>
          ) : (
            <ul className="milty-history__list">
              {entries.map((entry) => {
                const title = entry.gameName || `Драфт ${entry.id}`;
                const names = (entry.playerNames || []).join(', ');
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
                          {formatWhen(entry.updatedAt)}
                          {names ? ` · ${names}` : ''}
                        </span>
                      </span>
                      <span className={`milty-history__badge${entry.done ? ' is-done' : ''}`}>
                        {entry.done ? 'Завершён' : 'Идёт'}
                      </span>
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
