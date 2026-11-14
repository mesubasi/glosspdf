import { app, BrowserWindow, ipcMain, dialog, Notification, shell, nativeTheme } from 'electron';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import updater from 'electron-updater';
import { getDefaultPdfStatus, makeDefaultPdfApp, type MakeDefaultResult } from './defaultPdfApp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow: BrowserWindow | null = null;
// Renderer'ın bildirdiği kaydedilmemiş değişiklik durumu; confirmClose gelene kadar kapatma engellenir
let hasUnsaved = false;
let forceClose = false;
// İşletim sisteminden gelen PDF yolları (çift tıklama, "Birlikte aç"); renderer hazır olana kadar bekletilir
let pendingOpenPaths: string[] = [];
let rendererReady = false;

/** Desteklenen diller (src/i18n/languages.ts ile aynı liste) */
const SUPPORTED_LANGUAGES = ['tr', 'en', 'de', 'fr', 'es', 'ar', 'zh'] as const;
type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

/** Yerel diyalog metinleri (işletim sistemi pencereleri için) */
const DIALOG_TEXTS: Record<
  SupportedLanguage,
  {
    openTitle: string;
    saveAsTitle: string;
    pickFolderTitle: string;
    pdfFilter: string;
    noWindow: string;
    noPath: string;
    updateTitle: string;
    updateBody: string;
    updateAvailableTitle: string;
    updateAvailableBody: string;
    defaultTitle: string;
    defaultBody: string;
    defaultYes: string;
    defaultNotNow: string;
    defaultDontAsk: string;
    defaultMacSteps: string;
    defaultFailed: string;
  }
