import { VERSION } from '../../made3d.module.js';
import { showToast } from './state.js';

export function initInfoSection() {
  const versionText = `v${VERSION || '0.1.0'} Beta`;
  const heroVersionEl = document.getElementById('info-app-version');
  const detailVersionEl = document.getElementById('info-detail-version');
  if (heroVersionEl) heroVersionEl.textContent = versionText;
  if (detailVersionEl) detailVersionEl.textContent = versionText;

  const copyBtn = document.getElementById('btn-info-copy-creator');
  copyBtn?.addEventListener('click', async () => {
    const creator = 'Entertainment-oi';
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(creator);
        showToast(`Usuario "${creator}" copiado al portapapeles.`);
        return;
      }
    } catch (_) {}

    try {
      const tmp = document.createElement('textarea');
      tmp.value = creator;
      tmp.setAttribute('readonly', 'true');
      tmp.style.position = 'fixed';
      tmp.style.opacity = '0';
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
      showToast(`Usuario "${creator}" copiado.`);
    } catch (_) {
      showToast('No se pudo copiar automáticamente: Entertainment-oi', true);
    }
  });
}
