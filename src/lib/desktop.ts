export type DesktopWindowState = {
  maximized: boolean;
  fullScreen: boolean;
};

export type DesktopWindowControls = {
  minimize: () => void;
  toggleMaximize: () => void;
  close: () => void;
  isMaximized: () => Promise<boolean>;
  onState: (callback: (state: DesktopWindowState) => void) => () => void;
};

export type DesktopBridge = {
  exportPdf?: (url: string, filename: string) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
  windowControls?: DesktopWindowControls;
};

declare global {
  interface Window {
    whbDesktop?: DesktopBridge;
  }
}

export function getDesktopBridge(): DesktopBridge | undefined {
  return typeof window !== 'undefined' ? window.whbDesktop : undefined;
}

export function isElectronDesktop(): boolean {
  return Boolean(getDesktopBridge()?.windowControls);
}