> = {
  tr: {
    openTitle: 'PDF Dosyası Aç',
    saveAsTitle: 'PDF Dosyasını Farklı Kaydet',
    pickFolderTitle: 'Kayıt Klasörünü Seç',
    pdfFilter: 'PDF Dosyaları',
    noWindow: 'Pencere bulunamadı',
    noPath: 'Dosya yolu belirtilmedi',
    updateTitle: 'Güncelleme hazır',
    updateBody: '{appName} {version} indirildi; uygulama kapanınca kurulacak.',
    updateAvailableTitle: 'Güncelleme mevcut',
    updateAvailableBody: '{version} sürümü indirilmeye hazır. İndirmek için Güncellemeleri kontrol et düğmesini kullanın.',
    defaultTitle: 'Varsayılan PDF okuyucusu yapılsın mı?',
    defaultBody: 'PDF dosyaları şu anda başka bir uygulamayla açılıyor. GlossPDF\'i varsayılan yapmak ister misiniz? Bunu daha sonra Menü\'den de yapabilirsiniz.',
    defaultYes: 'Varsayılan yap',
    defaultNotNow: 'Şimdi değil',
    defaultDontAsk: 'Bir daha sorma',
    defaultMacSteps: 'macOS bunu uygulamaların yapmasına izin vermez. Finder\'da bir PDF dosyası seçin, ⌘I ile Bilgi Al penceresini açın, "Birlikte aç" altında GlossPDF\'i seçin ve "Tümünü Değiştir"e tıklayın.',
    defaultFailed: 'Varsayılan PDF okuyucusu değiştirilemedi.'
  },
  en: {
    openTitle: 'Open PDF File',
    saveAsTitle: 'Save PDF As',
    pickFolderTitle: 'Choose Save Folder',
    pdfFilter: 'PDF Files',
    noWindow: 'Window not found',
    noPath: 'No file path provided',
    updateTitle: 'Update ready',
    updateBody: '{appName} {version} has been downloaded and will be installed when you quit.',
    updateAvailableTitle: 'Update available',
    updateAvailableBody: 'Version {version} is ready to download. Use the Check for updates button to get it.',
    defaultTitle: 'Make GlossPDF your default PDF reader?',
    defaultBody: 'PDF files currently open in another app. Do you want GlossPDF to open them instead? You can also do this later from the Menu.',
    defaultYes: 'Make default',
    defaultNotNow: 'Not now',
    defaultDontAsk: 'Don\'t ask again',
    defaultMacSteps: 'macOS does not let apps do this. In Finder, select a PDF file, press ⌘I to open Get Info, choose GlossPDF under "Open with" and click "Change All".',
    defaultFailed: 'Could not change the default PDF reader.'
  },
  de: {
    openTitle: 'PDF-Datei öffnen',
    saveAsTitle: 'PDF speichern unter',
    pickFolderTitle: 'Speicherordner wählen',
    pdfFilter: 'PDF-Dateien',
    noWindow: 'Fenster nicht gefunden',
    noPath: 'Kein Dateipfad angegeben',
    updateTitle: 'Update bereit',
    updateBody: '{appName} {version} wurde heruntergeladen und wird beim Beenden installiert.',
    updateAvailableTitle: 'Update verfügbar',
    updateAvailableBody: 'Version {version} kann heruntergeladen werden. Verwenden Sie dazu „Nach Updates suchen“.',
    defaultTitle: 'GlossPDF als Standard-PDF-Reader festlegen?',
    defaultBody: 'PDF-Dateien werden derzeit mit einer anderen App geöffnet. Möchten Sie, dass GlossPDF sie stattdessen öffnet? Das geht später auch über das Menü.',
    defaultYes: 'Als Standard festlegen',
    defaultNotNow: 'Jetzt nicht',
    defaultDontAsk: 'Nicht mehr fragen',
    defaultMacSteps: 'macOS erlaubt Apps das nicht. Wählen Sie im Finder eine PDF-Datei aus, öffnen Sie mit ⌘I die Informationen, wählen Sie unter „Öffnen mit“ GlossPDF und klicken Sie auf „Alle ändern“.',
    defaultFailed: 'Der Standard-PDF-Reader konnte nicht geändert werden.'
  },
  fr: {
    openTitle: 'Ouvrir un fichier PDF',
    saveAsTitle: 'Enregistrer le PDF sous',
    pickFolderTitle: 'Choisir le dossier de destination',
    pdfFilter: 'Fichiers PDF',
    noWindow: 'Fenêtre introuvable',
    noPath: 'Aucun chemin de fichier fourni',
    updateTitle: 'Mise à jour prête',
    updateBody: '{appName} {version} a été téléchargé et sera installé à la fermeture.',
    updateAvailableTitle: 'Mise à jour disponible',
    updateAvailableBody: 'La version {version} est prête à être téléchargée. Utilisez le bouton Rechercher des mises à jour.',
    defaultTitle: 'Définir GlossPDF comme lecteur PDF par défaut ?',
    defaultBody: 'Les fichiers PDF s\'ouvrent actuellement dans une autre application. Voulez-vous que GlossPDF les ouvre à la place ? Vous pourrez aussi le faire plus tard depuis le menu.',
    defaultYes: 'Définir par défaut',
    defaultNotNow: 'Pas maintenant',
    defaultDontAsk: 'Ne plus demander',
    defaultMacSteps: 'macOS ne permet pas aux applications de le faire. Dans le Finder, sélectionnez un fichier PDF, appuyez sur ⌘I pour ouvrir Lire les informations, choisissez GlossPDF sous « Ouvrir avec » et cliquez sur « Tout modifier ».',
    defaultFailed: 'Impossible de changer le lecteur PDF par défaut.'
  },
  es: {
    openTitle: 'Abrir archivo PDF',
    saveAsTitle: 'Guardar PDF como',
    pickFolderTitle: 'Elegir carpeta de destino',
    pdfFilter: 'Archivos PDF',
    noWindow: 'Ventana no encontrada',
    noPath: 'No se proporcionó ninguna ruta de archivo',
    updateTitle: 'Actualización lista',
    updateBody: '{appName} {version} se ha descargado y se instalará al cerrar.',
    updateAvailableTitle: 'Actualización disponible',
    updateAvailableBody: 'La versión {version} está lista para descargarse. Usa el botón Buscar actualizaciones.',
    defaultTitle: '¿Usar GlossPDF como lector de PDF predeterminado?',
    defaultBody: 'Los archivos PDF se abren ahora con otra aplicación. ¿Quieres que GlossPDF los abra en su lugar? También puedes hacerlo más tarde desde el menú.',
    defaultYes: 'Establecer como predeterminado',
    defaultNotNow: 'Ahora no',
    defaultDontAsk: 'No volver a preguntar',
    defaultMacSteps: 'macOS no permite que las aplicaciones lo hagan. En Finder, selecciona un archivo PDF, pulsa ⌘I para abrir Obtener información, elige GlossPDF en «Abrir con» y haz clic en «Cambiar todo».',
    defaultFailed: 'No se pudo cambiar el lector de PDF predeterminado.'
  },
  ar: {
    openTitle: 'فتح ملف PDF',
    saveAsTitle: 'حفظ PDF باسم',
    pickFolderTitle: 'اختر مجلد الحفظ',
    pdfFilter: 'ملفات PDF',
    noWindow: 'لم يتم العثور على النافذة',
    noPath: 'لم يتم تحديد مسار الملف',
    updateTitle: 'التحديث جاهز',
    updateBody: 'تم تنزيل {appName} {version} وسيتم تثبيته عند الإغلاق.',
    updateAvailableTitle: 'يتوفر تحديث',
    updateAvailableBody: 'الإصدار {version} جاهز للتنزيل. استخدم زر التحقق من التحديثات.',
    defaultTitle: 'هل تريد جعل GlossPDF قارئ PDF الافتراضي؟',
    defaultBody: 'تُفتح ملفات PDF حاليًا بتطبيق آخر. هل تريد أن يفتحها GlossPDF بدلًا منه؟ يمكنك أيضًا القيام بذلك لاحقًا من القائمة.',
    defaultYes: 'تعيين كافتراضي',
    defaultNotNow: 'ليس الآن',
    defaultDontAsk: 'لا تسأل مرة أخرى',
    defaultMacSteps: 'لا يسمح macOS للتطبيقات بذلك. في Finder حدد ملف PDF، واضغط ⌘I لفتح الحصول على معلومات، ثم اختر GlossPDF ضمن «فتح بواسطة» وانقر على «تغيير الكل».',
    defaultFailed: 'تعذر تغيير قارئ PDF الافتراضي.'
  },
  zh: {
    openTitle: '打开 PDF 文件',
    saveAsTitle: 'PDF 另存为',
    pickFolderTitle: '选择保存文件夹',
    pdfFilter: 'PDF 文件',
    noWindow: '未找到窗口',
    noPath: '未提供文件路径',
    updateTitle: '更新已就绪',
    updateBody: '{appName} {version} 已下载，将在退出时安装。',
    updateAvailableTitle: '有可用更新',
    updateAvailableBody: '版本 {version} 可供下载。请使用“检查更新”按钮获取。',
    defaultTitle: '将 GlossPDF 设为默认 PDF 阅读器？',
    defaultBody: 'PDF 文件目前由其他应用打开。是否改用 GlossPDF 打开？您也可以稍后在菜单中设置。',
    defaultYes: '设为默认',
    defaultNotNow: '以后再说',
    defaultDontAsk: '不再询问',
    defaultMacSteps: 'macOS 不允许应用自行设置。请在访达中选择一个 PDF 文件，按 ⌘I 打开“显示简介”，在“打开方式”中选择 GlossPDF，然后点击“全部更改”。',
    defaultFailed: '无法更改默认 PDF 阅读器。'
  }
};

