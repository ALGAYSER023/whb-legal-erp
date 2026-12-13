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

export type DesktopDriveFile = {
  id: string;
  name: string;
  size: number;
  createdTime: string;
};

export type DesktopDriveStatus = {
  signedIn: boolean;
  email?: string;
  available?: boolean;
  reason?: string;
  error?: string;
};

/** Google Drive في نسخة اللابتوب — العميل وOAuth في العملية الرئيسية. */
export type DesktopDriveBridge = {
  status: () => Promise<DesktopDriveStatus>;
  connect: () => Promise<DesktopDriveStatus>;
  signOut: () => Promise<{ ok?: boolean; error?: string }>;
  list: () => Promise<{ files?: DesktopDriveFile[]; error?: string }>;
  upload: (input: { name: string; mimeType: string; data: Uint8Array }) => Promise<{
    id?: string;
    name?: string;
    size?: number;
    createdTime?: string;
    error?: string;
  }>;
  download: (input: { id: string }) => Promise<{
    fileName?: string;
    mimeType?: string;
    data?: Uint8Array;
    error?: string;
  }>;
};

export type DesktopDriveFolderStatus = {
  found: boolean;
  path: string;
  source?: 'auto' | 'chosen';
  canceled?: boolean;
  error?: string;
};

/** الحفظ في مجلد Google Drive المتزامن (Drive for desktop) بلا OAuth. */
export type DesktopDriveFolderBridge = {
  status: () => Promise<DesktopDriveFolderStatus>;
  choose: () => Promise<DesktopDriveFolderStatus>;
  save: (input: { name: string; data: Uint8Array }) => Promise<{
    ok?: boolean;
    path?: string;
    folder?: string;
    name?: string;
    size?: number;
    error?: string;
  }>;
};

export type DesktopSecureStorageBridge = {
  get: (key: string) => Promise<{ value: string | null; error?: string }>;
  set: (key: string, value: string) => Promise<{ ok?: boolean; error?: string }>;
  remove: (key: string) => Promise<{ ok?: boolean; error?: string }>;
};

export type DesktopBridge = {
  secureStorage?: DesktopSecureStorageBridge;
  exportPdf?: (url: string, filename: string) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
  windowControls?: DesktopWindowControls;
  drive?: DesktopDriveBridge;
  driveFolder?: DesktopDriveFolderBridge;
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
