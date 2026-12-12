import { syncShellHistoryUrl } from '../ui/pageTransition.js';

const toastEl =
  typeof document !== 'undefined' ? document.getElementById('settings-toast') : null;
let _toastTimer = 0;

export function showToast(message, isError = false, duration = 2600) {
  if (!toastEl || !message) return;
  if (_toastTimer) clearTimeout(_toastTimer);
  toastEl.textContent = message;
  toastEl.classList.toggle('is-error', Boolean(isError));
  toastEl.hidden = false;
  if (duration > 0) {
    _toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      _toastTimer = 0;
    }, duration);
  }
}

export const settingsRuntime = {
  activeSection: 'preferencias',
  activePrefTab: 'orientacion',
  renderThemeWheel: () => {},
  syncThemeUI: () => {},
  syncScrollbars: () => {},
  syncEditorLayout: () => {},
  syncDisplayMode: () => {},
  syncScreenCorners: () => {},
  refreshStorageStatus: () => {},
};

export function createSettingsNavigation() {
  const navButtons = Array.from(document.querySelectorAll('[data-settings-section]'));
  const panelSections = Array.from(document.querySelectorAll('[data-settings-panel]'));
  const prefTabButtons = Array.from(document.querySelectorAll('[data-pref-tab]'));
  const prefPanes = Array.from(document.querySelectorAll('[data-pref-pane]'));

  function setActiveSection(sectionId, { updateUrl = true } = {}) {
    const valid = navButtons.some((btn) => btn.dataset.settingsSection === sectionId)
      ? sectionId
      : 'preferencias';
    settingsRuntime.activeSection = valid;

    for (const btn of navButtons) {
      const isMatch = btn.dataset.settingsSection === valid;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      if (isMatch && typeof btn.scrollIntoView === 'function') {
        try {
          btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (_) {}
      }
    }
    for (const panel of panelSections) {
      panel.hidden = panel.dataset.settingsPanel !== valid;
    }

    if (updateUrl && typeof window !== 'undefined' && window.history?.replaceState) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('section', valid);
        const nextUrl = url.toString();
        window.history.replaceState({}, '', nextUrl);
        syncShellHistoryUrl(nextUrl);
      } catch (_) {}
    }

    requestAnimationFrame(() => {
      if (valid === 'tema') settingsRuntime.renderThemeWheel();
      settingsRuntime.syncScrollbars();
    });
  }

  function setActivePrefTab(tabId, { updateUrl = true } = {}) {
    const valid = prefTabButtons.some((btn) => btn.dataset.prefTab === tabId)
      ? tabId
      : 'orientacion';
    settingsRuntime.activePrefTab = valid;

    for (const btn of prefTabButtons) {
      const match = btn.dataset.prefTab === valid;
      btn.classList.toggle('is-active', match);
      btn.setAttribute('aria-selected', match ? 'true' : 'false');
    }
    for (const pane of prefPanes) {
      pane.hidden = pane.dataset.prefPane !== valid;
    }

    if (updateUrl && typeof window !== 'undefined' && window.history?.replaceState) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('pref', valid);
        const nextUrl = url.toString();
        window.history.replaceState({}, '', nextUrl);
        syncShellHistoryUrl(nextUrl);
      } catch (_) {}
    }

    requestAnimationFrame(() => {
      settingsRuntime.syncScrollbars();
    });
  }

  for (const btn of navButtons) {
    btn.addEventListener('click', () => {
      setActiveSection(btn.dataset.settingsSection || 'preferencias');
    });
  }

  for (const btn of prefTabButtons) {
    btn.addEventListener('click', () => {
      setActivePrefTab(btn.dataset.prefTab || 'orientacion');
    });
  }

  return { setActiveSection, setActivePrefTab };
}
