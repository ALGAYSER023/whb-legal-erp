const PATHS: Record<string, string> = {
  dashboard: 'M4 13h7V4H4v9Zm0 7h7v-5H4v5Zm9 0h7V11h-7v9Zm0-16v5h7V4h-7Z',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z',
  calendar: 'M7 2v3M17 2v3M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  users: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM2 20a6 6 0 0 1 12 0M15 20a5 5 0 0 1 7 0',
  archive: 'M3 4h18v4H3V4Zm2 4v12h14V8M9 12h6',
  cash: 'M2 7h20v10H2V7Zm10 5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  scale: 'M12 3v18M5 21h14M12 6 5 10l3 5 4-3 4 3 3-5-7-4Z',
  tree: 'M12 3v4M12 7c-4 0-6 2-6 5v6h12v-6c0-3-2-5-6-5ZM6 18v3M18 18v3',
  book: 'M4 4h9a3 3 0 0 1 3 3v13H7a3 3 0 0 0-3 3V4Zm16 0h-2v16h2a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Z',
  mobile: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm2 16h4',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8-3 2-1-2-4-2 1a7 7 0 0 0-2-1l-.5-2h-5L10 7a7 7 0 0 0-2 1L5 6l-3 4 2 1a7 7 0 0 0 0 2l-2 1 3 4 3-2a7 7 0 0 0 2 1l.5 2h5l.5-2a7 7 0 0 0 2-1l2 1 2-4-2-1a7 7 0 0 0 0-2Z',
  file: 'M6 2h8l4 4v16H6V2Zm8 0v4h4',
  pen: 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Zm9-13 4 4',
  receipt: 'M6 2h12v20l-3-2-3 2-3-2-3 2V2Zm3 6h6M9 12h6M9 16h4',
  check: 'M4 12l5 5L20 6',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9a8 8 0 0 1 16 0',
  team: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7 1a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM2 20a7 7 0 0 1 14 0',
};

export default function NavIcon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] || PATHS.dashboard} />
    </svg>
  );
}
