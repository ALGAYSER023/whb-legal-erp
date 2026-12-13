import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { BrandMark } from './BrandLogo';
import { BRAND } from '../../shared/brand.js';
import { getDesktopBridge } from '../lib/desktop';

/** شريط عنوان مخصص لنافذة Electron بلا إطار، مع أزرار تحكم آمنة. */
export default function DesktopTitlebar() {
  const controls = getDesktopBridge()?.windowControls;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!controls) return;
    let alive = true;
    controls
      .isMaximized()
      .then((value) => {
        if (alive) setMaximized(Boolean(value));
      })
      .catch(() => undefined);
    return controls.onState((state) => {
      if (alive) setMaximized(Boolean(state.maximized));
    });
  }, [controls]);

  if (!controls) return null;

  return (
    <header
      className="desktop-titlebar"
      dir="ltr"
      onDoubleClick={() => controls.toggleMaximize()}
    >
      <div className="desktop-drag-fill" aria-hidden="true" />
      <div className="desktop-title" dir="rtl">
        <BrandMark size={22} />
        <span>{BRAND.nameAr}</span>
        <span className="desktop-title-divider">|</span>
        <span className="desktop-title-en">WHB Lex</span>
        <span className="desktop-title-badge">سطح المكتب</span>
      </div>
      <div className="desktop-window-controls" dir="ltr" onDoubleClick={(event) => event.stopPropagation()}>
        <button
          type="button"
          className="window-btn minimize"
          title="تصغير"
          aria-label="تصغير النافذة"
          onClick={() => controls.minimize()}
        >
          <Minus size={16} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="window-btn maximize"
          title={maximized ? 'استعادة' : 'تكبير'}
          aria-label={maximized ? 'استعادة النافذة' : 'تكبير النافذة'}
          onClick={() => controls.toggleMaximize()}
        >
          {maximized ? <Copy size={14} strokeWidth={2} /> : <Square size={14} strokeWidth={2} />}
        </button>
        <button
          type="button"
          className="window-btn close"
          title="إغلاق البرنامج"
          aria-label="إغلاق البرنامج والخادم"
          onClick={() => controls.close()}
        >
          <X size={16} strokeWidth={2.2} />
        </button>
      </div>
    </header>
  );
}
