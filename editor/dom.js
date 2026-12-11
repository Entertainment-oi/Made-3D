import { saveOrDownloadBlob } from './deviceStorage.js';

export const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const DEFAULT_HUD_HINT = '';
export const PIVOT_HUD_HINT = '';
export const SCULPT_HUD_HINT = '';
export const EDIT_HUD_HINT = '';
export const EDIT_CUT_KNIFE_HINT = '';
export const EDIT_CUT_LOOP_HINT = '';

export const dom = {
  viewportWrap: el('viewport-wrap'),
  canvas: el('viewport'),
  editOverlay: el('edit-overlay'),
  sculptOverlay: el('sculpt-overlay'),
  paintOverlay: el('paint-overlay'),
  rigOverlay: el('rig-overlay'),

  // Topbar & Popovers
  btnNavScene: el('btn-nav-scene'),
  btnNavObject: el('btn-nav-object'),
  btnNavMode: el('btn-nav-mode'),
  modeBtnLabel: el('mode-btn-label'),
  btnRefreshCam: el('btn-refresh-camera'),
  btnNavTutorial: el('btn-nav-tutorial'),
  btnNavSettings: el('btn-nav-settings'),
  btnNavOutliner: el('btn-nav-outliner'),
  popoverBackdrop: el('popover-backdrop'),
  menuScene: el('menu-scene'),
  menuObject: el('menu-object'),
  menuMode: el('menu-mode'),
  menuSettings: el('menu-settings'),
  menuOutliner: el('menu-outliner'),
  btnCloseOutliner: el('btn-close-outliner'),
  btnExportSubToggle: el('btn-export-sub-toggle'),
  exportSubmenu: el('export-submenu'),

  // Edit Mode floating UI
  editSelBar: el('edit-sel-bar'),
  editToolBar: el('edit-tool-bar'),
  popEditExtrude: el('pop-edit-extrude'),
  btnEditExtrudeApply: el('btn-edit-extrude-apply'),
  editCutSubbar: el('edit-cut-subbar'),
  popEditSubdivide: el('pop-edit-subdivide'),
  btnEditSubdivideApply: el('btn-edit-subdivide-apply'),
  btnEditSmoothToggle: el('btn-edit-smooth-toggle'),
  popEditSmooth: el('pop-edit-smooth'),
  btnEditMergeToggle: el('btn-edit-merge-toggle'),
  popEditMerge: el('pop-edit-merge'),
  btnEditMergeMeshes: el('btn-edit-merge-meshes'),
  editMergeTargetsList: el('edit-merge-targets-list'),
  editWeldInterior: el('edit-weld-interior'),
  editWeldStitch: el('edit-weld-stitch'),
  editWeldRemesh: el('edit-weld-remesh'),
  editWeldSolidity: el('edit-weld-solidity'),
  editWeldSolidityNum: el('edit-weld-solidity-num'),
  editWeldSeamSmooth: el('edit-weld-seam-smooth'),
  editWeldSeamSmoothNum: el('edit-weld-seam-smooth-num'),
  btnEditMore: el('btn-edit-more'),
  popEditMore: el('pop-edit-more'),
  editTargetMesh: el('edit-target-mesh'),

  // Sculpt Mode floating UI
  sculptBrushBar: el('sculpt-brush-bar'),
  sculptParamsBar: el('sculpt-params-bar'),
  btnSculptMore: el('btn-sculpt-more'),
  popSculptMore: el('pop-sculpt-more'),
  sculptTargetMesh: el('sculpt-target-mesh'),

  // Paint Mode floating UI
  paintTopLeft: el('paint-top-left'),
  btnPaintMenu: el('btn-paint-menu'),
  paintManagerPopover: el('paint-manager-popover'),
  paintMgrOwner: el('paint-mgr-owner'),
  btnPaintMgrNewTex: el('btn-paint-mgr-new-tex'),
  btnPaintMgrClose: el('btn-paint-mgr-close'),
  paintGroupFilter: el('paint-group-filter'),
  btnPaintGroupAdd: el('btn-paint-group-add'),
  btnPaintGroupRename: el('btn-paint-group-rename'),
  btnPaintGroupDel: el('btn-paint-group-del'),
  paintMgrInlineForm: el('paint-mgr-inline-form'),
  paintMgrInlineInput: el('paint-mgr-inline-input'),
  btnPaintMgrInlineOk: el('btn-paint-mgr-inline-ok'),
  btnPaintMgrInlineCancel: el('btn-paint-mgr-inline-cancel'),
  paintAtlasSyncRow: el('paint-atlas-sync-row'),
  paintAtlasSyncText: el('paint-atlas-sync-text'),
  btnPaintAtlasSync: el('btn-paint-atlas-sync'),
  paintTexList: el('paint-tex-list'),

  paintBrushBar: el('paint-brush-bar'),
  paintParamsBar: el('paint-params-bar'),
  paintUvCard: el('paint-uv-card'),
  paintUvMiniCanvas: el('paint-uv-mini-canvas'),
  paintUvModal: el('paint-uv-modal'),
  paintUvLargeCanvas: el('paint-uv-large-canvas'),
  paintUvWireframe: el('paint-uv-wireframe'),
  paintUvMeta: el('paint-uv-meta'),
  paintUvSizePreset: el('paint-uv-size-preset'),
  paintUvWidth: el('paint-uv-width'),
  paintUvHeight: el('paint-uv-height'),
  btnPaintUvX: el('btn-paint-uv-x'),
  btnPaintUvClose: el('btn-paint-uv-close'),
  btnPaintUvDownload: el('btn-paint-uv-download'),
  btnPaintBrush: el('btn-paint-brush'),
  popPaintBrushes: el('pop-paint-brushes'),
  paintBrushPresetBadge: el('paint-brush-preset-badge'),
  btnPaintColor: el('btn-paint-color'),
  popPaintColor: el('pop-paint-color'),
  paintColorHexBadge: el('paint-color-hex-badge'),
  paintColorWheelWrap: el('paint-color-wheel-wrap'),
  paintColorWheel: el('paint-color-wheel'),
  paintWheelCursor: el('paint-wheel-cursor'),
  paintColorValue: el('paint-color-value'),
  paintColorValueNum: el('paint-color-value-num'),
  paintWheelSwatch: el('paint-wheel-swatch'),
  btnPaintMore: el('btn-paint-more'),
  popPaintMore: el('pop-paint-more'),
  paintColor: el('paint-color'),
  paintColorPreview: el('paint-color-preview'),
  paintHexInput: el('paint-hex-input'),
  paintPaletteGrid: el('paint-palette-grid'),
  paintRadius: el('paint-radius'),
  paintRadiusVal: el('paint-radius-val'),
  paintStrength: el('paint-strength'),
  paintStrengthVal: el('paint-strength-val'),
  paintHardness: el('paint-hardness'),
  paintHardnessVal: el('paint-hardness-val'),
  paintSymmetry: el('paint-symmetry'),
  paintMode: el('paint-mode'),
  paintResolution: el('paint-resolution'),
  paintFrontOnly: el('paint-front-only'),
  btnPaintFillAll: el('btn-paint-fill-all'),
  btnPaintClear: el('btn-paint-clear'),
  btnPaintCreateTex: el('btn-paint-create-tex'),
  paintTargetMesh: el('paint-target-mesh'),
  paintMeshInfo: el('paint-mesh-info'),
  paintTexSetupModal: el('paint-tex-setup-modal'),
  paintTexSetupMesh: el('paint-tex-setup-mesh'),
  paintTexNameInput: el('paint-tex-name-input'),
  paintTexGroupSelect: el('paint-tex-group-select'),
  btnPaintTexNewGroup: el('btn-paint-tex-new-group'),
  paintTexNewGroupRow: el('paint-tex-new-group-row'),
  paintTexNewGroupInput: el('paint-tex-new-group-input'),
  btnPaintTexNewGroupOk: el('btn-paint-tex-new-group-ok'),
  paintTexScopeRow: el('paint-tex-scope-row'),
  paintTexScopeDesc: el('paint-tex-scope-desc'),
  paintTexScopeFolder: el('paint-tex-scope-folder'),
  paintTexScopeSingle: el('paint-tex-scope-single'),
  paintTexSetupPreset: el('paint-tex-setup-preset'),
  paintTexSetupWidth: el('paint-tex-setup-width'),
  paintTexSetupHeight: el('paint-tex-setup-height'),
  paintTexBgColor: el('paint-tex-bg-color'),
  paintTexSetupSwatch: el('paint-tex-setup-swatch'),
  paintTexSetupBaseLabel: el('paint-tex-setup-base-label'),
  paintTexBgUv: el('paint-tex-bg-uv'),
  paintTexBgSolid: el('paint-tex-bg-solid'),
  paintTexBgTransparent: el('paint-tex-bg-transparent'),
  paintTexPreserveRow: el('paint-tex-preserve-row'),
  paintTexPreserveCheck: el('paint-tex-preserve-check'),
  btnPaintTexSetupX: el('btn-paint-tex-setup-x'),
  btnPaintTexSetupCancel: el('btn-paint-tex-setup-cancel'),
  btnPaintTexSetupConfirm: el('btn-paint-tex-setup-confirm'),

  // Rigging (Esqueleto) Mode floating UI
  rigToolBar: el('rig-tool-bar'),
  btnRigBone: el('btn-rig-bone'),
  btnRigMirror: el('btn-rig-mirror'),
  btnRigMagnet: el('btn-rig-magnet'),
  btnRigBind: el('btn-rig-bind'),
  btnRigWeights: el('btn-rig-weights'),
  rigWeightsBar: el('rig-weights-bar'),
  rigBrushSize: el('rig-brush-size'),
  rigBrushSizeVal: el('rig-brush-size-val'),
  rigBrushStrength: el('rig-brush-strength'),
  rigBrushStrengthVal: el('rig-brush-strength-val'),
  btnRigSmoothWeights: el('btn-rig-smooth-weights'),
  btnRigEraser: el('btn-rig-eraser'),
  rigIkBar: el('rig-ik-bar'),
  btnIkMirror: el('btn-ik-mirror'),
  btnIkAccept: el('btn-ik-accept'),
  btnIkCancel: el('btn-ik-cancel'),
  ikViewGizmo: el('ik-view-gizmo'),
  rigModeChoiceModal: el('rig-mode-choice-modal'),
  rigModeChoiceTitle: el('rig-mode-choice-title'),
  rigModeChoiceSub: el('rig-mode-choice-sub'),
  btnRigChoiceFk: el('btn-rig-choice-fk'),
  btnRigChoiceIk: el('btn-rig-choice-ik'),
  btnRigChoiceCancel: el('btn-rig-choice-cancel'),
  btnRigChoiceX: el('btn-rig-choice-x'),

  undoRedoBar: el('undo-redo-bar'),
  bottomDock: el('bottom-dock'),
  dockUndoSep: el('dock-undo-sep'),

  // Gizmo XYZ mini-panel & Bottom Dock
  gizmoXyzPanel: el('gizmo-xyz-panel'),
  gizmoXyzTitle: el('gizmo-xyz-title'),
  btnGizmoXyzClose: el('btn-gizmo-xyz-close'),
  gizmoValX: el('gizmo-val-x'),
  gizmoValY: el('gizmo-val-y'),
  gizmoValZ: el('gizmo-val-z'),
  btnDockDuplicate: el('btn-dock-duplicate'),

  btnResetCam: el('btn-reset-camera'),
  btnImportModel: el('btn-import-model'),
  fileInput: el('model-file-input'),
  dropOverlay: el('drop-overlay'),
  webglFallback: el('webgl-fallback'),
  webglFallbackMsg: el('webgl-fallback-msg'),
  btnRetryWebgl: el('btn-retry-webgl'),
  gizmoReadout: el('gizmo-readout'),

  btnSpace: el('btn-space'),
  btnSnap: el('btn-snap'),
  btnEditPivot: el('btn-edit-pivot'),
  btnUndo: el('btn-undo'),
  btnRedo: el('btn-redo'),
  btnToolbarDelete: el('btn-toolbar-delete'),

  sculptMeshInfo: el('sculpt-mesh-info'),
  btnSculptNewClay: el('btn-sculpt-new-clay'),
  btnSculptSubdivide: el('btn-sculpt-subdivide'),
  sculptSimplifyRatio: el('sculpt-simplify-ratio'),
  sculptSimplifyVal: el('sculpt-simplify-val'),
  btnSculptSimplify: el('btn-sculpt-simplify'),
  btnSculptClayMat: el('btn-sculpt-clay-mat'),
  sculptRadius: el('sculpt-radius'),
  sculptRadiusVal: el('sculpt-radius-val'),
  sculptStrength: el('sculpt-strength'),
  sculptStrengthVal: el('sculpt-strength-val'),
  sculptFalloff: el('sculpt-falloff'),
  sculptSymmetry: el('sculpt-symmetry'),
  sculptInvert: el('sculpt-invert'),
  sculptFrontOnly: el('sculpt-front-only'),

  objectList: el('object-list'),
  btnOutlinerNewFolder: el('btn-outliner-new-folder'),
  outlinerRootDrop: el('outliner-root-drop'),
  btnClearScene: el('btn-clear-scene'),
  exportScope: el('export-scope'),
  btnExportGlb: el('btn-export-glb'),
  btnExportGltf: el('btn-export-gltf'),
  btnExportObj: el('btn-export-obj'),
  btnExportMtl: el('btn-export-mtl'),
  loaderStatus: el('loader-status'),

  animGroup: el('animation-group'),
  animSelect: el('anim-clip-select'),
  btnAnimPlay: el('btn-anim-play'),
  btnAnimReset: el('btn-anim-reset'),

  objectEmpty: el('object-empty'),
  objectEditor: el('object-editor'),
  selectedName: el('selected-name'),
  selectedType: el('selected-type'),
  objVisible: el('obj-visible'),
  objParentRow: el('obj-parent-row'),
  objParentSelect: el('obj-parent-select'),
  btnObjUnparent: el('btn-obj-unparent'),
  audioGroup: el('audio-group'),
  audioVolume: el('audio-volume'),
  audioVolumeVal: el('audio-volume-val'),
  audioMuted: el('audio-muted'),
  audioInfo: el('audio-info'),
  btnAudioOpenAnim: el('btn-audio-open-anim'),
  folderGroup: el('folder-group'),
  folderSelectGroup: el('folder-select-group'),
  folderChildrenInfo: el('folder-children-info'),
  btnFolderUngroup: el('btn-folder-ungroup'),
  gizmoStyleSelect: el('gizmo-style-select'),
  btnFocusObj: el('btn-focus-obj'),
  btnDuplicateObj: el('btn-duplicate-obj'),
  btnDeleteObj: el('btn-delete-obj'),

  btnInspectorEditPivot: el('btn-inspector-edit-pivot'),
  btnPivotCenter: el('btn-pivot-center'),
  btnPivotBase: el('btn-pivot-base'),
  btnPivotReset: el('btn-pivot-reset'),

  subsurfGroup: el('subsurf-group'),
  btnSubsurfDec: el('btn-subsurf-dec'),
  btnSubsurfInc: el('btn-subsurf-inc'),
  subsurfLevelVal: el('subsurf-level-val'),
  subsurfLevelBadge: el('subsurf-level-badge'),
  subsurfSmoothness: el('subsurf-smoothness'),
  subsurfSmoothnessNum: el('subsurf-smoothness-num'),
  subsurfShowCage: el('subsurf-show-cage'),
  subsurfAlwaysCage: el('subsurf-always-cage'),
  subsurfSmoothShading: el('subsurf-smooth-shading'),
  btnObjEnterEdit: el('btn-obj-enter-edit'),
  btnSubsurfApply: el('btn-subsurf-apply'),
  objSimplifyBadge: el('obj-simplify-badge'),
  objSimplifyRatio: el('obj-simplify-ratio'),
  objSimplifyRatioVal: el('obj-simplify-ratio-val'),
  btnObjSimplify: el('btn-obj-simplify'),

  editMeshInfo: el('edit-mesh-info'),
  btnEditSelectAll: el('btn-edit-select-all'),
  btnEditInvert: el('btn-edit-invert'),
  btnEditClearSel: el('btn-edit-clear-sel'),
  btnEditMultiSelect: el('btn-edit-multi-select'),
  btnEditBoxSelect: el('btn-edit-box-select'),
  btnEditExtrude: el('btn-edit-extrude'),
  editExtrudeDist: el('edit-extrude-dist'),
  btnEditBevel: el('btn-edit-bevel'),
  editBevelWidth: el('edit-bevel-width'),
  editBevelSegments: el('edit-bevel-segments'),
  btnEditBridgeFill: el('btn-edit-bridge-fill'),
  btnEditMerge: el('btn-edit-merge'),
  editMergeDist: el('edit-merge-dist'),
  editCreaseRange: el('edit-crease-range'),
  editCreaseVal: el('edit-crease-val'),
  btnEditCutToggle: el('btn-edit-cut-toggle'),
  btnEditSubdivide: el('btn-edit-subdivide'),
  editSubdivideCuts: el('edit-subdivide-cuts'),
  btnEditDelete: el('btn-edit-delete'),
  btnEditSubsurfDec: el('btn-edit-subsurf-dec'),
  btnEditSubsurfInc: el('btn-edit-subsurf-inc'),
  editSubsurfVal: el('edit-subsurf-val'),
  editSubsurfBadge: el('edit-subsurf-badge'),
  editSubsurfSmoothness: el('edit-subsurf-smoothness'),
  editSubsurfSmoothnessNum: el('edit-subsurf-smoothness-num'),
  editSubsurfCage: el('edit-subsurf-cage'),
  editSubsurfAlwaysCage: el('edit-subsurf-always-cage'),
  editDensityBadge: el('edit-density-badge'),
  btnEditDensityDec: el('btn-edit-density-dec'),
  editDensityVal: el('edit-density-val'),
  btnEditDensityInc: el('btn-edit-density-inc'),
  editDensityScale: el('edit-density-scale'),
  editDensityScaleNum: el('edit-density-scale-num'),
  btnEditDensityApply: el('btn-edit-density-apply'),

  textGroup: el('text-group'),
  textContent: el('text-content'),
  textFont: el('text-font'),
  textBold: el('text-bold'),
  textItalic: el('text-italic'),
  textAlign: el('text-align'),
  textSize: el('text-size'),
  textSizeVal: el('text-size-val'),
  textDepth: el('text-depth'),
  textDepthVal: el('text-depth-val'),
  textSpacing: el('text-spacing'),
  textSpacingVal: el('text-spacing-val'),

  materialGroup: el('material-group'),
  matNodeStatusBar: el('mat-node-status-bar'),
  matNodeStatusText: el('mat-node-status-text'),
  btnMatRemoveShader: el('btn-mat-remove-shader'),
  matShaderType: el('mat-shader-type'),
  matColor: el('mat-color'),
  matTexturePreset: el('mat-texture-preset'),
  matTextureState: el('mat-texture-state'),
  btnMatTextureUpload: el('btn-mat-texture-upload'),
  btnMatTextureClear: el('btn-mat-texture-clear'),
  btnMatEditMedia: el('btn-mat-edit-media'),
  rowMatShininess: el('row-mat-shininess'),
  matShininess: el('mat-shininess'),
  matShininessVal: el('mat-shininess-val'),
  rowMatSpecular: el('row-mat-specular'),
  matSpecular: el('mat-specular'),
  matSpecularVal: el('mat-specular-val'),
  matPbrBlock: el('mat-pbr-block'),
  matPbr: el('mat-pbr'),
  matPbrControls: el('mat-pbr-controls'),
  matRoughness: el('mat-roughness'),
  matRoughnessVal: el('mat-roughness-val'),
  matMetalness: el('mat-metalness'),
  matMetalnessVal: el('mat-metalness-val'),
  matNormalScale: el('mat-normal-scale'),
  matNormalScaleVal: el('mat-normal-scale-val'),
  matAoIntensity: el('mat-ao-intensity'),
  matAoIntensityVal: el('mat-ao-intensity-val'),
  matEnvIntensity: el('mat-env-intensity'),
  matEnvIntensityVal: el('mat-env-intensity-val'),
  matMapsSection: el('mat-maps-section'),
  matMapFileInput: el('mat-map-file-input'),
  rowMatAlphaMode: el('row-mat-alpha-mode'),
  matAlphaMode: el('mat-alpha-mode'),
  rowMatAlphaTest: el('row-mat-alpha-test'),
  matAlphaTest: el('mat-alpha-test'),
  matAlphaTestVal: el('mat-alpha-test-val'),
  matOpacity: el('mat-opacity'),
  matOpacityVal: el('mat-opacity-val'),
  rowMatSide: el('row-mat-side'),
  matSide: el('mat-side'),
  matWireframe: el('mat-wireframe'),
  objCastShadow: el('obj-cast-shadow'),
  objReceiveShadow: el('obj-receive-shadow'),
  objAutoSpin: el('obj-auto-spin'),
  shaderParams: el('shader-params'),
  matToonSteps: el('mat-toon-steps'),
  matToonStepsVal: el('mat-toon-steps-val'),
  matToonInk: el('mat-toon-ink'),
  matToonInkVal: el('mat-toon-ink-val'),
  matToonRim: el('mat-toon-rim'),
  matToonRimVal: el('mat-toon-rim-val'),
  matToonShadow: el('mat-toon-shadow'),
  matHoloDensity: el('mat-holo-density'),
  matHoloDensityVal: el('mat-holo-density-val'),
  matHoloGlitch: el('mat-holo-glitch'),
  matHoloGlitchVal: el('mat-holo-glitch-val'),
  matMatcapGloss: el('mat-matcap-gloss'),
  matMatcapGlossVal: el('mat-matcap-gloss-val'),
  matMatcapMetal: el('mat-matcap-metal'),
  matMatcapMetalVal: el('mat-matcap-metal-val'),
  matFresnelIntensity: el('mat-fresnel-intensity'),
  matFresnelIntensityVal: el('mat-fresnel-intensity-val'),
  matFresnelIrid: el('mat-fresnel-irid'),
  matFresnelIridVal: el('mat-fresnel-irid-val'),
  matFresnelRim: el('mat-fresnel-rim'),
  matDissolveAuto: el('mat-dissolve-auto'),
  rowDissolveProgress: el('row-dissolve-progress'),
  matDissolveProgress: el('mat-dissolve-progress'),
  matDissolveProgressVal: el('mat-dissolve-progress-val'),
  matDissolveEdge: el('mat-dissolve-edge'),
  matNodeShaderSelect: el('mat-node-shader-select'),
  btnMatOpenShaderEditor: el('btn-mat-open-shader-editor'),
  btnMatApplyShaderScene: el('btn-mat-apply-shader-scene'),

  // Editor de Shaders por nodos
  shaderEditorPanel: el('shader-editor-panel'),
  shaderTopbar: el('shader-topbar'),
  btnShaderNew: el('btn-shader-new'),
  shaderActiveLabel: el('shader-active-label'),
  btnShaderMenu: el('btn-shader-menu'),
  shaderManagerPopover: el('shader-manager-popover'),
  shaderMgrTarget: el('shader-mgr-target'),
  btnShaderMgrCreate: el('btn-shader-mgr-create'),
  btnShaderMgrClose: el('btn-shader-mgr-close'),
  shaderManagerList: el('shader-manager-list'),
  btnShaderTogglePreview: el('btn-shader-toggle-preview'),
  btnShaderSwapSides: el('btn-shader-swap-sides'),
  btnShaderTogglePanel: el('btn-shader-toggle-panel'),
  btnShaderRestorePreview: el('btn-shader-restore-preview'),
  btnShaderRestorePanel: el('btn-shader-restore-panel'),
  shaderSplitResizer: el('shader-split-resizer'),
  btnShaderAddNode: el('btn-shader-add-node'),
  btnShaderTemplates: el('btn-shader-templates'),
  btnShaderUndo: el('btn-shader-undo'),
  btnShaderRedo: el('btn-shader-redo'),
  btnShaderDelNode: el('btn-shader-del-node'),
  btnShaderZoomOut: el('btn-shader-zoom-out'),
  btnShaderFit: el('btn-shader-fit'),
  btnShaderZoomIn: el('btn-shader-zoom-in'),
  shaderObjectStatus: el('shader-object-status'),
  shaderStatusBadge: el('shader-status-badge'),
  btnShaderCode: el('btn-shader-code'),
  shaderNodeStage: el('shader-node-stage'),
  popShaderAddNode: el('pop-shader-add-node'),
  shaderAddSearch: el('shader-add-search'),
  shaderAddNodeList: el('shader-add-node-list'),
  popShaderTemplates: el('pop-shader-templates'),
  shaderTemplatesList: el('shader-templates-list'),
  shaderCodeModal: el('shader-code-modal'),
  shaderCodeTitle: el('shader-code-title'),
  btnShaderCodeX: el('btn-shader-code-x'),
  btnCodeTabGlsl: el('btn-code-tab-glsl'),
  btnCodeTabWgsl: el('btn-code-tab-wgsl'),
  shaderCodePre: el('shader-code-pre'),
  btnShaderCodeCopy: el('btn-shader-code-copy'),
  btnShaderCodeClose: el('btn-shader-code-close'),

  lightObjGroup: el('light-obj-group'),
  selLightEnabled: el('sel-light-enabled'),
  selLightColor: el('sel-light-color'),
  selLightIntensity: el('sel-light-intensity'),
  selLightIntensityVal: el('sel-light-intensity-val'),
  selLightPointFields: el('sel-light-point-fields'),
  selLightDistance: el('sel-light-distance'),
  selLightDistanceVal: el('sel-light-distance-val'),
  selLightDecay: el('sel-light-decay'),
  selLightDecayVal: el('sel-light-decay-val'),
  selLightSpotFields: el('sel-light-spot-fields'),
  selLightAngle: el('sel-light-angle'),
  selLightAngleVal: el('sel-light-angle-val'),
  selLightPenumbra: el('sel-light-penumbra'),
  selLightPenumbraVal: el('sel-light-penumbra-val'),
  selLightDirFields: el('sel-light-dir-fields'),
  selLightShadows: el('sel-light-shadows'),
  selLightShadowSoft: el('sel-light-shadow-soft'),
  selLightShadowSoftVal: el('sel-light-shadow-soft-val'),

  particlesGroup: el('particles-group'),
  selParticlesEnabled: el('sel-particles-enabled'),
  selParticlesPreset: el('sel-particles-preset'),
  selParticlesShape: el('sel-particles-shape'),
  selParticlesEmitterShape: el('sel-particles-emitter-shape'),
  selParticlesRadius: el('sel-particles-radius'),
  selParticlesRadiusVal: el('sel-particles-radius-val'),
  selParticlesColor: el('sel-particles-color'),
  selParticlesOpacity: el('sel-particles-opacity'),
  selParticlesOpacityVal: el('sel-particles-opacity-val'),
  selParticlesBlending: el('sel-particles-blending'),
  selParticlesRate: el('sel-particles-rate'),
  selParticlesRateVal: el('sel-particles-rate-val'),
  selParticlesMax: el('sel-particles-max'),
  selParticlesMaxVal: el('sel-particles-max-val'),
  selParticlesLifetime: el('sel-particles-lifetime'),
  selParticlesLifetimeVal: el('sel-particles-lifetime-val'),
  selParticlesSize: el('sel-particles-size'),
  selParticlesSizeVal: el('sel-particles-size-val'),
  selParticlesSizeEnd: el('sel-particles-size-end'),
  selParticlesSizeEndVal: el('sel-particles-size-end-val'),
  selParticlesSpeed: el('sel-particles-speed'),
  selParticlesSpeedVal: el('sel-particles-speed-val'),
  selParticlesSpread: el('sel-particles-spread'),
  selParticlesSpreadVal: el('sel-particles-spread-val'),
  selParticlesGravity: el('sel-particles-gravity'),
  selParticlesGravityVal: el('sel-particles-gravity-val'),
  selParticlesTurbulence: el('sel-particles-turbulence'),
  selParticlesTurbulenceVal: el('sel-particles-turbulence-val'),
  selParticlesWorldSpace: el('sel-particles-world-space'),
  btnParticlesReset: el('btn-particles-reset'),
  btnParticlesOpenShader: el('btn-particles-open-shader'),

  envPreset: el('env-preset'),
  envIntensity: el('env-intensity'),
  envIntensityVal: el('env-intensity-val'),
  btnEnvUpload: el('btn-env-upload'),
  btnEnvClear: el('btn-env-clear'),
  envFileInput: el('env-file-input'),

  dirEnabled: el('dir-enabled'),
  dirIntensity: el('dir-intensity'),
  dirIntensityVal: el('dir-intensity-val'),
  dirColor: el('dir-color'),
  dirShadows: el('dir-shadows'),
  dirShadowRes: el('dir-shadow-res'),
  dirShadowResVal: el('dir-shadow-res-val'),
  dirShadowSoft: el('dir-shadow-soft'),
  dirShadowSoftVal: el('dir-shadow-soft-val'),
  dirOrbit: el('dir-orbit'),
  pointIntensity: el('point-intensity'),
  pointIntensityVal: el('point-intensity-val'),
  pointColor: el('point-color'),
  pointShadows: el('point-shadows'),
  ambIntensity: el('amb-intensity'),
  ambIntensityVal: el('amb-intensity-val'),
  neutralLighting: el('neutral-lighting'),
  fogEnabled: el('fog-enabled'),
  fogFar: el('fog-far'),
  fogFarVal: el('fog-far-val'),
  bgMode: el('bg-mode'),
  bgColorRow: el('bg-color-row'),
  bgColor: el('bg-color'),
  gridVisible: el('grid-visible'),
  floorVisible: el('floor-visible'),
  cameraType: el('camera-type'),
  fovRow: el('fov-row'),
  cameraFov: el('camera-fov'),
  cameraFovVal: el('camera-fov-val'),
  renderQuality: el('render-quality'),
  renderBackend: el('render-backend'),

  cameraViewfinder: el('camera-viewfinder'),
  vfMaskTop: el('vf-mask-top'),
  vfMaskBottom: el('vf-mask-bottom'),
  vfMaskLeft: el('vf-mask-left'),
  vfMaskRight: el('vf-mask-right'),
  vfFrame: el('vf-frame'),
  vfThirds: el('vf-thirds'),
  vfLabel: el('vf-label'),
  btnVfRender: el('btn-vf-render'),
  btnVfVideo: el('btn-vf-video'),
  btnVfLock: el('btn-vf-lock'),
  btnVfExit: el('btn-vf-exit'),
  recIndicator: el('rec-indicator'),
  recIndicatorText: el('rec-indicator-text'),

  cameraGroup: el('camera-group'),
  btnCamEnter: el('btn-cam-enter'),
  btnCamAlign: el('btn-cam-align'),
  sceneCamFov: el('scene-cam-fov'),
  sceneCamFovVal: el('scene-cam-fov-val'),
  sceneCamPreset: el('scene-cam-preset'),
  sceneCamWidth: el('scene-cam-width'),
  sceneCamHeight: el('scene-cam-height'),
  sceneCamFormat: el('scene-cam-format'),
  sceneCamThirds: el('scene-cam-thirds'),
  sceneCamIncludeGrid: el('scene-cam-include-grid'),
  sceneCamLock: el('scene-cam-lock'),
  btnCamRender: el('btn-cam-render'),
  sceneCamFps: el('scene-cam-fps'),
  sceneCamDuration: el('scene-cam-duration'),
  sceneCamVideoFormat: el('scene-cam-video-format'),
  sceneCamVideoMode: el('scene-cam-video-mode'),
  btnCamVideo: el('btn-cam-video'),

  // Botón rápido "ver cámara"
  btnViewCameraQuick: el('btn-view-camera-quick'),

  // Modo Animación
  animTopLeft: el('anim-top-left'),
  btnAnimMenu: el('btn-anim-menu'),
  animManagerPopover: el('anim-manager-popover'),
  animMgrOwner: el('anim-mgr-owner'),
  btnAnimCreate: el('btn-anim-create'),
  btnAnimMgrClose: el('btn-anim-mgr-close'),
  animManagerList: el('anim-manager-list'),
  animTimeline: el('anim-timeline'),
  animTlResize: el('anim-tl-resize'),
  animTlClipLabel: el('anim-tl-clip-label'),
  animVideoTools: el('anim-video-tools'),
  btnMediaTrackSwitch: el('btn-media-track-switch'),
  btnVideoSplit: el('btn-video-split'),
  btnVideoCut: el('btn-video-cut'),
  btnVideoCloseGaps: el('btn-video-close-gaps'),
  btnVideoMute: el('btn-video-mute'),
  btnVideoChroma: el('btn-video-chroma'),
  btnTlKeyframe: el('btn-tl-keyframe'),
  btnTlZoomIn: el('btn-tl-zoom-in'),
  btnTlZoomOut: el('btn-tl-zoom-out'),
  btnTlZero: el('btn-tl-zero'),
  btnTlPrevKf: el('btn-tl-prev-kf'),
  btnTlPlay: el('btn-tl-play'),
  btnTlNextKf: el('btn-tl-next-kf'),
  btnTlCurve: el('btn-tl-curve'),
  animCurvePopover: el('anim-curve-popover'),
  btnTlMore: el('btn-tl-more'),
  animSettingsPopover: el('anim-settings-popover'),
  animSetSpeed: el('anim-set-speed'),
  animSetSpeedVal: el('anim-set-speed-val'),
  animSetDuration: el('anim-set-duration'),
  animSetLoop: el('anim-set-loop'),
  animSetAutokey: el('anim-set-autokey'),
  animSetSnap: el('anim-set-snap'),
  animTlTrackWrap: el('anim-tl-track-wrap'),
  animTlCanvas: el('anim-tl-canvas'),
  animKfMenu: el('anim-kf-menu'),

  // Modal vista previa render
  renderPreviewModal: el('render-preview-modal'),
  renderPreviewTitle: el('render-preview-title'),
  btnRenderPreviewX: el('btn-render-preview-x'),
  renderPreviewImg: el('render-preview-img'),
  renderPreviewVideo: el('render-preview-video'),
  renderPreviewMeta: el('render-preview-meta'),
  btnRenderPreviewClose: el('btn-render-preview-close'),
  btnRenderPreviewDownload: el('btn-render-preview-download'),

  // Modal opciones de exportación
  exportOptionsModal: el('export-options-modal'),
  exportOptTitle: el('export-opt-title'),
  btnExportOptX: el('btn-export-opt-x'),
  exportOptScope: el('export-opt-scope'),
  exportOptTargetRow: el('export-opt-target-row'),
  exportOptTarget: el('export-opt-target'),
  rowExportOptRigging: el('row-export-opt-rigging'),
  exportOptRigging: el('export-opt-rigging'),
  rowExportOptTextures: el('row-export-opt-textures'),
  exportOptTextures: el('export-opt-textures'),
  rowExportOptAnimations: el('row-export-opt-animations'),
  exportOptAnimations: el('export-opt-animations'),
  exportOptOptimizeSection: el('export-opt-optimize-section'),
  rowExportOptOptimize: el('row-export-opt-optimize'),
  exportOptOptimize: el('export-opt-optimize'),
  rowExportOptDraco: el('row-export-opt-draco'),
  exportOptDraco: el('export-opt-draco'),
  exportOptAnimWrap: el('export-opt-anim-wrap'),
  exportAnimDesc: el('export-anim-desc'),
  btnExportOptAnimAll: el('btn-export-opt-anim-all'),
  btnExportOptAnimNone: el('btn-export-opt-anim-none'),
  exportOptAnimList: el('export-opt-anim-list'),
  btnExportOptCancel: el('btn-export-opt-cancel'),
  btnExportOptConfirm: el('btn-export-opt-confirm'),

  // Modo móvil horizontal 90°
  btnMobileLandscape: el('btn-mobile-landscape'),
  mobileLandscapeState: el('mobile-landscape-state'),
  mobileRotateModal: el('mobile-rotate-modal'),
  mobileRotateCountdown: el('mobile-rotate-countdown'),
  btnMobileRotateCancel: el('btn-mobile-rotate-cancel'),
  btnMobileRotateNow: el('btn-mobile-rotate-now'),

  // Mini-editor Imagen / Video (Chroma Key + Opacidad)
  mediaEditorModal: el('media-editor-modal'),
  mediaEditorTitle: el('media-editor-title'),
  btnMediaX: el('btn-media-x'),
  mediaPreviewCanvas: el('media-preview-canvas'),
  mediaVideoControls: el('media-video-controls'),
  btnMediaVideoPlay: el('btn-media-video-play'),
  mediaVideoScrub: el('media-video-scrub'),
  mediaVideoTime: el('media-video-time'),
  mediaCustomColorRow: el('media-custom-color-row'),
  mediaCustomColor: el('media-custom-color'),
  mediaChromaSliders: el('media-chroma-sliders'),
  mediaTolerance: el('media-tolerance'),
  mediaToleranceVal: el('media-tolerance-val'),
  mediaSoftness: el('media-softness'),
  mediaSoftnessVal: el('media-softness-val'),
  mediaOpacity: el('media-opacity'),
  mediaOpacityVal: el('media-opacity-val'),
  mediaTargetSection: el('media-target-section'),
  mediaTargetPlane: el('media-target-plane'),
  mediaTargetTexture: el('media-target-texture'),
  mediaExtractAudioRow: el('media-extract-audio-row'),
  mediaExtractAudioCheck: el('media-extract-audio-check'),
  mediaExtractAudioLabel: el('media-extract-audio-label'),
  mediaOpenAnimRow: el('media-open-anim-row'),
  mediaOpenAnimCheck: el('media-open-anim-check'),
  btnMediaCancel: el('btn-media-cancel'),
  btnMediaConfirm: el('btn-media-confirm'),

  // Mini-submenu contextual del visor (mantener presionado)
  viewportContextMenu: el('viewport-context-menu'),
  btnCtxNeutral: el('btn-ctx-neutral'),
  ctxNeutralBadge: el('ctx-neutral-badge'),
  btnCtxSun: el('btn-ctx-sun'),
  ctxSunBadge: el('ctx-sun-badge'),
  btnCtxShadows: el('btn-ctx-shadows'),
  ctxShadowsBadge: el('ctx-shadows-badge'),
  btnCtxEnv: el('btn-ctx-env'),
  ctxEnvBadge: el('ctx-env-badge'),
  btnCtxFloor: el('btn-ctx-floor'),
  ctxFloorBadge: el('ctx-floor-badge'),
  btnCtxGrid: el('btn-ctx-grid'),
  ctxGridBadge: el('ctx-grid-badge'),
  btnCtxResetCam: el('btn-ctx-reset-cam'),
};