/** 'tr-TR' / 'zh_CN' gibi etiketleri desteklenen dile indirger */
function normalizeLanguage(tag: string | null | undefined): SupportedLanguage {
  if (!tag) return 'en';
  const base = tag.toLowerCase().replace(/_/g, '-').split('-')[0];
  if (base === 'zh' || base === 'ar') return base;
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(base)
    ? (base as SupportedLanguage)
    : 'en';
}

/**
 * Bilgisayarın dilini algılar: önce işletim sisteminin tercih ettiği diller,
 * sonra Electron'un yerel ayarı, en son İngilizce.
 */
function detectSystemLanguage(): SupportedLanguage {
  try {
    for (const tag of app.getPreferredSystemLanguages() ?? []) {
      const normalized = normalizeLanguage(tag);
      if (normalized !== 'en' || tag.toLowerCase().startsWith('en')) return normalized;
    }
  } catch {}

  try {
    return normalizeLanguage(app.getLocale());
  } catch {}

  return 'en';
}

/** Renderer'dan gelen dil kodunu doğrular (geçersizse sistem dili) */
function resolveDialogLanguage(locale?: string): SupportedLanguage {
  if (locale && (SUPPORTED_LANGUAGES as readonly string[]).includes(locale)) {
    return locale as SupportedLanguage;
  }
  return detectSystemLanguage();
}

