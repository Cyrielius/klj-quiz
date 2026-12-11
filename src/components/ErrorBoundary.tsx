import { Component, type ReactNode } from 'react';

interface Props { children: ReactNode }

interface State { error: Error | null }

/** Vangt een onverwachte fout op zodat het scherm nooit helemaal leeg wordt. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <main className="fatal-screen">
      <div className="fatal-card">
        <strong>Er ging iets mis</strong>
        <p>Herlaad de pagina. Je quizgegevens blijven bewaard.</p>
        <code>{this.state.error.message}</code>
        <button className="fatal-retry" onClick={() => window.location.reload()}>Herladen</button>
      </div>
    </main>;
  }
}
