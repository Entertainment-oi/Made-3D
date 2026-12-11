import { bindRenderPreviewModal } from './cameraView.js';
import {
  closeAllPopovers,
  openPopover,
  switchTab,
  syncAppModeUI,
  syncViewCameraQuickBtn,
  bindPopoverNav,
} from './ui/popovers.js';
import { renderObjectList, bindOutlinerActions } from './ui/outliner.js';
import {
  syncGizmoXyzPanel,
  syncTransformInputs,
  bindGizmoControls,
} from './ui/gizmoPanel.js';
import {
  switchObjectSubtab,
  syncSelectedUI,
  syncAnimatedInspectorValues,
  bindObjectInspector,
} from './ui/objectInspector.js';
import { bindSettingsPanel, syncAnimatedSettingsLights } from './ui/settingsPanel.js';
import { bindViewportContextMenu, syncViewportContextMenu } from './ui/viewportMenu.js';
import { bindShortcutsAndModes } from './ui/shortcuts.js';
import { bindRangeControls } from './ui/rangeControls.js';
import { bindWebControls } from './ui/webControls.js';
import { bindVirtualKeyboard } from './ui/virtualKeyboard.js';
import { bindScrollbars } from './ui/scrollbars.js';
import { bindRigControls } from './rigController.js';
import { bindPaintControls } from './paintController.js';
import { initUvEditorUI } from './paint/uvEditor.js';
import { registerShaderCallbacks, bindShaderController } from './shaderController.js';

export {
  closeAllPopovers,
  openPopover,
  switchTab,
  syncAppModeUI,
  syncViewCameraQuickBtn,
  renderObjectList,
  syncGizmoXyzPanel,
  syncTransformInputs,
  switchObjectSubtab,
  syncSelectedUI,
  syncAnimatedInspectorValues,
  syncAnimatedSettingsLights,
  syncViewportContextMenu,
};

export function bindUI() {
  bindPopoverNav();
  bindOutlinerActions();
  bindGizmoControls();
  bindObjectInspector();
  bindSettingsPanel();
  bindViewportContextMenu();
  bindShortcutsAndModes();
  bindRangeControls();
  bindWebControls();
  bindVirtualKeyboard();
  bindScrollbars(
    [
      '.top-popover.popover-mode .menu-stack',
      '.popover-body',
      '.popover-scroll',
      '#sculpt-brush-bar',
      '#paint-brush-bar',
      '#rig-tool-bar',
      '.studio-modal-card',
      '#export-opt-anim-list',
    ],
    { axis: 'y' }
  );
  bindScrollbars('#rig-weights-bar', { axis: 'y', showRail: false, touchPanAlways: true });
  bindScrollbars(['.bottom-dock', '.popover-subtabs'], { axis: 'x', edgeOffset: 1 });
  bindScrollbars(['#topbar-left', '#topbar-right'], { axis: 'x', showRail: false, touchPanAlways: true });
  bindRigControls();
  bindPaintControls();
  initUvEditorUI();
  registerShaderCallbacks({
    syncMaterialUI: syncSelectedUI,
    syncPopoverMode: syncAppModeUI,
  });
  bindShaderController();
  bindRenderPreviewModal();
}