function dialogTexts(locale?: string) {
  return DIALOG_TEXTS[resolveDialogLanguage(locale)];
}

/**
 * Preload betiğini çözer.
 *
 * `preload.cjs` (CommonJS) tercih edilir: `package.json` "type": "module" olduğu
 * için `.js` uzantılı bir preload ESM olarak yorumlanır ve `require` kullanan
 * içerik yüklenemez. Bu yüzden tek geçerli çıktı `preload.cjs`'tir.
 */
function resolvePreloadPath(): string {
  const candidates = ['preload.cjs', 'preload.js'].map((file) => path.join(__dirname, file));
  const existing = candidates.find((candidate) => fs.existsSync(candidate));

  if (!existing) {
    console.error(
      `[GlossPDF] Preload betiği bulunamadı. Beklenen konum: ${candidates[0]}. ` +
        'Uygulamayı yeniden derleyin (npm run build). Bu dosya olmadan dosya açma/kaydetme gibi ' +
        'masaüstü özellikleri çalışmaz.'
    );
    return candidates[0];
  }

  return existing;
}

function createWindow() {
  // Paketli uygulamada public/ içeriği dist/'e kopyalanır; build/ ise pakete girmez.
  // Windows çok boyutlu .ico'yu, Linux/macOS .png'yi ister.
  const iconPath = path.join(
    __dirname,
    app.isPackaged ? '../dist' : '../public',
    process.platform === 'win32' ? 'favicon.ico' : 'logo.png'
  );

  const preloadPath = resolvePreloadPath();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 900,
    minHeight: 600,
    title: 'GlossPDF - Sleek Desktop PDF Workstation',
    icon: iconPath,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff',
    // macOS: başlık çubuğu gizlenir, trafik ışıkları 52 px'lik araç çubuğunun içinde ortalanır.
    // Tam ekran kapalı: yeşil düğme pencereyi ekranı dolduracak kadar büyütür, ışıklar hep görünür kalır
    ...(process.platform === 'darwin' && {
      titleBarStyle: 'hidden' as const,
      trafficLightPosition: { x: 20, y: 20 },
      fullscreenable: false
    }),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  hasUnsaved = false;
  forceClose = false;
  rendererReady = false;

  // PDF bağlantıları (target=_blank) uygulama içinde değil varsayılan tarayıcıda / posta istemcisinde açılır
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    // Çöken renderer cevap veremez; pencerenin kapanamaz kalmaması için engelleme
    if (hasUnsaved && !forceClose && !mainWindow?.webContents.isCrashed()) {
      event.preventDefault();
      mainWindow?.webContents.send('app:close-requested');
    }
  });

  // macOS'ta uygulamanın "Tam ekran" komutu ekranı doldurmaktır; menüdeki onay işareti bu durumu izler
  if (process.platform === 'darwin') {
    mainWindow.on('maximize', () => mainWindow?.webContents.send('window:filled', true));
    mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:filled', false));
  }

  // Preload yüklenemezse sessizce devam etme: nedeni konsola yaz
  mainWindow.webContents.on('preload-error', (_event, failedPath, error) => {
    console.error(`[GlossPDF] Preload yüklenemedi (${failedPath}):`, error);
  });

  mainWindow.webContents.on('console-message', ({ level, message, lineNumber, sourceId }) => {
    console.log(`[Renderer ${level}] ${message} (${sourceId}:${lineNumber})`);
  });

  // Geliştirme veya üretim ortamı yükleme yolu
  // Sistem dili pencereye ?lang=... olarak aktarılır: renderer, kullanıcı bir
  // tercih kaydetmemişse arayüzü bilgisayarın dilinde açar.
  const systemLanguage = detectSystemLanguage();

  if (process.env.VITE_DEV_SERVER_URL) {
    const url = new URL(process.env.VITE_DEV_SERVER_URL);
    url.searchParams.set('lang', systemLanguage);
    mainWindow.loadURL(url.toString());
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: { lang: systemLanguage }
    });
  }

  // Windows Başlık Çubuğu Menüsü (Standart sade menü)
  mainWindow.removeMenu();
}

