import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { Users } from 'lucide-react';
import { Plus } from 'lucide-react';

export function LoadingScreen({ label }: { label: string }) {
  return <div className="auth-screen"><div className="auth-card loading-card"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><RefreshCw className="spin" size={24} /><h2>{label}</h2></div></div>;
}

export function AnonymousAuthScreen(props: { error: string; onRetry: () => void }) {
  return <div className="auth-screen"><div className="auth-card loading-card">
    <div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div>
    {props.error && <div className="form-error">{props.error}</div>}
    <button className="btn btn-primary btn-wide" onClick={props.onRetry}><ShieldCheck size={16} /> Opnieuw</button>
  </div></div>;
}

export function EmptyState({ icon: Icon, title, text, action, onClick }: { icon: typeof Users; title: string; text?: string; action?: string; onClick?: () => void }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={22} /></div><strong>{title}</strong>{text && <p>{text}</p>}{action && onClick && <button className="btn btn-secondary" onClick={onClick}><Plus size={15} />{action}</button>}</div>;
}
