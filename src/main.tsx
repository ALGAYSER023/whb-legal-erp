import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import App from './App';
import { initConnection, isNativeApp } from './lib/connection';
import './styles.css';

const nativeApp = isNativeApp();

// تطبيق أندرويد يبدأ دائمًا من مسار الجوال
if (nativeApp && window.location.pathname === '/') {
  window.history.replaceState(null, '', '/mobile');
}

// داخل تطبيق Capacitor الأصول محلية أصلًا، ولا حاجة لـService Worker
if ('serviceWorker' in navigator && !nativeApp) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => undefined);
        reg.addEventListener('updatefound', () => {
          const next = reg.installing;
          if (!next) return;
          next.addEventListener('statechange', () => {
            if (next.state === 'installed' && navigator.serviceWorker.controller) {
              next.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(() => undefined);
  });
}

initConnection().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </React.StrictMode>
  );
});