/**
 * GitHub Releases üzerinden güncelleme. Kullanıcı "otomatik indir" (varsayılan) ile
 * "sorarak indir" arasında seçim yapar; tercih userData/update-settings.json'da tutulur.
 * Geliştirme modunda ve portable sürümde (yerinde güncellenemez) devre dışıdır.
 */
const { autoUpdater } = updater;
const updatesSupported = () => app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR;
const updateSettingsPath = () => path.join(app.getPath('userData'), 'update-settings.json');

type UpdateState = {
  status: 'unsupported' | 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  percent?: number;
};
let updateState: UpdateState = { status: 'idle' };

function setUpdateState(state: UpdateState) {
  updateState = state;
  mainWindow?.webContents.send('updater:state', state);
}

function readAutoDownload(): boolean {
  try {
    return JSON.parse(fs.readFileSync(updateSettingsPath(), 'utf8')).autoDownload !== false;
  } catch {
    return true;
  }
}

function setupUpdater() {
  if (!updatesSupported()) {
    updateState = { status: 'unsupported' };
    return;
  }

  autoUpdater.autoDownload = readAutoDownload();
  autoUpdater.on('checking-for-update', () => setUpdateState({ status: 'checking' }));
  autoUpdater.on('update-not-available', () => setUpdateState({ status: 'not-available' }));
  autoUpdater.on('update-available', (info) =>
    setUpdateState({ status: autoUpdater.autoDownload ? 'downloading' : 'available', version: info.version })
  );
  autoUpdater.on('download-progress', (progress) =>
    setUpdateState({ status: 'downloading', version: updateState.version, percent: Math.round(progress.percent) })
  );
  autoUpdater.on('update-downloaded', (info) => setUpdateState({ status: 'downloaded', version: info.version }));
  // Dinleyicisiz 'error' olayı süreci çökertir; ağ yokken veya imzasız macOS'ta sadece logla
  autoUpdater.on('error', (error) => {
    console.error('[GlossPDF] Güncelleme hatası:', error);
    setUpdateState({ status: 'error' });
  });

  // Açılışta sessiz kontrol: otomatik modda indirip bildirir, sorarak modda yalnızca haber verir
  const texts = dialogTexts();
  autoUpdater
    .checkForUpdatesAndNotify({ title: texts.updateTitle, body: texts.updateBody })
    .then((result) => {
      if (result?.isUpdateAvailable && !autoUpdater.autoDownload && Notification.isSupported()) {
        new Notification({
          title: texts.updateAvailableTitle,
          body: texts.updateAvailableBody.replace('{version}', result.updateInfo.version)
        }).show();
      }
    })
    .catch((error) => console.error('[GlossPDF] Güncelleme kontrolü başarısız:', error));
}

ipcMain.on('app:setHasUnsaved', (_event, value: boolean) => {
  hasUnsaved = value === true;
});
ipcMain.on('app:confirmClose', () => {
  forceClose = true;
  mainWindow?.close();
});
ipcMain.handle('app:getVersion', () => app.getVersion());
ipcMain.handle('updater:getState', () => ({ ...updateState, autoDownload: readAutoDownload() }));
ipcMain.handle('updater:setAutoDownload', async (_event, autoDownload: boolean) => {
  await fs.promises.writeFile(updateSettingsPath(), JSON.stringify({ autoDownload: autoDownload === true }));
  autoUpdater.autoDownload = autoDownload === true;
});
ipcMain.handle('updater:check', async () => {
  if (!updatesSupported()) return;
  // Hata 'error' olayıyla duruma yansır; burada yutulur
  await autoUpdater.checkForUpdates().catch(() => {});
});
ipcMain.handle('updater:download', async () => {
  if (updateState.status !== 'available') return;
  setUpdateState({ status: 'downloading', version: updateState.version, percent: 0 });
  await autoUpdater.downloadUpdate().catch(() => {});
});
ipcMain.handle('updater:install', () => {
  if (updateState.status === 'downloaded') autoUpdater.quitAndInstall();
});
ipcMain.handle('updater:openReleases', () => shell.openExternal('https://github.com/mesubasi/glosspdf/releases/latest'));

/**
 * Varsayılan PDF okuyucusu: GlossPDF varsayılan değilse açılışta bir kez sorulur; Menü'den her zaman
 * yapılabilir. "Bir daha sorma" tercihi userData/default-app.json'da tutulur.
 */
