import {
  STORAGE_PREFS_KEY,
  hasExplicitStoragePreference,
  writeStoragePreferences,
  getDeviceFolderCapability,
  pickDeviceFolderAndPrepare,
  syncAllExistingToDeviceFolder,
} from '../deviceStorage.js';
import { listProjects, saveProject } from '../projectStorage.js';
import { listMyThings, saveMyThing } from '../myThingsStorage.js';
import { readLayoutProfiles } from './layoutConfig.js';

let _storageStyleInjected = false;
let _storageModalEl = null;

function isPreloadSearch(win = typeof window !== 'undefined' ? window : null) {
  try {
    return new URLSearchParams(win?.location?.search || '').get('made3d_preload') === '1';
  } catch (_) {
    return false;
  }
}

function injectStoragePromptStyles(doc = document) {
  if (_storageStyleInjected || !doc?.head || typeof doc.createElement !== 'function') return;
  if (doc.getElementById?.('made3d-storage-prompt-styles')) {
    _storageStyleInjected = true;
    return;
  }
  _storageStyleInjected = true;
  const style = doc.createElement('style');
  style.id = 'made3d-storage-prompt-styles';
  style.textContent = `
    .m3d-storage-modal {
      position: fixed;
      inset: 0;
      z-index: 215;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: calc(16px + var(--safe-top, 0px)) calc(16px + var(--safe-right, 0px)) calc(16px + var(--safe-bottom, 0px)) calc(16px + var(--safe-left, 0px));
      background: rgba(8, 10, 14, 0.72);
      backdrop-filter: blur(8px);
      font-family: var(--font, -apple-system, BlinkMacSystemFont, sans-serif);
    }
    .m3d-storage-modal[hidden] {
      display: none;
    }
    html.is-mobile-landscape-90 .m3d-storage-modal {
      top: 0;
      left: 0;
      right: auto;
      bottom: auto;
      width: var(--app-vw, 100vh);
      height: var(--app-vh, 100vw);
      transform-origin: top left;
      transform: translate3d(100vw, 0, 0) rotate(90deg);
      overflow: hidden;
      backdrop-filter: none;
      background: rgba(8, 10, 14, 0.86);
    }
    .m3d-storage-card {
      width: 100%;
      max-width: min(460px, calc(var(--app-vw, 100vw) - 28px - var(--safe-left, 0px) - var(--safe-right, 0px)));
      max-height: calc(var(--app-vh, 100vh) - 24px - var(--safe-top, 0px) - var(--safe-bottom, 0px));
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 18px 18px 16px;
      border-radius: var(--radius-lg, 15px);
      background: var(--panel-solid, #16181f);
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.17));
      box-shadow: var(--shadow, 0 16px 40px rgba(0, 0, 0, 0.58));
      color: var(--text, #eef0f4);
      text-align: center;
    }
    .m3d-storage-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: var(--text, #eef0f4);
      line-height: 1.25;
    }
    .m3d-storage-desc {
      margin: 0;
      font-size: 12.5px;
      line-height: 1.45;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-storage-options {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      margin-top: 2px;
    }
    .m3d-storage-btn {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      gap: 8px;
      padding: 14px 11px;
      border-radius: var(--radius-md, 12px);
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.17));
      background: var(--panel-hover, #1c1f29);
      color: var(--text, #eef0f4);
      cursor: pointer;
      text-align: center;
      transition: background 140ms ease, border-color 140ms ease, transform 120ms ease, opacity 140ms ease;
    }
    .m3d-storage-btn.is-recommended {
      border-color: var(--accent-border, var(--accent, #f59e0b));
      background: linear-gradient(180deg, var(--accent-soft, rgba(255, 255, 255, 0.08)) 0%, var(--panel-hover, #1c1f29) 100%);
    }
    .m3d-storage-btn:hover:not(:disabled),
    .m3d-storage-btn:focus-visible:not(:disabled) {
      background: var(--accent-soft, rgba(255, 255, 255, 0.12));
      border-color: var(--accent-border, var(--accent, #f59e0b));
    }
    .m3d-storage-btn:active:not(:disabled) {
      transform: scale(0.985);
    }
    .m3d-storage-btn:disabled {
      opacity: 0.56;
      cursor: not-allowed;
    }
    .m3d-storage-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2px 7px;
      border-radius: 5px;
      border: 1px solid var(--accent-border, rgba(255, 255, 255, 0.25));
      background: var(--accent-soft, rgba(255, 255, 255, 0.1));
      color: var(--accent-ink, var(--text, #eef0f4));
      font-family: var(--mono, monospace);
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      line-height: 1.2;
    }
    .m3d-storage-icon {
      width: 44px;
      height: 44px;
      border-radius: 11px;
      background: var(--accent-soft, rgba(255, 255, 255, 0.08));
      border: 1px solid var(--accent-border, rgba(255, 255, 255, 0.2));
      color: var(--accent-ink, var(--text, #eef0f4));
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .m3d-storage-icon svg {
      width: 24px;
      height: 24px;
    }
    .m3d-storage-btn strong {
      font-size: 13px;
      font-weight: 700;
      line-height: 1.25;
    }
    .m3d-storage-btn small {
      font-size: 11px;
      line-height: 1.38;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-storage-status {
      margin: 0;
      padding: 8px 10px;
      border-radius: 9px;
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
      background: var(--panel-hover, #1c1f29);
      color: var(--text, #eef0f4);
      font-size: 11.5px;
      line-height: 1.4;
    }
    .m3d-storage-status.is-error {
      border-color: rgba(248, 113, 113, 0.45);
      color: #fecaca;
    }
    .m3d-storage-status[hidden] {
      display: none;
    }
    .m3d-storage-why {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 10px 12px;
      border-radius: var(--radius-md, 11px);
      border: 1px solid var(--accent-border, rgba(255, 255, 255, 0.16));
      background: var(--accent-soft, rgba(255, 255, 255, 0.06));
      text-align: left;
    }
    .m3d-storage-why-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--accent-ink, var(--text, #eef0f4));
      line-height: 1.3;
    }
    .m3d-storage-why-list {
      margin: 0;
      padding-left: 16px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 11.2px;
      line-height: 1.4;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-storage-note {
      margin: 0;
      font-size: 11px;
      line-height: 1.4;
      color: var(--text-muted, #6c7385);
    }
    @media (max-width: 420px) {
      .m3d-storage-options {
        grid-template-columns: 1fr;
      }
    }
  `;
  doc.head.appendChild(style);
}