let _statusTimer = 0;
export function setStatus(msg, isError = false) {
  if (!dom.loaderStatus) return;
  clearTimeout(_statusTimer);
  if (!msg) {
    dom.loaderStatus.hidden = true;
    dom.loaderStatus.textContent = '';
    return;
  }
  dom.loaderStatus.hidden = false;
  dom.loaderStatus.textContent = msg;
  dom.loaderStatus.style.color = isError ? '#fca5a5' : 'var(--accent-ink, #fde68a)';
  _statusTimer = setTimeout(() => {
    if (dom.loaderStatus) {
      dom.loaderStatus.hidden = true;
    }
  }, isError ? 5200 : 3800);
}

/**
 * Une clic simple + doble tap (ratón y táctil) sin disparos dobles.
 * Si waitSingle = true, espera a descartar el segundo tap antes de ejecutar onSingle.
 */
export function bindDoubleTap(button, onSingle, onDouble, { delayMs = 270, waitSingle = false, beforeTap = null } = {}) {
  if (!button) return;
  let lastTapAt = 0;
  let singleTimer = 0;
  button.addEventListener('click', (e) => {
    if (beforeTap && beforeTap(e) === true) {
      lastTapAt = 0;
      clearTimeout(singleTimer);
      return;
    }
    const now = performance.now();
    const isDouble = now - lastTapAt <= delayMs;
    if (isDouble) {
      lastTapAt = 0;
      clearTimeout(singleTimer);
      onDouble?.(e);
      return;
    }
    lastTapAt = now;
    if (waitSingle) {
      clearTimeout(singleTimer);
      singleTimer = setTimeout(() => {
        onSingle?.(e);
      }, delayMs);
    } else {
      onSingle?.(e);
    }
  });
}