const defaultAppSettingsPath = () => path.join(app.getPath('userData'), 'default-app.json');

function readDontAsk(): boolean {
  try {
    return JSON.parse(fs.readFileSync(defaultAppSettingsPath(), 'utf8')).dontAsk === true;
  } catch {
    return false;
  }
}

async function applyDefaultPdfApp(locale?: string): Promise<MakeDefaultResult> {
  const result = await makeDefaultPdfApp();
  // macOS'ta adımlar, başarısızlıkta hata gösterilir; Windows'ta Ayarlar sayfası zaten açılmıştır
  if (mainWindow && !mainWindow.isDestroyed() && (result === 'manual' || result === 'failed')) {
    const texts = dialogTexts(locale);
    await dialog.showMessageBox(mainWindow, {
      type: result === 'manual' ? 'info' : 'error',
      message: result === 'manual' ? texts.defaultMacSteps : texts.defaultFailed
    });
  }
  return result;
}

async function promptDefaultPdfApp() {
  if (readDontAsk() || !mainWindow || mainWindow.isDestroyed()) return;
  if ((await getDefaultPdfStatus()) !== 'not-default') return;

  const texts = dialogTexts();
  const { response, checkboxChecked } = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    message: texts.defaultTitle,
    detail: texts.defaultBody,
    buttons: [texts.defaultYes, texts.defaultNotNow],
    defaultId: 0,
    cancelId: 1,
    checkboxLabel: texts.defaultDontAsk
  });
  // "Evet" da karar sayılır: Windows'ta seçimi Ayarlar'da kullanıcı tamamlar, tekrar sorulmaz
  if (response === 0 || checkboxChecked) {
    fs.promises.writeFile(defaultAppSettingsPath(), JSON.stringify({ dontAsk: true })).catch(() => {});
  }
  if (response === 0) await applyDefaultPdfApp();
}

ipcMain.handle('defaultApp:getStatus', () => getDefaultPdfStatus());
ipcMain.handle('defaultApp:make', (_event, locale?: string) => applyDefaultPdfApp(locale));

/** Komut satırındaki mevcut .pdf yolları (Windows/Linux dosya ilişkilendirmesi bunları argv ile verir) */
function pdfPathsFromArgv(argv: string[], workingDirectory: string): string[] {
  return argv
    .slice(1)
    .filter((arg) => !arg.startsWith('-') && arg.toLowerCase().endsWith('.pdf'))
    .map((arg) => path.resolve(workingDirectory, arg))
    .filter((filePath) => fs.existsSync(filePath));
}

function openPdfPaths(paths: string[]) {
  if (paths.length === 0) return;
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    for (const filePath of paths) mainWindow.webContents.send('app:open-file', filePath);
  } else {
    pendingOpenPaths.push(...paths);
  }
  // macOS'ta tüm pencereler kapalıyken Finder'dan açılırsa yeni pencere gerekir
  if (app.isReady() && BrowserWindow.getAllWindows().length === 0) createWindow();
}

// Tek örnek: ikinci açılış (ör. başka bir PDF'e çift tıklama) mevcut pencerede yeni sekme açar
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) {
  app.quit();
} else {
  pendingOpenPaths.push(...pdfPathsFromArgv(process.argv, process.cwd()));
  app.on('second-instance', (_event, argv, workingDirectory) => {
    openPdfPaths(pdfPathsFromArgv(argv, workingDirectory));
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// macOS dosyaları argv yerine bu olayla verir (uygulama hazır olmadan da gelebilir)
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  openPdfPaths([filePath]);
});

ipcMain.handle('window:toggleFill', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});

ipcMain.handle('app:takePendingFiles', () => {
  rendererReady = true;
  const paths = pendingOpenPaths;
  pendingOpenPaths = [];
  return paths;
});

// Uygulama hazır olduğunda pencere oluştur
// Windows görev çubuğu ve bildirimler kısayoldaki kimliği (package.json build.appId) kullanmalı;
// yoksa bildirimler Electron adı/ikonuyla görünür
if (process.platform === 'win32') app.setAppUserModelId('io.github.glosspdf');