export function ensureInitialStoragePrompt({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  force = false,
  onSelect = null,
  pickFolderFn = pickDeviceFolderAndPrepare,
  syncAllFn = syncAllExistingToDeviceFolder,
  writePrefsFn = writeStoragePreferences,
  listProjectsFn = listProjects,
  saveProjectFn = saveProject,
  listMyThingsFn = listMyThings,
  saveMyThingFn = saveMyThing,
  readLayoutProfilesFn = readLayoutProfiles,
  getCapabilityFn = getDeviceFolderCapability,
} = {}) {
  if (!doc || !win || isPreloadSearch(win)) return null;
  if (!force && hasExplicitStoragePreference(storage)) {
    if (_storageModalEl) _storageModalEl.hidden = true;
    return null;
  }

  const host = doc.body;
  if (!host || typeof host.appendChild !== 'function' || typeof doc.createElement !== 'function') {
    return null;
  }

  injectStoragePromptStyles(doc);

  let modal =
    _storageModalEl && _storageModalEl.ownerDocument === doc
      ? _storageModalEl
      : doc.getElementById?.('m3d-storage-setup-modal');

  const capability = getCapabilityFn(win) || {
    hasPickerApi: false,
    blockedByIframe: false,
    supported: false,
  };

  if (!modal) {
    modal = doc.createElement('div');
    modal.id = 'm3d-storage-setup-modal';
    modal.className = 'm3d-storage-modal';
    modal.setAttribute?.('role', 'dialog');
    modal.setAttribute?.('aria-modal', 'true');
    modal.setAttribute?.('aria-labelledby', 'm3d-storage-title');

    const folderBtnSubtext = capability.supported
      ? 'Crea las subcarpetas proyectos/, controles/, exportaciones/ y Mis cosas/ directamente en tu dispositivo.'
      : 'Tu navegador actual no permite elegir carpetas locales; usa el guardado en el navegador.';

    const badgeText = capability.supported ? 'Recomendado' : 'No compatible aquí';

    modal.innerHTML = `
      <div class="m3d-storage-card">
        <h2 id="m3d-storage-title" class="m3d-storage-title">¿Dónde quieres guardar tus proyectos?</h2>
        <p class="m3d-storage-desc">
          Elige cómo almacenar tus escenas 3D, controles personalizados y exportaciones en Made3D Studio Beta.
        </p>
        <div class="m3d-storage-options">
          <button
            type="button"
            class="m3d-storage-btn is-recommended"
            id="btn-initial-storage-folder"
            data-storage-choice="folder"
          >
            <span class="m3d-storage-badge" id="m3d-storage-folder-badge">${badgeText}</span>
            <span class="m3d-storage-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4.2l2 2.2h6.8A2.5 2.5 0 0 1 21 8.7v8.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />
              </svg>
            </span>
            <strong>Carpeta del dispositivo</strong>
            <small id="m3d-storage-folder-desc">${folderBtnSubtext}</small>
          </button>

          <button
            type="button"
            class="m3d-storage-btn"
            id="btn-initial-storage-browser"
            data-storage-choice="browser"
          >
            <span class="m3d-storage-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                <circle cx="12" cy="12" r="9" />
                <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 0 0 18M12 3a14 14 0 0 1 0 18" />
              </svg>
            </span>
            <strong>En el navegador</strong>
            <small>Guarda rápido internamente sin elegir carpeta. Se pierde si limpias los datos del sitio.</small>
          </button>
        </div>

        <div class="m3d-storage-why" id="m3d-storage-why-box">
          <div class="m3d-storage-why-title">¿Por qué es mejor guardarlo en una carpeta?</div>
          <ul class="m3d-storage-why-list">
            <li>Tus proyectos siguen seguros aunque limpies la caché o datos del navegador.</li>
            <li>Made3D organiza todo en <strong>proyectos/</strong>, <strong>controles/</strong>, <strong>exportaciones/</strong> y <strong>Mis cosas/</strong> dentro de tu carpeta.</li>
            <li>Puedes respaldar, mover o compartir tus archivos <strong>.made3d</strong> y modelos 3D al instante.</li>
          </ul>
        </div>

        <p id="m3d-storage-status" class="m3d-storage-status" hidden></p>

        <p class="m3d-storage-note">
          Tu elección se guarda automáticamente y puedes cambiarla cuando quieras en Configuración → Preferencias → Almacenamiento.
        </p>
      </div>
    `;

    const folderBtn = modal.querySelector('#btn-initial-storage-folder');
    const browserBtn = modal.querySelector('#btn-initial-storage-browser');
    const statusEl = modal.querySelector('#m3d-storage-status');

    let busy = false;

    const showInlineStatus = (msg, isError = false) => {
      if (!statusEl) return;
      if (!msg) {
        statusEl.hidden = true;
        statusEl.textContent = '';
        statusEl.classList.remove('is-error');
        return;
      }
      statusEl.hidden = false;
      statusEl.textContent = msg;
      statusEl.classList.toggle('is-error', Boolean(isError));
    };

    const setBusy = (nextBusy) => {
      busy = Boolean(nextBusy);
      if (folderBtn) {
        folderBtn.disabled = busy || !capability.supported;
      }
      if (browserBtn) browserBtn.disabled = busy;
    };

    if (folderBtn && !capability.supported) {
      folderBtn.disabled = true;
    }

    folderBtn?.addEventListener('click', async () => {
      if (busy) return;
      const capNow = getCapabilityFn(win) || capability;
      if (!capNow.supported) {
        showInlineStatus(
          'Este navegador no permite elegir carpetas locales. Usa "En el navegador" para continuar.',
          true
        );
        return;
      }

      setBusy(true);
      showInlineStatus('Selecciona una carpeta en tu dispositivo para crear proyectos/, controles/, exportaciones/ y Mis cosas/...');
      try {
        const picked = await pickFolderFn({ win, storage });
        if (picked?.cancelled) {
          showInlineStatus('No se seleccionó ninguna carpeta. Elige una carpeta o selecciona "En el navegador".');
          return;
        }
        if (!picked?.handle || (!picked?.ok && picked?.error)) {
          showInlineStatus(picked?.error || 'No se pudo conectar la carpeta elegida.', true);
          return;
        }

        const synced = await syncAllFn({
          rootHandle: picked.handle,
          requestPermission: false,
          storage,
          listProjectsFn,
          importProjectFn: (proj) => saveProjectFn(proj, { skipDeviceSync: true }),
          listMyThingsFn,
          importMyThingFn: (item) => saveMyThingFn(item, { skipDeviceSync: true }),
          readLayoutProfilesFn: (mode) => readLayoutProfilesFn(mode, storage),
        });

        modal.hidden = true;
        showInlineStatus('');
        await onSelect?.({
          mode: 'folder',
          folderName: picked.folderName || picked.handle?.name || '',
          created: picked.created || [],
          synced,
        });
      } catch (err) {
        showInlineStatus(`No se pudo configurar la carpeta: ${err?.message || err}`, true);
      } finally {
        setBusy(false);
      }
    });

    browserBtn?.addEventListener('click', async () => {
      if (busy) return;
      const savedPrefs = writePrefsFn({ mode: 'browser' }, storage);
      modal.hidden = true;
      showInlineStatus('');
      await onSelect?.({
        mode: 'browser',
        prefs: savedPrefs,
      });
    });

    const syncModalVisibility = () => {
      if (!force && hasExplicitStoragePreference(storage)) {
        modal.hidden = true;
      }
    };

    win.addEventListener?.('storage', (e) => {
      if (!e || !e.key || e.key === STORAGE_PREFS_KEY) {
        syncModalVisibility();
      }
    });
    win.addEventListener?.('pageshow', syncModalVisibility);
    win.addEventListener?.('focus', syncModalVisibility);

    host.appendChild(modal);
    _storageModalEl = modal;
  }

  modal.hidden = false;
  return modal;
}