export function showFallback(message) {
  if (dom.webglFallbackMsg) dom.webglFallbackMsg.textContent = message;
  if (dom.webglFallback) dom.webglFallback.hidden = false;
}

export function hideFallback() {
  if (dom.webglFallback) dom.webglFallback.hidden = true;
}

export function downloadBlob(blob, filename) {
  void saveOrDownloadBlob(blob, filename, {
    subfolder: 'exportaciones',
    requestPermission: true,
    onSavedToFolder: (res) => {
      setStatus(`Guardado en carpeta (${res.path})`);
    },
  });
}

export function updateReadout() {
  if (!dom.gizmoReadout) return;
  dom.gizmoReadout.hidden = true;
  dom.gizmoReadout.textContent = '';
}

export function syncMeshTargetSelect(selectEl, targets, activeMesh, emptyLabel = 'Sin mallas') {
  if (!selectEl) return;
  const list = Array.isArray(targets) ? targets : [];
  selectEl.innerHTML = '';
  if (!list.length) {
    if (typeof document !== 'undefined') {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = emptyLabel;
      selectEl.appendChild(opt);
    }
    selectEl.disabled = true;
    return;
  }
  selectEl.disabled = false;
  for (let i = 0; i < list.length; i++) {
    const mesh = list[i];
    if (!mesh || typeof document === 'undefined') continue;
    const opt = document.createElement('option');
    opt.value = String(mesh.id ?? i);
    opt.textContent = mesh.name || `Malla #${mesh.id ?? i + 1}`;
    opt.selected = mesh === activeMesh;
    selectEl.appendChild(opt);
  }
}
