import { app, shell } from 'electron';
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import os from 'os';
import fs from 'fs';

const run = promisify(execFile);

/** package.json build.appId; macOS LaunchServices paket kimliğini küçük harfle saklar */
const BUNDLE_ID = 'io.github.glosspdf';

/**
 * 'default': GlossPDF zaten varsayılan. 'not-default': değil. 'unsupported': tespit edilemez
 * (geliştirme modu, portable/AppImage sürümü, bilinmeyen sistem); bu durumda hiçbir şey sorulmaz.
 */
export type DefaultPdfStatus = 'default' | 'not-default' | 'unsupported';

/**
 * 'done': ayarlandı. 'opened-settings': Windows Ayarlar sayfası açıldı, seçimi kullanıcı yapar.
 * 'manual': macOS'ta programatik yol yok; kullanıcıya adımlar gösterilir. 'failed': ayarlanamadı.
 */
export type MakeDefaultResult = 'done' | 'opened-settings' | 'manual' | 'failed';

/** Kurulu olmayan sürümlerde (dev, portable, AppImage) dosya ilişkilendirmesi yoktur */
function associationRegistered(): boolean {
  return app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR && !process.env.APPIMAGE;
}

async function output(file: string, args: string[]): Promise<string | null> {
  try {
    return (await run(file, args, { timeout: 5000, windowsHide: true })).stdout;
  } catch {
    return null;
  }
}

/* ---------------------------------- Linux --------------------------------- */

/** electron-builder .deb paketinin kurduğu .desktop dosyasının kimliği */
function linuxDesktopId(): string | null {
  const dirs = ['/usr/share/applications', path.join(os.homedir(), '.local/share/applications')];
  const names = [...new Set([app.getName(), 'glosspdf', 'GlossPDF'])];
  for (const name of names) {
    if (dirs.some((dir) => fs.existsSync(path.join(dir, `${name}.desktop`)))) return `${name}.desktop`;
  }
  return null;
}

async function linuxStatus(): Promise<DefaultPdfStatus> {
  const id = linuxDesktopId();
  const current = await output('xdg-mime', ['query', 'default', 'application/pdf']);
  if (!id || current === null) return 'unsupported';
  return current.trim() === id ? 'default' : 'not-default';
}

/* --------------------------------- Windows -------------------------------- */

/** reg query çıktısındaki ilk REG_SZ değerini döndürür */
async function regValue(key: string, name: string | null): Promise<string | null> {
  const out = await output('reg', ['query', key, ...(name ? ['/v', name] : ['/ve'])]);
  return out?.match(/REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m)?.[1] ?? null;
}

async function windowsStatus(): Promise<DefaultPdfStatus> {
  // Kullanıcı seçimi yoksa sistem varsayılanı (.pdf anahtarının ProgId'si) geçerlidir
  const progId =
    (await regValue('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.pdf\\UserChoice', 'ProgId')) ??
    (await regValue('HKCR\\.pdf', null));
  if (!progId) return 'unsupported';
  // ProgId adı kurulumcuya bağlı olduğundan, açma komutunun bizim exe'mize işaret edip etmediğine bakılır
  const command = await regValue(`HKCR\\${progId}\\shell\\open\\command`, null);
  if (command === null) return 'not-default';
  return command.toLowerCase().includes(process.execPath.toLowerCase()) ? 'default' : 'not-default';
}

/* ---------------------------------- macOS --------------------------------- */

async function macStatus(): Promise<DefaultPdfStatus> {
  const plist = path.join(os.homedir(), 'Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist');
  const json = await output('plutil', ['-convert', 'json', '-o', '-', plist]);
  if (json === null) return 'unsupported';
  try {
    const handlers: Record<string, string>[] = JSON.parse(json).LSHandlers ?? [];
    const pdf = handlers.find((handler) => handler.LSHandlerContentType === 'com.adobe.pdf');
    // Kayıt yoksa sistemin varsayılanı (Önizleme) geçerlidir
    const bundle = pdf?.LSHandlerRoleAll ?? pdf?.LSHandlerRoleViewer ?? pdf?.LSHandlerRoleEditor;
    return bundle?.toLowerCase() === BUNDLE_ID ? 'default' : 'not-default';
  } catch {
    return 'unsupported';
  }
}

/* ---------------------------------- Ortak --------------------------------- */

export async function getDefaultPdfStatus(): Promise<DefaultPdfStatus> {
  if (!associationRegistered()) return 'unsupported';
  if (process.platform === 'linux') return linuxStatus();
  if (process.platform === 'win32') return windowsStatus();
  if (process.platform === 'darwin') return macStatus();
  return 'unsupported';
}

export async function makeDefaultPdfApp(): Promise<MakeDefaultResult> {
  if (process.platform === 'linux') {
    const id = linuxDesktopId();
    if (!id || (await output('xdg-mime', ['default', id, 'application/pdf'])) === null) return 'failed';
    return (await linuxStatus()) === 'default' ? 'done' : 'failed';
  }
  if (process.platform === 'win32') {
    // Windows 10/11 UserChoice değerini hash ile korur; uygulamalar sessizce değiştiremez
    await shell.openExternal('ms-settings:defaultapps');
    return 'opened-settings';
  }
  return process.platform === 'darwin' ? 'manual' : 'failed';
}
