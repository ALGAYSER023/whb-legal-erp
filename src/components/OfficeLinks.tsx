import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { officeLinks } from '../../shared/office-links.js';

/**
 * روابط المكتب العامة (الموقع ومنصات التواصل) — تُقرأ من إعدادات المكتب.
 * props.settings يمنع طلبًا إضافيًا عند العرض داخل صفحة الإعدادات.
 */
export default function OfficeLinks({
  settings: provided,
  compact = false,
  className = '',
}: {
  settings?: any;
  compact?: boolean;
  className?: string;
}) {
  const [settings, setSettings] = useState<any>(provided || null);

  useEffect(() => {
    if (provided) {
      setSettings(provided);
      return;
    }
    let alive = true;
    api
      .get('/settings')
      .then((value) => alive && setSettings(value))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [provided]);

  const links = officeLinks(settings);
  if (!links.length) return null;

  return (
    <nav className={`office-links${compact ? ' compact' : ''}${className ? ` ${className}` : ''}`} aria-label="روابط المكتب">
      {links.map((link) => (
        <a
          key={link.key}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          title={link.label}
          aria-label={link.label}
        >
          <span className="office-link-icon" aria-hidden="true">
            {link.icon}
          </span>
          <span className="office-link-text">{link.label}</span>
        </a>
      ))}
    </nav>
  );
}
