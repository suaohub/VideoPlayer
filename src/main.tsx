import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AppFeedbackProvider } from './components/AppFeedback';
import { ErrorBoundary } from './components/ErrorBoundary';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary scope="app" title="MediaNest 界面发生意外错误">
      <AppFeedbackProvider>
        <App />
      </AppFeedbackProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
