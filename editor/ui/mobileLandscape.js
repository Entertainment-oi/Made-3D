import { isMobilePhoneDevice, getVisibleViewportSize } from '../../made3d.module.js';
import { syncSafeAreaInsets } from './safeArea.js';

const STORAGE_KEY = 'made3d_mobile_landscape_90';

function readSavedPreference() {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function writeSavedPreference(enabled) {
  try {
    if (enabled) localStorage.setItem(STORAGE_KEY, '1');
    else localStorage.removeItem(STORAGE_KEY);
  } catch (_) {
    /* ignore */
  }
}

/**
 * Controlador compartido para el giro de 90° en dispositivos móviles (usado por Gestor de Proyectos y Estudio).
 */
export function createMobileLandscapeController({
  btnToggle = null,
  btnVertical = null,
  btnHorizontal = null,
  stateLabel = null,
  deviceHintEl = null,
  modal = null,
  countdownEl = null,
  btnNow = null,
  btnCancel = null,
  beforeActivateNotice = null,
  onSyncLayout = null,
  onStatus = null,
  desktopTitle = 'Solo disponible en teléfonos móviles',
  activeTitle = 'Volver al modo vertical normal',
  inactiveTitle = 'Girar la web 90 grados a modo horizontal',
} = {}) {
  let mobileLandscapeEnabled = isMobilePhoneDevice() && readSavedPreference();
  let rotateTimer = 0;
  let countdownInterval = 0;

  const clearRotateNoticeTimers = () => {
    if (rotateTimer) {
      clearTimeout(rotateTimer);
      rotateTimer = 0;
    }
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = 0;
    }
  };

  const closeNotice = () => {
    clearRotateNoticeTimers();
    if (modal) modal.hidden = true;
  };

  const getLayoutEditorPreviewMode = () => {
    try {
      const val = new URLSearchParams(window.location.search).get('layoutEditor');
      return val === 'horizontal' || val === 'vertical' ? val : '';
    } catch (_) {
      return '';
    }
  };

  const syncCssRotation = ({ notifyLayout = true } = {}) => {
    const html = document.documentElement;
    const isPhone = isMobilePhoneDevice();
    if (!isPhone && mobileLandscapeEnabled) {
      mobileLandscapeEnabled = false;
    }
    const leMode = getLayoutEditorPreviewMode();
    const forceHorizontal = isPhone && leMode === 'horizontal';
    const forceVertical = isPhone && leMode === 'vertical';
    const vp = getVisibleViewportSize(window, document);
    const isPortrait = vp.width > 0 && vp.height > 0 ? vp.isPortrait : window.innerWidth <= window.innerHeight;
    const shouldCssRotate = Boolean(
      isPhone && !forceVertical && (mobileLandscapeEnabled || forceHorizontal) && isPortrait
    );
    const hadRotate = html.classList.contains('is-mobile-landscape-90');
    html.classList.toggle('is-mobile-landscape-90', shouldCssRotate);
    syncSafeAreaInsets({ isPhoneOverride: isPhone });

    if (notifyLayout && typeof onSyncLayout === 'function') {
      onSyncLayout(shouldCssRotate, hadRotate);
    }
    if (hadRotate !== shouldCssRotate) {
      window.dispatchEvent(new Event('resize'));
    }
    return shouldCssRotate;
  };

  const syncButtonAvailability = () => {
    const isPhone = isMobilePhoneDevice();
    if (!isPhone && mobileLandscapeEnabled) {
      mobileLandscapeEnabled = false;
      closeNotice();
      document.documentElement.classList.remove('is-mobile-landscape-90');
      if (typeof onSyncLayout === 'function') {
        onSyncLayout(false, true);
      }
    }
    if (btnToggle) {
      btnToggle.disabled = !isPhone;
      btnToggle.classList.toggle('is-active', isPhone && mobileLandscapeEnabled);
      btnToggle.setAttribute('aria-pressed', isPhone && mobileLandscapeEnabled ? 'true' : 'false');
      btnToggle.title = !isPhone ? desktopTitle : mobileLandscapeEnabled ? activeTitle : inactiveTitle;
    }
    if (btnVertical) {
      btnVertical.disabled = !isPhone;
      const isVerticalActive = !isPhone || !mobileLandscapeEnabled;
      btnVertical.classList.toggle('is-active', isVerticalActive);
      btnVertical.setAttribute('aria-pressed', isVerticalActive ? 'true' : 'false');
      btnVertical.title = !isPhone ? 'En laptops permanece siempre en vertical' : 'Usar modo vertical';
    }
    if (btnHorizontal) {
      btnHorizontal.disabled = !isPhone;
      const isHorizontalActive = isPhone && mobileLandscapeEnabled;
      btnHorizontal.classList.toggle('is-active', isHorizontalActive);
      btnHorizontal.setAttribute('aria-pressed', isHorizontalActive ? 'true' : 'false');
      btnHorizontal.title = !isPhone ? desktopTitle : inactiveTitle;
    }
    if (stateLabel) {
      stateLabel.textContent = !isPhone
        ? 'Solo teléfono'
        : mobileLandscapeEnabled
        ? 'Horizontal (90°)'
        : 'Vertical';
    }
    if (deviceHintEl) {
      deviceHintEl.textContent = !isPhone
        ? 'En laptops y escritorio la vista permanece siempre en vertical. El cambio entre horizontal y vertical solo se habilita en teléfonos móviles.'
        : mobileLandscapeEnabled
        ? 'Modo horizontal móvil (90°) activo. Puedes volver a vertical cuando quieras.'
        : 'Teléfono detectado: elige vertical u horizontal (90°).';
    }
  };

  const activate = async ({ fromUserClick = false, silent = false } = {}) => {
    if (!isMobilePhoneDevice()) {
      closeNotice();
      syncButtonAvailability();
      return;
    }
    closeNotice();
    mobileLandscapeEnabled = true;
    writeSavedPreference(true);
    syncButtonAvailability();

    if (fromUserClick) {
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          try {
            await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
          } catch (_) {
            await document.documentElement.requestFullscreen();
          }
        }
        if (document.fullscreenElement && typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('made3d_was_fullscreen', '1');
        }
      } catch (_) {}
      try {
        if (screen.orientation && typeof screen.orientation.lock === 'function') {
          await screen.orientation.lock('landscape');
        }
      } catch (_) {}
    }

    syncCssRotation();
    if (fromUserClick && typeof window !== 'undefined') {
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => syncSafeAreaInsets({ isPhoneOverride: true }));
      }
      if (typeof setTimeout === 'function') {
        setTimeout(() => syncSafeAreaInsets({ isPhoneOverride: true }), 250);
      }
    }
    if (!silent && typeof onStatus === 'function') {
      onStatus('Modo horizontal móvil (90°) activado.');
    }
  };

  const disable = ({ silent = false } = {}) => {
    closeNotice();
    mobileLandscapeEnabled = false;
    writeSavedPreference(false);
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('made3d_was_fullscreen');
      }
    } catch (_) {}
    try {
      if (screen.orientation && typeof screen.orientation.unlock === 'function') {
        screen.orientation.unlock();
      }
    } catch (_) {}
    try {
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        document.exitFullscreen().catch(() => {});
      }
    } catch (_) {}
    syncButtonAvailability();
    syncCssRotation();
    if (!silent && typeof onStatus === 'function') {
      onStatus('Modo vertical activado.');
    }
  };

  const openNotice = () => {
    if (!isMobilePhoneDevice()) return;
    if (typeof beforeActivateNotice === 'function') {
      beforeActivateNotice();
    }
    clearRotateNoticeTimers();
    if (!modal) {
      void activate({ fromUserClick: true });
      return;
    }
    let secondsLeft = 2;
    if (countdownEl) {
      countdownEl.textContent = `Girando automáticamente en ${secondsLeft} s...`;
    }
    modal.hidden = false;
    countdownInterval = setInterval(() => {
      secondsLeft = Math.max(0, secondsLeft - 1);
      if (countdownEl) {
        countdownEl.textContent =
          secondsLeft > 0 ? `Girando automáticamente en ${secondsLeft} s...` : 'Girando a modo horizontal...';
      }
    }, 850);
    rotateTimer = setTimeout(() => {
      void activate({ fromUserClick: false });
    }, 1700);
  };

  btnToggle?.addEventListener('click', () => {
    if (!isMobilePhoneDevice()) {
      syncButtonAvailability();
      return;
    }
    if (mobileLandscapeEnabled) {
      disable();
    } else {
      openNotice();
    }
  });

  btnVertical?.addEventListener('click', () => {
    if (!isMobilePhoneDevice()) {
      syncButtonAvailability();
      return;
    }
    if (mobileLandscapeEnabled) {
      disable();
    } else {
      syncButtonAvailability();
    }
  });

  btnHorizontal?.addEventListener('click', () => {
    if (!isMobilePhoneDevice()) {
      syncButtonAvailability();
      return;
    }
    if (!mobileLandscapeEnabled) {
      openNotice();
    }
  });

  btnNow?.addEventListener('click', () => {
    void activate({ fromUserClick: true });
  });
  btnCancel?.addEventListener('click', closeNotice);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeNotice();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.hidden) {
      closeNotice();
    }
  });

  const syncFromStorage = ({ syncLayout = true } = {}) => {
    const nextEnabled = isMobilePhoneDevice() && readSavedPreference();
    mobileLandscapeEnabled = nextEnabled;
    syncButtonAvailability();
    return syncCssRotation({ notifyLayout: syncLayout });
  };

  const handleViewportChange = () => {
    syncButtonAvailability();
    syncCssRotation();
  };
  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('orientationchange', handleViewportChange);
  window.visualViewport?.addEventListener?.('resize', handleViewportChange);
  window.addEventListener('pageshow', () => syncFromStorage());
  window.addEventListener('focus', () => syncFromStorage());
  window.addEventListener('pagehide', () => clearRotateNoticeTimers());
  document.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncFromStorage();
    }
  });
  window.addEventListener('storage', (e) => {
    if (!e || !e.key || e.key === STORAGE_KEY) {
      syncFromStorage();
    }
  });
  if (typeof window.matchMedia === 'function') {
    const coarseMq = window.matchMedia('(pointer: coarse)');
    coarseMq.addEventListener?.('change', handleViewportChange);
  }

  syncButtonAvailability();
  syncCssRotation();

  return {
    isEnabled: () => mobileLandscapeEnabled,
    getDeviceState: () => ({
      isPhone: isMobilePhoneDevice(),
      landscape90: mobileLandscapeEnabled,
      isCssRotated: document.documentElement.classList.contains('is-mobile-landscape-90'),
    }),
    syncCssRotation,
    syncButtonAvailability,
    syncFromStorage,
    activate,
    disable,
    openNotice,
    closeNotice,
  };
}
