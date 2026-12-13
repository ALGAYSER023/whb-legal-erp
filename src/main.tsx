import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import { I18nProvider, bootstrapLanguage } from './lib/i18n';
import App from './App';
import { initConnection, isNativeApp } from './lib/connection';
import { installAccessLinkHandler } from './lib/api';
import { installLocalEngine } from './lib/local-engine/boot';
import { ensureAppMode } from './lib/app-mode';
import { startCloudSync } from './lib/cloud-sync';
import './styles.css';

bootstrapLanguage();
installAccessLinkHandler();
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
  /* الوضع يُثبَّت تلقائيًا قبل أول شاشة: مكتب مستقل أو عضو فريق بلا اختيار يدوي */
  ensureAppMode();
  installLocalEngine();
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BrowserRouter>
        <I18nProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </I18nProvider>
      </BrowserRouter>
    </React.StrictMode>
  );

  /* المزامنة لا تؤخر أول شاشة: تبدأ بعد 4 ثوانٍ وتفشل بهدوء بلا إنترنت. */
  window.setTimeout(() => void startCloudSync(), 4000);
});
