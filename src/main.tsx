import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmProvider } from './components/ConfirmDialog';
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root-element niet gevonden.');

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary><ConfirmProvider><App /></ConfirmProvider></ErrorBoundary>
  </StrictMode>,
);
