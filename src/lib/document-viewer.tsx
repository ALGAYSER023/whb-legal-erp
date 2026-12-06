import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import DocumentPreviewModal, { type PreviewTarget } from '../components/DocumentPreviewModal';
import { freshAccessUrl } from './api';

type ViewerApi = { open: (target: PreviewTarget) => void };

const ViewerContext = createContext<ViewerApi>({ open: () => {} });

/** فتح مستند في العارض المدمج من أي مكوّن دون مغادرة الصفحة */
export function useDocumentViewer() {
  return useContext(ViewerContext);
}

/**
 * هل الرابط ملفًا مرفقًا في مخزن المكتب (PDF/صورة)؟
 * تُستثنى صفحات الطباعة HTML وبقية مسارات الـAPI.
 */
export function isAttachmentHref(href: string) {
  if (!href) return false;
  try {
    const url = new URL(href, window.location.href);
    if (!url.pathname.includes('/api/files/')) return false;
    return /\.(pdf|png|jpe?g|gif|webp|bmp|svg)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

/**
 * اعتراض نقرات روابط المرفقات في كل الشاشات (بما فيها `target="_blank"`)
 * وتحويلها إلى العارض المدمج، بدل فتح تبويب/نافذة تترك المستخدم خارج السياق.
 */
function interceptAnchorClicks(open: ViewerApi['open']) {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (!isAttachmentHref(href)) return;
    event.preventDefault();
    event.stopPropagation();
    const title = anchor.getAttribute('data-file-name') || anchor.textContent?.trim() || '';
    /* الرابط قد يحمل رمزًا منتهيًا: نجدّد الرمز قبل فتح العارض */
    void freshAccessUrl(anchor.href).then((url) => open({ url, title }));
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

export function DocumentViewerProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<PreviewTarget | null>(null);
  const open = useCallback((next: PreviewTarget) => setTarget(next), []);
  const close = useCallback(() => setTarget(null), []);

  useEffect(() => interceptAnchorClicks(open), [open]);

  const value = useMemo(() => ({ open }), [open]);

  return (
    <ViewerContext.Provider value={value}>
      {children}
      {target && <DocumentPreviewModal target={target} onClose={close} />}
    </ViewerContext.Provider>
  );
}
