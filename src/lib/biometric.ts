/**
 * بصمة الإصبع / الوجه لقفل التطبيق.
 *
 * - في تطبيق أندرويد تُستخدم بصمة النظام الأصلية عبر BiometricPrompt.
 * - في المتصفح/PWA يُستخدم WebAuthn بمصادقة المنصة (بصمة أو وجه أو قفل الجهاز).
 * لا تُرسل أي بيانات حيوية إلى الخادم؛ التحقق كله على الجهاز.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BiometricRecord } from './app-lock';

type NativeBiometricPlugin = {
  isAvailable(): Promise<{ available: boolean; label?: string }>;
  authenticate(options: { title: string; subtitle?: string }): Promise<{ success: boolean }>;
};

const NativeBiometric = registerPlugin<NativeBiometricPlugin>('BiometricLock');

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function biometricLabel(): string {
  if (typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    return 'Face ID / Touch ID';
  }
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)) return 'بصمة الإصبع';
  return 'بصمة الإصبع أو قفل الجهاز';
}

export async function isBiometricAvailable(): Promise<boolean> {
  if (isNative()) {
    try {
      const result = await NativeBiometric.isAvailable();
      return Boolean(result?.available);
    } catch {
      return false;
    }
  }
  try {
    if (
      typeof PublicKeyCredential === 'undefined' ||
      !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable
    ) {
      return false;
    }
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomBytes(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(size));
  crypto.getRandomValues(bytes);
  return bytes;
}

function rpId(): string {
  return location.hostname || 'localhost';
}

export async function enrollBiometric(): Promise<BiometricRecord> {
  if (isNative()) {
    const result = await NativeBiometric.authenticate({
      title: 'تفعيل قفل WHB Lex',
      subtitle: 'أكّد بصمتك لتفعيل فتح التطبيق بها',
    });
    if (!result?.success) throw new Error('لم تُؤكَّد البصمة');
    return { kind: 'native', label: biometricLabel(), created_at: new Date().toISOString() };
  }

  if (!(await isBiometricAvailable())) {
    throw new Error('بصمة الجهاز غير متاحة على هذا المتصفح');
  }
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { id: rpId(), name: 'WHB Lex' },
      user: {
        id: randomBytes(16),
        name: 'whb-app-lock',
        displayName: 'قفل تطبيق WHB Lex',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60_000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new Error('لم تُنشأ بصمة للجهاز');
  return {
    kind: 'webauthn',
    label: biometricLabel(),
    credential_id: bytesToBase64Url(new Uint8Array(credential.rawId)),
    created_at: new Date().toISOString(),
  };
}

export async function authenticateBiometric(record: BiometricRecord): Promise<boolean> {
  if (record.kind === 'native') {
    if (!isNative()) throw new Error('بصمة أندرويد غير متاحة في هذا المتصفح');
    const result = await NativeBiometric.authenticate({
      title: 'فتح WHB Lex',
      subtitle: 'أكّد بصمتك لعرض بيانات القضايا',
    });
    return Boolean(result?.success);
  }

  if (!record.credential_id) throw new Error('اعتماد البصمة غير مكتمل — أعد تفعيلها');
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      rpId: rpId(),
      allowCredentials: [
        { type: 'public-key', id: base64UrlToBytes(record.credential_id) },
      ],
      userVerification: 'required',
      timeout: 60_000,
    },
  });
  return Boolean(assertion);
}