app.whenReady().then(() => {
  if (!isPrimaryInstance) return;
  createWindow();
  setupUpdater();

  // Dosyayla açıldıysa kullanıcı işinin ortasındadır; soru sonraki açılışa kalır
  if (pendingOpenPaths.length === 0) {
    mainWindow?.webContents.once('did-finish-load', () => {
      setTimeout(() => promptDefaultPdfApp().catch((error) => console.error('[GlossPDF] Varsayılan uygulama sorusu başarısız:', error)), 1500);
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC: Dosya Açma Diyaloğu
ipcMain.handle('dialog:openPdf', async (_event, locale?: string) => {
  const texts = dialogTexts(locale);
  if (!mainWindow) return { success: false, error: texts.noWindow };

  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: texts.openTitle,
    filters: [{ name: `${texts.pdfFilter} (*.pdf)`, extensions: ['pdf'] }],
    properties: ['openFile']
  });

  if (canceled || filePaths.length === 0) {
    return { success: false, canceled: true };
  }

  const targetPath = filePaths[0];
  try {
    const fileBuffer = await fs.promises.readFile(targetPath);
    const fileName = path.basename(targetPath);
    return {
      success: true,
      filePath: targetPath,
      fileName,
      data: fileBuffer.toString('base64')
    };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
});

// IPC: Verilen Yoldaki Dosyayı Oku (Sürükle-bırak veya son açılanlar için)
ipcMain.handle('fs:readFile', async (_event, targetPath: string) => {
  try {
    if (!targetPath) {
      return { success: false, error: 'Dosya yolu belirtilmedi' };
    }

    let resolvedPath = targetPath;

    // file:// protokolü varsa temizle
    if (resolvedPath.startsWith('file://')) {
      try {
        resolvedPath = fileURLToPath(resolvedPath);
      } catch {}
    }

    // URL kodlamalı karakterleri (örn. %20 -> boşluk) çöz
    if (resolvedPath.includes('%')) {
      try {
        resolvedPath = decodeURIComponent(resolvedPath);
      } catch {}
    }

    // Tırnak işaretlerini ve slaşları standartlaştır
    resolvedPath = path.normalize(resolvedPath.trim().replace(/^["']|["']$/g, ''));

    // Eğer dosya belirtilen yolda doğrudan bulunamazsa kullanıcı dizinlerinde ara
    if (!fs.existsSync(resolvedPath)) {
      const base = path.basename(resolvedPath);
      const searchDirs = [
        app.getPath('desktop'),
        app.getPath('downloads'),
        app.getPath('documents'),
        app.getPath('home'),
        process.cwd()
      ];

      for (const dir of searchDirs) {
        const candidate = path.join(dir, base);
        if (fs.existsSync(candidate)) {
          resolvedPath = candidate;
          break;
        }
      }
    }

    const fileBuffer = await fs.promises.readFile(resolvedPath);
    const fileName = path.basename(resolvedPath);
    return {
      success: true,
      filePath: resolvedPath,
      fileName,
      data: fileBuffer.toString('base64')
    };
  } catch (error: any) {
    console.error('fs:readFile failed:', error);
    return { success: false, error: error.message };
  }
});

// IPC: Dosyayı Kaydet (Mevcut dosya üzerine yaz)
ipcMain.handle('dialog:savePdf', async (_event, { filePath, base64Data }: { filePath: string; base64Data: string }) => {
  try {
    const buffer = Buffer.from(base64Data, 'base64');
    await fs.promises.writeFile(filePath, buffer);
    return { success: true, filePath };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
});

// IPC: Farklı Kaydet Diyaloğu (extension: araç çıktıları için docx, xlsx, pptx...; varsayılan pdf)
ipcMain.handle(
  'dialog:savePdfAs',
  async (
    _event,
    { defaultName, base64Data, locale, extension }: { defaultName: string; base64Data: string; locale?: string; extension?: string }
  ) => {
    const texts = dialogTexts(locale);
    if (!mainWindow) return { success: false, error: texts.noWindow };

    // Yalnızca ad verilirse diyalog Belgeler klasöründe açılır; tam yol verilirse o klasörde
    const ext = /^[a-z0-9]{1,8}$/i.test(extension ?? '') ? extension!.toLowerCase() : 'pdf';
    const requested = defaultName || `Document.${ext}`;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: texts.saveAsTitle,
      defaultPath: path.isAbsolute(requested) ? requested : path.join(app.getPath('documents'), requested),
      filters: [{ name: ext === 'pdf' ? `${texts.pdfFilter} (*.pdf)` : `${ext.toUpperCase()} (*.${ext})`, extensions: [ext] }]
    });

  if (canceled || !filePath) {
    return { success: false, canceled: true };
  }

  try {
    const buffer = Buffer.from(base64Data, 'base64');
    await fs.promises.writeFile(filePath, buffer);
    const fileName = path.basename(filePath);
    return { success: true, filePath, fileName };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
});

// IPC: Yazdırma
ipcMain.handle('app:print', async () => {
  if (!mainWindow) return false;
  return new Promise((resolve) => {
    mainWindow!.webContents.print(
      { silent: false, printBackground: true },
      (success, failureReason) => {
        if (!success) {
          console.error('Print failed:', failureReason);
        }
        resolve(success);
      }
    );
  });
});


/* ------------------------------------------------------------------ */
/* Kayıt konumu: araç pencerelerindeki "Kayıt konumu" bileşeni için     */
/* ------------------------------------------------------------------ */

/** Yalnızca dosya adı kabul edilir: klasör ayırıcıları ve geçersiz karakterler temizlenir */
function sanitizeFileName(name: string): string {
  const cleaned = path
    .basename(String(name || ''))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return cleaned || 'Document';
}

/** "ad.pdf" mevcutsa "ad (2).pdf", "ad (3).pdf"... şeklinde boş bir ad bulur */
function uniquePath(dir: string, fileName: string): string {
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  let candidate = path.join(dir, fileName);
  for (let n = 2; fs.existsSync(candidate); n++) {
    candidate = path.join(dir, `${base} (${n})${ext}`);
  }
  return candidate;
}

function isExistingDirectory(dir: string | undefined | null): dir is string {
  try {
    return !!dir && path.isAbsolute(dir) && fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// IPC: Varsayılan kayıt klasörü (kaynak belgenin klasörü, yoksa Belgeler)
ipcMain.handle('fs:getDefaultSaveDir', (_event, sourcePath?: string) => {
  if (sourcePath && path.isAbsolute(sourcePath)) {
    const dir = path.dirname(sourcePath);
    if (isExistingDirectory(dir)) return dir;
  }
  return app.getPath('documents');
});

// IPC: Klasör seçme diyaloğu
ipcMain.handle('dialog:pickFolder', async (_event, { defaultPath, locale }: { defaultPath?: string; locale?: string }) => {
  const texts = dialogTexts(locale);
  if (!mainWindow) return { success: false, error: texts.noWindow };

  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: texts.pickFolderTitle,
    defaultPath: isExistingDirectory(defaultPath) ? defaultPath : app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory', 'promptToCreate']
  });

  if (canceled || filePaths.length === 0) return { success: false, canceled: true };
  return { success: true, folderPath: filePaths[0] };
});

// IPC: Dosyayı seçilen klasöre yaz. onConflict: 'overwrite' (kullanıcı uyarıldı) veya 'rename' (ad (2).pdf)
ipcMain.handle(
  'fs:writeFileTo',
  async (
    _event,
    { dir, fileName, base64Data, onConflict }: { dir: string; fileName: string; base64Data: string; onConflict?: 'overwrite' | 'rename' }
  ) => {
    try {
      if (!dir || !path.isAbsolute(dir)) return { success: false, error: 'Invalid folder' };
      await fs.promises.mkdir(dir, { recursive: true });
      const safeName = sanitizeFileName(fileName);
      const targetPath = onConflict === 'overwrite' ? path.join(dir, safeName) : uniquePath(dir, safeName);
      await fs.promises.writeFile(targetPath, Buffer.from(base64Data, 'base64'));
      return { success: true, filePath: targetPath, fileName: path.basename(targetPath) };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
);

// IPC: Kaydedilen dosyayı dosya yöneticisinde göster
ipcMain.handle('shell:showItemInFolder', (_event, targetPath: string) => {
  if (!targetPath || !path.isAbsolute(targetPath)) return false;
  if (isExistingDirectory(targetPath)) {
    shell.openPath(targetPath);
  } else {
    shell.showItemInFolder(targetPath);
  }
  return true;
});
