import { saveOrDownloadBlob } from './deviceStorage.js';

export const el = (id) =>
  typeof document !== 'undefined' && typeof document.getElementById === 'function'
    ? document.getElementById(id)
    : null;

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

const DOM_IDS = {
  viewportWrap: 'viewport-wrap',
  canvas: 'viewport',
  editOverlay: 'edit-overlay',
  sculptOverlay: 'sculpt-overlay',
  paintOverlay: 'paint-overlay',
  rigOverlay: 'rig-overlay',

  // Topbar & Popovers
  btnNavScene: 'btn-nav-scene',
  btnNavObject: 'btn-nav-object',
  btnNavMode: 'btn-nav-mode',
  modeBtnLabel: 'mode-btn-label',
  btnRefreshCam: 'btn-refresh-camera',
  btnNavTutorial: 'btn-nav-tutorial',
  btnNavSettings: 'btn-nav-settings',
  btnNavOutliner: 'btn-nav-outliner',
  popoverBackdrop: 'popover-backdrop',
  menuScene: 'menu-scene',
  sceneSaveDropZone: 'scene-save-drop-zone',
  sceneSecMyThings: 'scene-sec-mythings',
  sceneMyThingsDropzone: 'scene-mythings-dropzone',
  sceneMyThingsList: 'scene-mythings-list',
  saveMyThingModal: 'save-my-thing-modal',
  saveMyThingTitle: 'save-my-thing-title',
  saveMyThingPreview: 'save-mything-preview',
  saveMyThingKind: 'save-mything-kind',
  saveMyThingSummary: 'save-mything-summary',
  saveMyThingNameInput: 'save-mything-name',
  btnSaveMyThingX: 'btn-save-mything-x',
  btnSaveMyThingCancel: 'btn-save-mything-cancel',
  btnSaveMyThingConfirm: 'btn-save-mything-confirm',
  menuObject: 'menu-object',
  menuMode: 'menu-mode',
  menuSettings: 'menu-settings',
  menuOutliner: 'menu-outliner',
  btnCloseOutliner: 'btn-close-outliner',
  btnExportSubToggle: 'btn-export-sub-toggle',
  exportSubmenu: 'export-submenu',

  // Edit Mode floating UI
  editSelBar: 'edit-sel-bar',
  editToolBar: 'edit-tool-bar',
  popEditExtrude: 'pop-edit-extrude',
  btnEditExtrudeApply: 'btn-edit-extrude-apply',
  editCutSubbar: 'edit-cut-subbar',
  popEditSubdivide: 'pop-edit-subdivide',
  btnEditSubdivideApply: 'btn-edit-subdivide-apply',
  btnEditSmoothToggle: 'btn-edit-smooth-toggle',
  popEditSmooth: 'pop-edit-smooth',
  btnEditMergeToggle: 'btn-edit-merge-toggle',
  popEditMerge: 'pop-edit-merge',
  btnEditMergeMeshes: 'btn-edit-merge-meshes',
  editMergeTargetsList: 'edit-merge-targets-list',
  editWeldInterior: 'edit-weld-interior',
  editWeldStitch: 'edit-weld-stitch',
  editWeldRemesh: 'edit-weld-remesh',
  editWeldSolidity: 'edit-weld-solidity',
  editWeldSolidityNum: 'edit-weld-solidity-num',
  editWeldSeamSmooth: 'edit-weld-seam-smooth',
  editWeldSeamSmoothNum: 'edit-weld-seam-smooth-num',
  btnEditMore: 'btn-edit-more',
  popEditMore: 'pop-edit-more',
  editTargetMesh: 'edit-target-mesh',

  // Sculpt Mode floating UI
  sculptBrushBar: 'sculpt-brush-bar',
  sculptParamsBar: 'sculpt-params-bar',
  btnSculptMore: 'btn-sculpt-more',
  popSculptMore: 'pop-sculpt-more',
  sculptTargetMesh: 'sculpt-target-mesh',

  // Paint Mode floating UI
  paintTopLeft: 'paint-top-left',
  btnPaintMenu: 'btn-paint-menu',
  paintManagerPopover: 'paint-manager-popover',
  paintMgrOwner: 'paint-mgr-owner',
  btnPaintMgrNewTex: 'btn-paint-mgr-new-tex',
  btnPaintMgrClose: 'btn-paint-mgr-close',
  btnPaintFolderAdd: 'btn-paint-folder-add',
  paintTexRootDrop: 'paint-tex-root-drop',
  paintMgrInlineForm: 'paint-mgr-inline-form',
  paintMgrInlineInput: 'paint-mgr-inline-input',
  btnPaintMgrInlineOk: 'btn-paint-mgr-inline-ok',
  btnPaintMgrInlineCancel: 'btn-paint-mgr-inline-cancel',
  paintAtlasSyncRow: 'paint-atlas-sync-row',
  paintAtlasSyncText: 'paint-atlas-sync-text',
  btnPaintAtlasSync: 'btn-paint-atlas-sync',
  paintTexList: 'paint-tex-list',

  paintBrushBar: 'paint-brush-bar',
  paintParamsBar: 'paint-params-bar',
  paintUvCard: 'paint-uv-card',
  paintUvMiniCanvas: 'paint-uv-mini-canvas',
  paintUvModal: 'paint-uv-modal',
  paintUvLargeCanvas: 'paint-uv-large-canvas',
  paintUvWireframe: 'paint-uv-wireframe',
  paintUvMeta: 'paint-uv-meta',
  paintUvSizePreset: 'paint-uv-size-preset',
  paintUvWidth: 'paint-uv-width',
  paintUvHeight: 'paint-uv-height',
  btnPaintUvX: 'btn-paint-uv-x',
  btnPaintUvClose: 'btn-paint-uv-close',
  btnPaintUvDownload: 'btn-paint-uv-download',
  btnPaintBrush: 'btn-paint-brush',
  popPaintBrushes: 'pop-paint-brushes',
  paintBrushPresetBadge: 'paint-brush-preset-badge',
  btnPaintColor: 'btn-paint-color',
  popPaintColor: 'pop-paint-color',
  paintColorHexBadge: 'paint-color-hex-badge',
  paintColorWheelWrap: 'paint-color-wheel-wrap',
  paintColorWheel: 'paint-color-wheel',
  paintWheelCursor: 'paint-wheel-cursor',
  paintColorValue: 'paint-color-value',
  paintColorValueNum: 'paint-color-value-num',
  paintWheelSwatch: 'paint-wheel-swatch',
  btnPaintMore: 'btn-paint-more',
  popPaintMore: 'pop-paint-more',
  paintColor: 'paint-color',
  paintColorPreview: 'paint-color-preview',
  paintHexInput: 'paint-hex-input',
  paintPaletteGrid: 'paint-palette-grid',
  paintRadius: 'paint-radius',
  paintRadiusVal: 'paint-radius-val',
  paintStrength: 'paint-strength',
  paintStrengthVal: 'paint-strength-val',
  paintHardness: 'paint-hardness',
  paintHardnessVal: 'paint-hardness-val',
  paintSymmetry: 'paint-symmetry',
  paintMode: 'paint-mode',
  paintResolution: 'paint-resolution',
  paintFrontOnly: 'paint-front-only',
  btnPaintFillAll: 'btn-paint-fill-all',
  btnPaintClear: 'btn-paint-clear',
  btnPaintCreateTex: 'btn-paint-create-tex',
  btnPaintEditUv: 'btn-paint-edit-uv',
  paintTargetMesh: 'paint-target-mesh',
  paintMeshInfo: 'paint-mesh-info',
  paintTexSetupModal: 'paint-tex-setup-modal',
  paintTexSetupMesh: 'paint-tex-setup-mesh',
  paintTexNameInput: 'paint-tex-name-input',
  paintTexScopeRow: 'paint-tex-scope-row',
  paintTexScopeDesc: 'paint-tex-scope-desc',
  paintTexScopeFolder: 'paint-tex-scope-folder',
  paintTexScopeSingle: 'paint-tex-scope-single',
  paintTexSetupPreset: 'paint-tex-setup-preset',
  paintTexSetupWidth: 'paint-tex-setup-width',
  paintTexSetupHeight: 'paint-tex-setup-height',
  paintTexBgColor: 'paint-tex-bg-color',
  paintTexSetupSwatch: 'paint-tex-setup-swatch',
  paintTexSetupBaseLabel: 'paint-tex-setup-base-label',
  paintTexBgUv: 'paint-tex-bg-uv',
  paintTexBgSolid: 'paint-tex-bg-solid',
  paintTexBgTransparent: 'paint-tex-bg-transparent',
  paintTexPreserveRow: 'paint-tex-preserve-row',
  paintTexPreserveCheck: 'paint-tex-preserve-check',
  btnPaintTexSetupX: 'btn-paint-tex-setup-x',
  btnPaintTexSetupCancel: 'btn-paint-tex-setup-cancel',
  btnPaintTexSetupConfirm: 'btn-paint-tex-setup-confirm',

  // Editor interactivo de UV
  uvSplitResizer: 'uv-split-resizer',
  uvEditorPanel: 'uv-editor-panel',
  uvModeBadge: 'uv-mode-badge',
  btnUvToggle3d: 'btn-uv-toggle-3d',
  btnUvSwapSides: 'btn-uv-swap-sides',
  btnUvTogglePanel: 'btn-uv-toggle-panel',
  btnUvCancel: 'btn-uv-cancel',
  btnUvDone: 'btn-uv-done',
  btnUvRestore3d: 'btn-uv-restore-3d',
  btnUvRestorePanel: 'btn-uv-restore-panel',
  btnUvZoomOut: 'btn-uv-zoom-out',
  btnUvFit: 'btn-uv-fit',
  btnUvZoomIn: 'btn-uv-zoom-in',
  btnUvCarryPaint: 'btn-uv-carry-paint',
  btnUvSelAll: 'btn-uv-sel-all',
  btnUvSelNone: 'btn-uv-sel-none',
  btnUvSelInv: 'btn-uv-sel-inv',
  btnUvAutoRepack: 'btn-uv-auto-repack',
  uvStageWrap: 'uv-stage-wrap',
  uvEditorCanvas: 'uv-editor-canvas',
  uvStatusBar: 'uv-status-bar',
  uvModeChoiceModal: 'uv-mode-choice-modal',
  uvModeChoiceSub: 'uv-mode-choice-sub',
  btnUvChoiceIsland: 'btn-uv-choice-island',
  btnUvChoiceTriangle: 'btn-uv-choice-triangle',
  btnUvChoiceCancel: 'btn-uv-choice-cancel',
  btnUvChoiceX: 'btn-uv-choice-x',
  uvRepackModal: 'uv-repack-modal',
  btnUvRepackKeep: 'btn-uv-repack-keep',
  btnUvRepackFresh: 'btn-uv-repack-fresh',
  btnUvRepackCancel: 'btn-uv-repack-cancel',
  btnUvRepackX: 'btn-uv-repack-x',

  // Rigging (Esqueleto) Mode floating UI
  rigToolBar: 'rig-tool-bar',
  btnRigBone: 'btn-rig-bone',
  btnRigMirror: 'btn-rig-mirror',
  btnRigMagnet: 'btn-rig-magnet',
  btnRigBind: 'btn-rig-bind',
  btnRigWeights: 'btn-rig-weights',
  rigWeightsBar: 'rig-weights-bar',
  rigBrushSize: 'rig-brush-size',
  rigBrushSizeVal: 'rig-brush-size-val',
  rigBrushStrength: 'rig-brush-strength',
  rigBrushStrengthVal: 'rig-brush-strength-val',
  btnRigSmoothWeights: 'btn-rig-smooth-weights',
  btnRigEraser: 'btn-rig-eraser',
  rigIkBar: 'rig-ik-bar',
  btnIkMirror: 'btn-ik-mirror',
  btnIkAccept: 'btn-ik-accept',
  btnIkCancel: 'btn-ik-cancel',
  ikViewGizmo: 'ik-view-gizmo',
  rigModeChoiceModal: 'rig-mode-choice-modal',
  rigModeChoiceTitle: 'rig-mode-choice-title',
  rigModeChoiceSub: 'rig-mode-choice-sub',
  btnRigChoiceFk: 'btn-rig-choice-fk',
  btnRigChoiceIk: 'btn-rig-choice-ik',
  btnRigChoiceCancel: 'btn-rig-choice-cancel',
  btnRigChoiceX: 'btn-rig-choice-x',

  undoRedoBar: 'undo-redo-bar',
  bottomDock: 'bottom-dock',
  dockUndoSep: 'dock-undo-sep',

  // Gizmo XYZ mini-panel & Bottom Dock
  gizmoXyzPanel: 'gizmo-xyz-panel',
  gizmoXyzTitle: 'gizmo-xyz-title',
  btnGizmoXyzClose: 'btn-gizmo-xyz-close',
  gizmoValX: 'gizmo-val-x',
  gizmoValY: 'gizmo-val-y',
  gizmoValZ: 'gizmo-val-z',
  btnDockDuplicate: 'btn-dock-duplicate',

  btnResetCam: 'btn-reset-camera',
  btnImportModel: 'btn-import-model',
  fileInput: 'model-file-input',
  dropOverlay: 'drop-overlay',
  webglFallback: 'webgl-fallback',
  webglFallbackMsg: 'webgl-fallback-msg',
  btnRetryWebgl: 'btn-retry-webgl',
  gizmoReadout: 'gizmo-readout',

  btnSpace: 'btn-space',
  btnSnap: 'btn-snap',
  btnEditPivot: 'btn-edit-pivot',
  btnUndo: 'btn-undo',
  btnRedo: 'btn-redo',
  btnToolbarDelete: 'btn-toolbar-delete',

  sculptMeshInfo: 'sculpt-mesh-info',
  btnSculptNewClay: 'btn-sculpt-new-clay',
  btnSculptSubdivide: 'btn-sculpt-subdivide',
  sculptSimplifyRatio: 'sculpt-simplify-ratio',
  sculptSimplifyVal: 'sculpt-simplify-val',
  btnSculptSimplify: 'btn-sculpt-simplify',
  btnSculptClayMat: 'btn-sculpt-clay-mat',
  sculptRadius: 'sculpt-radius',
  sculptRadiusVal: 'sculpt-radius-val',
  sculptStrength: 'sculpt-strength',
  sculptStrengthVal: 'sculpt-strength-val',
  sculptFalloff: 'sculpt-falloff',
  sculptSymmetry: 'sculpt-symmetry',
  sculptInvert: 'sculpt-invert',
  sculptFrontOnly: 'sculpt-front-only',

  objectList: 'object-list',
  btnOutlinerNewFolder: 'btn-outliner-new-folder',
  outlinerRootDrop: 'outliner-root-drop',
  btnClearScene: 'btn-clear-scene',
  exportScope: 'export-scope',
  btnExportGlb: 'btn-export-glb',
  btnExportGltf: 'btn-export-gltf',
  btnExportObj: 'btn-export-obj',
  btnExportMtl: 'btn-export-mtl',
  loaderStatus: 'loader-status',

  animGroup: 'animation-group',
  animSelect: 'anim-clip-select',
  btnAnimPlay: 'btn-anim-play',
  btnAnimReset: 'btn-anim-reset',

  objectEmpty: 'object-empty',
  objectEditor: 'object-editor',
  selectedName: 'selected-name',
  selectedType: 'selected-type',
  objVisible: 'obj-visible',
  objParentRow: 'obj-parent-row',
  objParentSelect: 'obj-parent-select',
  btnObjUnparent: 'btn-obj-unparent',
  audioGroup: 'audio-group',
  audioVolume: 'audio-volume',
  audioVolumeVal: 'audio-volume-val',
  audioMuted: 'audio-muted',
  audioInfo: 'audio-info',
  btnAudioOpenAnim: 'btn-audio-open-anim',
  folderGroup: 'folder-group',
  folderSelectGroup: 'folder-select-group',
  folderChildrenInfo: 'folder-children-info',
  btnFolderUngroup: 'btn-folder-ungroup',
  gizmoStyleSelect: 'gizmo-style-select',
  btnFocusObj: 'btn-focus-obj',
  btnDuplicateObj: 'btn-duplicate-obj',
  btnDeleteObj: 'btn-delete-obj',

  btnInspectorEditPivot: 'btn-inspector-edit-pivot',
  btnPivotCenter: 'btn-pivot-center',
  btnPivotBase: 'btn-pivot-base',
  btnPivotReset: 'btn-pivot-reset',

  subsurfGroup: 'subsurf-group',
  btnSubsurfDec: 'btn-subsurf-dec',
  btnSubsurfInc: 'btn-subsurf-inc',
  subsurfLevelVal: 'subsurf-level-val',
  subsurfLevelBadge: 'subsurf-level-badge',
  subsurfSmoothness: 'subsurf-smoothness',
  subsurfSmoothnessNum: 'subsurf-smoothness-num',
  subsurfShowCage: 'subsurf-show-cage',
  subsurfAlwaysCage: 'subsurf-always-cage',
  subsurfSmoothShading: 'subsurf-smooth-shading',
  btnObjEnterEdit: 'btn-obj-enter-edit',
  btnSubsurfApply: 'btn-subsurf-apply',
  objSimplifyBadge: 'obj-simplify-badge',
  objSimplifyRatio: 'obj-simplify-ratio',
  objSimplifyRatioVal: 'obj-simplify-ratio-val',
  btnObjSimplify: 'btn-obj-simplify',

  // Shape Keys / Formas
  tabBtnObjShapes: 'tab-btn-obj-shapes',
  shapesGroup: 'shapes-group',
  shapesCountBadge: 'shapes-count-badge',
  btnShapeAdd: 'btn-shape-add',
  shapeCreateBox: 'shape-create-box',
  shapeNewName: 'shape-new-name',
  btnShapeCreateConfirm: 'btn-shape-create-confirm',
  btnShapeCreateCancel: 'btn-shape-create-cancel',
  shapesList: 'shapes-list',
  shapeKeyDetail: 'shape-key-detail',
  btnShapeDetailBack: 'btn-shape-detail-back',
  shapeDetailBackIcon: 'shape-detail-back-icon',
  shapeDetailName: 'shape-detail-name',
  shapeDetailBadge: 'shape-detail-badge',
  shapeDetailWeightSection: 'shape-detail-weight-section',
  shapeDetailWeight: 'shape-detail-weight',
  shapeDetailWeightVal: 'shape-detail-weight-val',
  shapeDetailWeightPresets: 'shape-detail-weight-presets',
  btnShapeDetailKeyframe: 'btn-shape-detail-keyframe',
  shapeDetailModeHint: 'shape-detail-mode-hint',
  btnShapeDetailModeSculpt: 'btn-shape-detail-mode-sculpt',
  btnShapeDetailModeEdit: 'btn-shape-detail-mode-edit',
  btnShapeDetailEdit: 'btn-shape-detail-edit',
  shapeDetailSaveRow: 'shape-detail-save-row',
  btnShapeDetailSave: 'btn-shape-detail-save',
  btnShapeDetailCancel: 'btn-shape-detail-cancel',
  btnShapeDetailDup: 'btn-shape-detail-dup',
  btnShapeDetailMirror: 'btn-shape-detail-mirror',
  btnShapeDetailReset: 'btn-shape-detail-reset',
  btnShapeDetailDelete: 'btn-shape-detail-delete',
  shapeEditBanner: 'shape-edit-banner',
  shapeBannerMain: 'shape-banner-main',
  shapeEditBannerName: 'shape-edit-banner-name',
  btnShapeBannerSculpt: 'btn-shape-banner-sculpt',
  btnShapeBannerEdit: 'btn-shape-banner-edit',
  btnShapeBannerSave: 'btn-shape-banner-save',
  btnShapeBannerCancel: 'btn-shape-banner-cancel',
  shapeBannerConfirm: 'shape-banner-confirm',
  btnShapeBannerConfirmSave: 'btn-shape-banner-confirm-save',
  btnShapeBannerConfirmDiscard: 'btn-shape-banner-confirm-discard',
  btnShapeBannerConfirmKeep: 'btn-shape-banner-confirm-keep',

  editMeshInfo: 'edit-mesh-info',
  btnEditSelectAll: 'btn-edit-select-all',
  btnEditInvert: 'btn-edit-invert',
  btnEditClearSel: 'btn-edit-clear-sel',
  btnEditMultiSelect: 'btn-edit-multi-select',
  btnEditBoxSelect: 'btn-edit-box-select',
  btnEditExtrude: 'btn-edit-extrude',
  editExtrudeDist: 'edit-extrude-dist',
  btnEditBevel: 'btn-edit-bevel',
  editBevelWidth: 'edit-bevel-width',
  editBevelSegments: 'edit-bevel-segments',
  btnEditBridgeFill: 'btn-edit-bridge-fill',
  btnEditMerge: 'btn-edit-merge',
  editMergeDist: 'edit-merge-dist',
  editCreaseRange: 'edit-crease-range',
  editCreaseVal: 'edit-crease-val',
  btnEditCutToggle: 'btn-edit-cut-toggle',
  editSnapDivision: 'edit-snap-division',
  editFreeTopologyCut: 'edit-free-topology-cut',
  btnEditMoreFreeCut: 'btn-edit-more-free-cut',
  btnEditSubdivide: 'btn-edit-subdivide',
  editSubdivideCuts: 'edit-subdivide-cuts',
  btnEditDelete: 'btn-edit-delete',
  btnEditSubsurfDec: 'btn-edit-subsurf-dec',
  btnEditSubsurfInc: 'btn-edit-subsurf-inc',
  editSubsurfVal: 'edit-subsurf-val',
  editSubsurfBadge: 'edit-subsurf-badge',
  editSubsurfSmoothness: 'edit-subsurf-smoothness',
  editSubsurfSmoothnessNum: 'edit-subsurf-smoothness-num',
  editSubsurfCage: 'edit-subsurf-cage',
  editSubsurfAlwaysCage: 'edit-subsurf-always-cage',
  editDensityBadge: 'edit-density-badge',
  btnEditDensityDec: 'btn-edit-density-dec',
  editDensityVal: 'edit-density-val',
  btnEditDensityInc: 'btn-edit-density-inc',
  editDensityScale: 'edit-density-scale',
  editDensityScaleNum: 'edit-density-scale-num',
  btnEditDensityApply: 'btn-edit-density-apply',

  textGroup: 'text-group',
  textContent: 'text-content',
  textFont: 'text-font',
  textBold: 'text-bold',
  textItalic: 'text-italic',
  textAlign: 'text-align',
  textSize: 'text-size',
  textSizeVal: 'text-size-val',
  textDepth: 'text-depth',
  textDepthVal: 'text-depth-val',
  textSpacing: 'text-spacing',
  textSpacingVal: 'text-spacing-val',

  materialGroup: 'material-group',
  matNodeStatusBar: 'mat-node-status-bar',
  matNodeStatusText: 'mat-node-status-text',
  btnMatRemoveShader: 'btn-mat-remove-shader',
  matShaderType: 'mat-shader-type',
  matColor: 'mat-color',
  matTexturePreset: 'mat-texture-preset',
  matTextureState: 'mat-texture-state',
  btnMatTextureUpload: 'btn-mat-texture-upload',
  btnMatTextureClear: 'btn-mat-texture-clear',
  btnMatEditMedia: 'btn-mat-edit-media',
  rowMatShininess: 'row-mat-shininess',
  matShininess: 'mat-shininess',
  matShininessVal: 'mat-shininess-val',
  rowMatSpecular: 'row-mat-specular',
  matSpecular: 'mat-specular',
  matSpecularVal: 'mat-specular-val',
  matPbrBlock: 'mat-pbr-block',
  matPbr: 'mat-pbr',
  matPbrControls: 'mat-pbr-controls',
  matRoughness: 'mat-roughness',
  matRoughnessVal: 'mat-roughness-val',
  matMetalness: 'mat-metalness',
  matMetalnessVal: 'mat-metalness-val',
  matNormalScale: 'mat-normal-scale',
  matNormalScaleVal: 'mat-normal-scale-val',
  matAoIntensity: 'mat-ao-intensity',
  matAoIntensityVal: 'mat-ao-intensity-val',
  matEnvIntensity: 'mat-env-intensity',
  matEnvIntensityVal: 'mat-env-intensity-val',
  matMapsSection: 'mat-maps-section',
  matMapFileInput: 'mat-map-file-input',
  rowMatAlphaMode: 'row-mat-alpha-mode',
  matAlphaMode: 'mat-alpha-mode',
  rowMatAlphaTest: 'row-mat-alpha-test',
  matAlphaTest: 'mat-alpha-test',
  matAlphaTestVal: 'mat-alpha-test-val',
  matOpacity: 'mat-opacity',
  matOpacityVal: 'mat-opacity-val',
  rowMatSide: 'row-mat-side',
  matSide: 'mat-side',
  matWireframe: 'mat-wireframe',
  objCastShadow: 'obj-cast-shadow',
  objReceiveShadow: 'obj-receive-shadow',
  objAutoSpin: 'obj-auto-spin',
  shaderParams: 'shader-params',
  matToonSteps: 'mat-toon-steps',
  matToonStepsVal: 'mat-toon-steps-val',
  matToonInk: 'mat-toon-ink',
  matToonInkVal: 'mat-toon-ink-val',
  matToonRim: 'mat-toon-rim',
  matToonRimVal: 'mat-toon-rim-val',
  matToonShadow: 'mat-toon-shadow',
  matHoloDensity: 'mat-holo-density',
  matHoloDensityVal: 'mat-holo-density-val',
  matHoloGlitch: 'mat-holo-glitch',
  matHoloGlitchVal: 'mat-holo-glitch-val',
  matMatcapGloss: 'mat-matcap-gloss',
  matMatcapGlossVal: 'mat-matcap-gloss-val',
  matMatcapMetal: 'mat-matcap-metal',
  matMatcapMetalVal: 'mat-matcap-metal-val',
  matFresnelIntensity: 'mat-fresnel-intensity',
  matFresnelIntensityVal: 'mat-fresnel-intensity-val',
  matFresnelIrid: 'mat-fresnel-irid',
  matFresnelIridVal: 'mat-fresnel-irid-val',
  matFresnelRim: 'mat-fresnel-rim',
  matDissolveAuto: 'mat-dissolve-auto',
  rowDissolveProgress: 'row-dissolve-progress',
  matDissolveProgress: 'mat-dissolve-progress',
  matDissolveProgressVal: 'mat-dissolve-progress-val',
  matDissolveEdge: 'mat-dissolve-edge',
  matMirrorReflectivity: 'mat-mirror-reflectivity',
  matMirrorReflectivityVal: 'mat-mirror-reflectivity-val',
  matMirrorRoughness: 'mat-mirror-roughness',
  matMirrorRoughnessVal: 'mat-mirror-roughness-val',
  matMirrorFresnel: 'mat-mirror-fresnel',
  matMirrorFresnelVal: 'mat-mirror-fresnel-val',
  matMirrorDistortion: 'mat-mirror-distortion',
  matMirrorDistortionVal: 'mat-mirror-distortion-val',
  matMirrorMode: 'mat-mirror-mode',
  matMirrorResolution: 'mat-mirror-resolution',
  matNodeShaderSelect: 'mat-node-shader-select',
  btnMatOpenShaderEditor: 'btn-mat-open-shader-editor',
  btnMatApplyShaderScene: 'btn-mat-apply-shader-scene',

  // Editor de Shaders por nodos
  shaderEditorPanel: 'shader-editor-panel',
  shaderTopbar: 'shader-topbar',
  btnShaderNew: 'btn-shader-new',
  shaderActiveLabel: 'shader-active-label',
  btnShaderMenu: 'btn-shader-menu',
  shaderManagerPopover: 'shader-manager-popover',
  shaderMgrTarget: 'shader-mgr-target',
  btnShaderMgrCreate: 'btn-shader-mgr-create',
  btnShaderMgrClose: 'btn-shader-mgr-close',
  shaderManagerList: 'shader-manager-list',
  btnShaderTogglePreview: 'btn-shader-toggle-preview',
  btnShaderSwapSides: 'btn-shader-swap-sides',
  btnShaderTogglePanel: 'btn-shader-toggle-panel',
  btnShaderRestorePreview: 'btn-shader-restore-preview',
  btnShaderRestorePanel: 'btn-shader-restore-panel',
  shaderSplitResizer: 'shader-split-resizer',
  btnShaderAddNode: 'btn-shader-add-node',
  btnShaderTemplates: 'btn-shader-templates',
  btnShaderUndo: 'btn-shader-undo',
  btnShaderRedo: 'btn-shader-redo',
  btnShaderDelNode: 'btn-shader-del-node',
  btnShaderZoomOut: 'btn-shader-zoom-out',
  btnShaderFit: 'btn-shader-fit',
  btnShaderZoomIn: 'btn-shader-zoom-in',
  shaderObjectStatus: 'shader-object-status',
  shaderStatusBadge: 'shader-status-badge',
  btnShaderCode: 'btn-shader-code',
  shaderNodeStage: 'shader-node-stage',
  popShaderAddNode: 'pop-shader-add-node',
  shaderAddSearch: 'shader-add-search',
  shaderAddNodeList: 'shader-add-node-list',
  popShaderTemplates: 'pop-shader-templates',
  shaderTemplatesList: 'shader-templates-list',
  shaderCodeModal: 'shader-code-modal',
  shaderCodeTitle: 'shader-code-title',
  btnShaderCodeX: 'btn-shader-code-x',
  btnCodeTabGlsl: 'btn-code-tab-glsl',
  btnCodeTabWgsl: 'btn-code-tab-wgsl',
  shaderCodePre: 'shader-code-pre',
  btnShaderCodeCopy: 'btn-shader-code-copy',
  btnShaderCodeClose: 'btn-shader-code-close',

  lightObjGroup: 'light-obj-group',
  selLightEnabled: 'sel-light-enabled',
  selLightColor: 'sel-light-color',
  selLightIntensity: 'sel-light-intensity',
  selLightIntensityVal: 'sel-light-intensity-val',
  selLightPointFields: 'sel-light-point-fields',
  selLightDistance: 'sel-light-distance',
  selLightDistanceVal: 'sel-light-distance-val',
  selLightDecay: 'sel-light-decay',
  selLightDecayVal: 'sel-light-decay-val',
  selLightSpotFields: 'sel-light-spot-fields',
  selLightAngle: 'sel-light-angle',
  selLightAngleVal: 'sel-light-angle-val',
  selLightPenumbra: 'sel-light-penumbra',
  selLightPenumbraVal: 'sel-light-penumbra-val',
  selLightDirFields: 'sel-light-dir-fields',
  selLightShadows: 'sel-light-shadows',
  selLightShadowSoft: 'sel-light-shadow-soft',
  selLightShadowSoftVal: 'sel-light-shadow-soft-val',

  particlesGroup: 'particles-group',
  selParticlesEnabled: 'sel-particles-enabled',
  selParticlesPreset: 'sel-particles-preset',
  selParticlesShape: 'sel-particles-shape',
  selParticlesEmitterShape: 'sel-particles-emitter-shape',
  selParticlesRadius: 'sel-particles-radius',
  selParticlesRadiusVal: 'sel-particles-radius-val',
  selParticlesColor: 'sel-particles-color',
  selParticlesOpacity: 'sel-particles-opacity',
  selParticlesOpacityVal: 'sel-particles-opacity-val',
  selParticlesBlending: 'sel-particles-blending',
  selParticlesRate: 'sel-particles-rate',
  selParticlesRateVal: 'sel-particles-rate-val',
  selParticlesMax: 'sel-particles-max',
  selParticlesMaxVal: 'sel-particles-max-val',
  selParticlesLifetime: 'sel-particles-lifetime',
  selParticlesLifetimeVal: 'sel-particles-lifetime-val',
  selParticlesSize: 'sel-particles-size',
  selParticlesSizeVal: 'sel-particles-size-val',
  selParticlesSizeEnd: 'sel-particles-size-end',
  selParticlesSizeEndVal: 'sel-particles-size-end-val',
  selParticlesSpeed: 'sel-particles-speed',
  selParticlesSpeedVal: 'sel-particles-speed-val',
  selParticlesSpread: 'sel-particles-spread',
  selParticlesSpreadVal: 'sel-particles-spread-val',
  selParticlesGravity: 'sel-particles-gravity',
  selParticlesGravityVal: 'sel-particles-gravity-val',
  selParticlesTurbulence: 'sel-particles-turbulence',
  selParticlesTurbulenceVal: 'sel-particles-turbulence-val',
  selParticlesWorldSpace: 'sel-particles-world-space',
  btnParticlesReset: 'btn-particles-reset',
  btnParticlesOpenShader: 'btn-particles-open-shader',

  envPreset: 'env-preset',
  envIntensity: 'env-intensity',
  envIntensityVal: 'env-intensity-val',
  btnEnvUpload: 'btn-env-upload',
  btnEnvClear: 'btn-env-clear',
  envFileInput: 'env-file-input',

  dirEnabled: 'dir-enabled',
  dirIntensity: 'dir-intensity',
  dirIntensityVal: 'dir-intensity-val',
  dirColor: 'dir-color',
  dirShadows: 'dir-shadows',
  dirShadowRes: 'dir-shadow-res',
  dirShadowResVal: 'dir-shadow-res-val',
  dirShadowSoft: 'dir-shadow-soft',
  dirShadowSoftVal: 'dir-shadow-soft-val',
  dirOrbit: 'dir-orbit',
  pointIntensity: 'point-intensity',
  pointIntensityVal: 'point-intensity-val',
  pointColor: 'point-color',
  pointShadows: 'point-shadows',
  ambIntensity: 'amb-intensity',
  ambIntensityVal: 'amb-intensity-val',
  neutralLighting: 'neutral-lighting',
  fogEnabled: 'fog-enabled',
  fogFar: 'fog-far',
  fogFarVal: 'fog-far-val',
  bgMode: 'bg-mode',
  bgColorRow: 'bg-color-row',
  bgColor: 'bg-color',
  gridVisible: 'grid-visible',
  floorVisible: 'floor-visible',
  cameraType: 'camera-type',
  fovRow: 'fov-row',
  cameraFov: 'camera-fov',
  cameraFovVal: 'camera-fov-val',
  renderQuality: 'render-quality',
  renderBackend: 'render-backend',

  cameraViewfinder: 'camera-viewfinder',
  vfMaskTop: 'vf-mask-top',
  vfMaskBottom: 'vf-mask-bottom',
  vfMaskLeft: 'vf-mask-left',
  vfMaskRight: 'vf-mask-right',
  vfFrame: 'vf-frame',
  vfThirds: 'vf-thirds',
  vfLabel: 'vf-label',
  btnVfRender: 'btn-vf-render',
  btnVfVideo: 'btn-vf-video',
  btnVfLock: 'btn-vf-lock',
  btnVfExit: 'btn-vf-exit',
  recIndicator: 'rec-indicator',
  recIndicatorText: 'rec-indicator-text',
  renderProgress: 'render-progress',
  renderProgressLabel: 'render-progress-label',
  renderProgressPct: 'render-progress-pct',
  renderProgressFill: 'render-progress-fill',
  renderProgressSub: 'render-progress-sub',

  cameraGroup: 'camera-group',
  btnCamEnter: 'btn-cam-enter',
  btnCamAlign: 'btn-cam-align',
  sceneCamFov: 'scene-cam-fov',
  sceneCamFovVal: 'scene-cam-fov-val',
  sceneCamPreset: 'scene-cam-preset',
  sceneCamWidth: 'scene-cam-width',
  sceneCamHeight: 'scene-cam-height',
  sceneCamFormat: 'scene-cam-format',
  sceneCamThirds: 'scene-cam-thirds',
  sceneCamIncludeGrid: 'scene-cam-include-grid',
  sceneCamLock: 'scene-cam-lock',
  btnCamRender: 'btn-cam-render',
  sceneCamFps: 'scene-cam-fps',
  sceneCamDuration: 'scene-cam-duration',
  sceneCamVideoFormat: 'scene-cam-video-format',
  sceneCamVideoMode: 'scene-cam-video-mode',
  btnCamVideo: 'btn-cam-video',

  // Botón rápido "ver cámara"
  btnViewCameraQuick: 'btn-view-camera-quick',

  // Modo Animación
  animTopLeft: 'anim-top-left',
  btnAnimMenu: 'btn-anim-menu',
  animManagerPopover: 'anim-manager-popover',
  animMgrOwner: 'anim-mgr-owner',
  btnAnimCreate: 'btn-anim-create',
  btnAnimMgrClose: 'btn-anim-mgr-close',
  animManagerList: 'anim-manager-list',
  animTimeline: 'anim-timeline',
  animTlResize: 'anim-tl-resize',
  animTlClipLabel: 'anim-tl-clip-label',
  animVideoTools: 'anim-video-tools',
  btnMediaTrackSwitch: 'btn-media-track-switch',
  btnVideoSplit: 'btn-video-split',
  btnVideoCut: 'btn-video-cut',
  btnVideoCloseGaps: 'btn-video-close-gaps',
  btnVideoMute: 'btn-video-mute',
  btnVideoChroma: 'btn-video-chroma',
  btnTlKeyframe: 'btn-tl-keyframe',
  btnTlZoomIn: 'btn-tl-zoom-in',
  btnTlZoomOut: 'btn-tl-zoom-out',
  btnTlZero: 'btn-tl-zero',
  btnTlPrevKf: 'btn-tl-prev-kf',
  btnTlPlay: 'btn-tl-play',
  btnTlNextKf: 'btn-tl-next-kf',
  btnTlCurve: 'btn-tl-curve',
  animCurvePopover: 'anim-curve-popover',
  btnTlMore: 'btn-tl-more',
  animSettingsPopover: 'anim-settings-popover',
  animSetSpeed: 'anim-set-speed',
  animSetSpeedVal: 'anim-set-speed-val',
  animSetDuration: 'anim-set-duration',
  animSetLoop: 'anim-set-loop',
  animSetAutokey: 'anim-set-autokey',
  animSetSnap: 'anim-set-snap',
  animTlTrackWrap: 'anim-tl-track-wrap',
  animTlCanvas: 'anim-tl-canvas',
  animKfMenu: 'anim-kf-menu',

  // Modal vista previa render
  renderPreviewModal: 'render-preview-modal',
  renderPreviewTitle: 'render-preview-title',
  btnRenderPreviewX: 'btn-render-preview-x',
  renderPreviewImg: 'render-preview-img',
  renderPreviewVideo: 'render-preview-video',
  renderPreviewMeta: 'render-preview-meta',
  btnRenderPreviewClose: 'btn-render-preview-close',
  btnRenderPreviewDownload: 'btn-render-preview-download',

  // Modal opciones de exportación
  exportOptionsModal: 'export-options-modal',
  exportOptTitle: 'export-opt-title',
  btnExportOptX: 'btn-export-opt-x',
  exportOptScope: 'export-opt-scope',
  exportOptTargetRow: 'export-opt-target-row',
  exportOptTarget: 'export-opt-target',
  rowExportOptRigging: 'row-export-opt-rigging',
  exportOptRigging: 'export-opt-rigging',
  rowExportOptTextures: 'row-export-opt-textures',
  exportOptTextures: 'export-opt-textures',
  exportOptTexModeRow: 'export-opt-tex-mode-row',
  exportOptTexIndividual: 'export-opt-tex-individual',
  exportOptTexMerge: 'export-opt-tex-merge',
  rowExportOptAnimations: 'row-export-opt-animations',
  exportOptAnimations: 'export-opt-animations',
  exportOptOptimizeSection: 'export-opt-optimize-section',
  rowExportOptOptimize: 'row-export-opt-optimize',
  exportOptOptimize: 'export-opt-optimize',
  rowExportOptDraco: 'row-export-opt-draco',
  exportOptDraco: 'export-opt-draco',
  exportOptAnimWrap: 'export-opt-anim-wrap',
  exportAnimDesc: 'export-anim-desc',
  btnExportOptAnimAll: 'btn-export-opt-anim-all',
  btnExportOptAnimNone: 'btn-export-opt-anim-none',
  exportOptAnimList: 'export-opt-anim-list',
  btnExportOptCancel: 'btn-export-opt-cancel',
  btnExportOptConfirm: 'btn-export-opt-confirm',

  // Modo de pantalla y móvil horizontal 90°
  btnStudioDisplayMode: 'btn-studio-display-mode',
  studioDisplayModeState: 'studio-display-mode-state',
  btnMobileLandscape: 'btn-mobile-landscape',
  mobileLandscapeState: 'mobile-landscape-state',
  mobileRotateModal: 'mobile-rotate-modal',
  mobileRotateCountdown: 'mobile-rotate-countdown',
  btnMobileRotateCancel: 'btn-mobile-rotate-cancel',
  btnMobileRotateNow: 'btn-mobile-rotate-now',

  // Mini-editor Imagen / Video (Chroma Key + Opacidad)
  mediaEditorModal: 'media-editor-modal',
  mediaEditorTitle: 'media-editor-title',
  btnMediaX: 'btn-media-x',
  mediaPreviewCanvas: 'media-preview-canvas',
  mediaVideoControls: 'media-video-controls',
  btnMediaVideoPlay: 'btn-media-video-play',
  mediaVideoScrub: 'media-video-scrub',
  mediaVideoTime: 'media-video-time',
  mediaCustomColorRow: 'media-custom-color-row',
  mediaCustomColor: 'media-custom-color',
  mediaChromaSliders: 'media-chroma-sliders',
  mediaTolerance: 'media-tolerance',
  mediaToleranceVal: 'media-tolerance-val',
  mediaSoftness: 'media-softness',
  mediaSoftnessVal: 'media-softness-val',
  mediaOpacity: 'media-opacity',
  mediaOpacityVal: 'media-opacity-val',
  mediaTargetSection: 'media-target-section',
  mediaTargetPlane: 'media-target-plane',
  mediaTargetTexture: 'media-target-texture',
  mediaExtractAudioRow: 'media-extract-audio-row',
  mediaExtractAudioCheck: 'media-extract-audio-check',
  mediaExtractAudioLabel: 'media-extract-audio-label',
  mediaOpenAnimRow: 'media-open-anim-row',
  mediaOpenAnimCheck: 'media-open-anim-check',
  btnMediaCancel: 'btn-media-cancel',
  btnMediaConfirm: 'btn-media-confirm',

  // Mini-submenu contextual del visor (mantener presionado)
  viewportContextMenu: 'viewport-context-menu',
  btnCtxNeutral: 'btn-ctx-neutral',
  ctxNeutralBadge: 'ctx-neutral-badge',
  btnCtxSun: 'btn-ctx-sun',
  ctxSunBadge: 'ctx-sun-badge',
  btnCtxShadows: 'btn-ctx-shadows',
  ctxShadowsBadge: 'ctx-shadows-badge',
  btnCtxEnv: 'btn-ctx-env',
  ctxEnvBadge: 'ctx-env-badge',
  btnCtxFloor: 'btn-ctx-floor',
  ctxFloorBadge: 'ctx-floor-badge',
  btnCtxGrid: 'btn-ctx-grid',
  ctxGridBadge: 'ctx-grid-badge',
  btnCtxResetCam: 'btn-ctx-reset-cam',
};

const _domOverrides = Object.create(null);

export const dom = {};
for (const key of Object.keys(DOM_IDS)) {
  const id = DOM_IDS[key];
  Object.defineProperty(dom, key, {
    enumerable: true,
    configurable: true,
    get() {
      if (key in _domOverrides) return _domOverrides[key];
      return el(id);
    },
    set(val) {
      if (val === el(id)) {
        delete _domOverrides[key];
      } else {
        _domOverrides[key] = val;
      }
    },
  });
}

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
