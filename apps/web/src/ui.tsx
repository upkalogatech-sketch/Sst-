// Componentes de interface reutilizados pelas páginas.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, errorMessage } from './api';

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const reload = useCallback(() => {
    set((s) => ({ ...s, loading: true, error: undefined }));
    fn().then((data) => set({ data, loading: false }))
      .catch((e) => set({ loading: false, error: e instanceof ApiError && e.status === 403 ? 'Você não tem permissão para ver estes dados.' : errorMessage(e) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { ...state, reload };
}

export function Status({ loading, error, empty, emptyText, reload, children }:
  { loading: boolean; error?: string; empty?: boolean; emptyText?: string; reload: () => void; children: ReactNode }) {
  if (loading) return <div role="status" aria-label="Carregando"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>;
  if (error) return <div className="state error" role="alert">{error}<br /><button className="btn" onClick={reload}>Tentar novamente</button></div>;
  if (empty) return <div className="state">{emptyText ?? 'Nenhum registro encontrado.'}</div>;
  return <>{children}</>;
}

export function PageHead({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1 className="page">{title}</h1>{sub && <p className="sub">{sub}</p>}</div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return <section className="card"><div className="metric-label">{label}</div><div className="metric">{value}</div>{hint && <small className="metric-label">{hint}</small>}</section>;
}

export function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pager">
      <span>{total} registro(s) · página {page} de {pages}</span>
      <span style={{ display: 'flex', gap: 8 }}>
        <button className="btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</button>
        <button className="btn" disabled={page >= pages} onClick={() => onPage(page + 1)}>Próxima</button>
      </span>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  );
}

// Diálogo modal acessível (foco inicial, Esc fecha).
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal card" role="dialog" aria-modal="true" aria-labelledby="modal-title" ref={ref}>
        <div className="modal-head"><h2 id="modal-title">{title}</h2><button className="btn ghost" aria-label="Fechar" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

// Formulário com estado de envio e mensagem de erro do servidor.
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

export const FormError = ({ msg }: { msg: string }) => (msg ? <p className="form-error" role="alert">{msg}</p> : null);

// Captura de assinatura em canvas (mouse, toque ou caneta).
export function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [(e.clientX - r.left) * (ref.current!.width / r.width), (e.clientY - r.top) * (ref.current!.height / r.height)];
  };
  const down = (e: React.PointerEvent) => {
    drawing.current = true; ref.current!.setPointerCapture(e.pointerId);
    const c = ref.current!.getContext('2d')!; const [x, y] = pos(e);
    c.lineWidth = 2.5; c.lineCap = 'round'; c.strokeStyle = '#15233b'; c.beginPath(); c.moveTo(x, y);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const c = ref.current!.getContext('2d')!; const [x, y] = pos(e); c.lineTo(x, y); c.stroke(); dirty.current = true;
  };
  const up = () => { if (drawing.current && dirty.current) onChange(ref.current!.toDataURL('image/png')); drawing.current = false; };
  const clear = () => { ref.current!.getContext('2d')!.clearRect(0, 0, 600, 180); dirty.current = false; onChange(null); };
  return (
    <div>
      <canvas ref={ref} width={600} height={180} className="sigpad" aria-label="Área de assinatura do trabalhador"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
      <button type="button" className="btn ghost" onClick={clear}>Limpar assinatura</button>
    </div>
  );
}
