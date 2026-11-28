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
import { bindRigControls } from './rigController.js';
import { bindPaintControls } from './paintController.js';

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
  bindRigControls();
  bindPaintControls();
  bindRenderPreviewModal();
}
