import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  /** Zet op null om enkel een bevestigknop te tonen (mededeling). */
  cancelLabel?: string | null;
  danger?: boolean;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<{ options: ConfirmOptions; resolve: (value: boolean) => void } | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => new Promise<boolean>((resolve) => {
    // Een tweede vraag vervangt de eerste: die eerste telt als geannuleerd.
    setRequest((current) => {
      current?.resolve(false);
      return { options, resolve };
    });
  }), []);

  const close = (value: boolean) => {
    setRequest((current) => {
      current?.resolve(value);
      return null;
    });
  };

  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [request]);

  const value = useMemo(() => confirm, [confirm]);

  return <ConfirmContext.Provider value={value}>
    {children}
    {request && <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(false); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <h2 id="dialog-title">{request.options.title}</h2>
        {request.options.body && <p className="dialog-body">{request.options.body}</p>}
        <div className="dialog-actions">
          {request.options.cancelLabel !== null && <button className="btn btn-secondary" onClick={() => close(false)}>{request.options.cancelLabel ?? 'Annuleren'}</button>}
          <button className={`btn ${request.options.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => close(true)} autoFocus>{request.options.confirmLabel ?? 'Doorgaan'}</button>
        </div>
      </div>
    </div>}
  </ConfirmContext.Provider>;
}

export function useConfirm(): ConfirmFn {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error('useConfirm moet binnen ConfirmProvider gebruikt worden.');
  return context;
}
