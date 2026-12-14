// Auto-extracted from studio.html for on-demand UI mounting.

export const EDIT_MODE_HTML = `
          <!-- ========================== MODO EDICIÓN: BARRA SUPERIOR IZQUIERDA (3 CUBOS) ========================== -->
          <div id="edit-sel-bar" class="edit-sel-bar" role="toolbar" aria-label="Modo de selección de malla" hidden>
            <button type="button" class="cube-mode-btn is-active" data-edit-sel="face" title="Seleccionar Caras (3)">
              <svg viewBox="0 0 28 28" fill="none">
                <polygon points="14,3 24,8.5 14,14 4,8.5" fill="var(--accent, #f59e0b)" fill-opacity="0.82" stroke="var(--accent-ink, #fde68a)" stroke-width="1.4" />
                <polygon points="4,8.5 14,14 14,25 4,19.5" fill="rgba(255,255,255,0.06)" stroke="#9ca3af" stroke-width="1.3" />
                <polygon points="24,8.5 14,14 14,25 24,19.5" fill="rgba(255,255,255,0.04)" stroke="#9ca3af" stroke-width="1.3" />
              </svg>
            </button>
            <button type="button" class="cube-mode-btn" data-edit-sel="edge" title="Seleccionar Aristas (2)">
              <svg viewBox="0 0 28 28" fill="none">
                <polygon points="14,3 24,8.5 14,14 4,8.5" fill="rgba(255,255,255,0.04)" stroke="#71717a" stroke-width="1.2" />
                <polygon points="4,8.5 14,14 14,25 4,19.5" fill="rgba(255,255,255,0.04)" stroke="#71717a" stroke-width="1.2" />
                <polygon points="24,8.5 14,14 14,25 24,19.5" fill="rgba(255,255,255,0.04)" stroke="#71717a" stroke-width="1.2" />
                <line x1="14" y1="14" x2="14" y2="25" stroke="#facc15" stroke-width="2.8" stroke-linecap="round" />
                <line x1="4" y1="8.5" x2="14" y2="14" stroke="var(--accent, #f59e0b)" stroke-width="2.4" stroke-linecap="round" />
              </svg>
            </button>
            <button type="button" class="cube-mode-btn" data-edit-sel="vertex" title="Seleccionar Vértices (1)">
              <svg viewBox="0 0 28 28" fill="none">
                <polygon points="14,3 24,8.5 14,14 4,8.5" fill="rgba(255,255,255,0.04)" stroke="#71717a" stroke-width="1.2" />
                <polygon points="4,8.5 14,14 14,25 4,19.5" fill="rgba(255,255,255,0.04)" stroke="#71717a" stroke-width="1.2" />
                <polygon points="24,8.5 14,14 14,25 24,19.5" fill="rgba(255,255,255,0.04)" stroke="#71717a" stroke-width="1.2" />
                <circle cx="14" cy="14" r="3.4" fill="#facc15" stroke="#18181b" stroke-width="1.2" />
              </svg>
            </button>
          </div>

          <!-- ========================== MODO EDICIÓN: BARRA VERTICAL IZQUIERDA ========================== -->
          <div id="edit-tool-bar" class="float-bar float-bar-left" role="toolbar" aria-label="Herramientas de edición de malla" hidden>
            <!-- 1. Extruir (2x tap -> distancia) -->
            <div class="tool-slot">
              <button type="button" id="btn-edit-extrude" class="tool-cube-btn" title="Extruir selección (2× clic para ajustar distancia)">
                <svg viewBox="0 0 28 28" fill="none">
                  <path d="M6 12l8-4 8 4v8l-8 4-8-4v-8z" stroke="#9ca3af" stroke-width="1.3" fill="rgba(255,255,255,0.04)" />
                  <path d="M9 9V4l5-2.2L19 4v5" stroke="var(--accent, #f59e0b)" stroke-width="1.6" fill="var(--accent-soft, rgba(245,158,11,0.22))" />
                  <path d="M14 2v9" stroke="var(--accent-ink, #fde68a)" stroke-width="1.4" />
                </svg>
                <span class="tool-mini-label">Extruir</span>
              </button>
              <div id="pop-edit-extrude" class="side-flyout" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Distancia de extrusión</span>
                  <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                </div>
                <div class="flyout-row">
                  <input type="number" id="edit-extrude-dist" class="num-mini" step="0.05" value="0.25" />
                  <button type="button" id="btn-edit-extrude-apply" class="mini-accent-btn">Extruir</button>
                </div>
              </div>
            </div>

            <!-- 2. Dividir (Toggle + sub-botones Línea & Bucle 360°) -->
            <div id="cut-tool-slot" class="tool-slot">
              <button type="button" id="btn-edit-cut-toggle" class="tool-cube-btn" title="Activar/desactivar división de caras (K)">
                <svg viewBox="0 0 28 28" fill="none">
                  <polygon points="14,3 23,8 23,19 14,24 5,19 5,8" stroke="#9ca3af" stroke-width="1.3" fill="rgba(255,255,255,0.04)" />
                  <line x1="5" y1="13.5" x2="23" y2="13.5" stroke="var(--accent, #f59e0b)" stroke-width="2" stroke-dasharray="3 2" />
                </svg>
                <span class="tool-mini-label">Dividir</span>
              </button>
              <div id="edit-cut-subbar" class="cut-subbar" hidden>
                <button type="button" class="tool-cube-btn is-sub" data-edit-cut-mode="knife" title="Dividir trazando línea libre (Cuchillo)">
                  <svg viewBox="0 0 28 28" fill="none">
                    <polygon points="14,3 23,8 23,19 14,24 5,19 5,8" stroke="#9ca3af" stroke-width="1.2" fill="rgba(255,255,255,0.04)" />
                    <path d="M6.5 11.5C10 8.5 16 14 21.5 9.5" stroke="#facc15" stroke-width="2.1" stroke-linecap="round" />
                  </svg>
                  <span class="tool-mini-label">Línea</span>
                </button>
                <button type="button" class="tool-cube-btn is-sub" data-edit-cut-mode="loop" title="División completa 360° alrededor (Bucle)">
                  <svg viewBox="0 0 28 28" fill="none">
                    <polygon points="14,3 23,8 23,19 14,24 5,19 5,8" stroke="#9ca3af" stroke-width="1.2" fill="rgba(255,255,255,0.04)" />
                    <path d="M5 13.5L14 18.5L23 13.5" stroke="#38bdf8" stroke-width="2.1" stroke-linejoin="round" />
                    <path d="M5 13.5L14 8.5L23 13.5" stroke="#38bdf8" stroke-width="1.3" stroke-dasharray="2.5 2" />
                  </svg>
                  <span class="tool-mini-label">360°</span>
                </button>
              </div>
            </div>

            <!-- 3. Subdividir en cuatro (2x tap -> cortes) -->
            <div class="tool-slot">
              <button type="button" id="btn-edit-subdivide" class="tool-cube-btn" title="Dividir selección en 4 (2× clic para cambiar cortes)">
                <svg viewBox="0 0 28 28" fill="none">
                  <rect x="5" y="5" width="18" height="18" rx="1.5" stroke="#d4d4d8" stroke-width="1.5" fill="rgba(255,255,255,0.04)" />
                  <line x1="14" y1="5" x2="14" y2="23" stroke="var(--accent, #f59e0b)" stroke-width="1.6" />
                  <line x1="5" y1="14" x2="23" y2="14" stroke="var(--accent, #f59e0b)" stroke-width="1.6" />
                </svg>
                <span class="tool-mini-label">Div. ÷4</span>
              </button>
              <div id="pop-edit-subdivide" class="side-flyout" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Cortes por lado</span>
                  <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                </div>
                <div class="flyout-row">
                  <input type="number" id="edit-subdivide-cuts" class="num-mini" min="1" max="4" step="1" value="1" />
                  <button type="button" id="btn-edit-subdivide-apply" class="mini-accent-btn">Dividir</button>
                </div>
              </div>
            </div>

            <!-- 4. Alisar (cubo esquinas lisas + submenu -, +, barra 1-100) -->
            <div class="tool-slot">
              <button type="button" id="btn-edit-smooth-toggle" class="tool-cube-btn" title="Alisar geometría (Subdivisión Suave)">
                <svg viewBox="0 0 28 28" fill="none">
                  <rect x="5" y="5" width="18" height="18" rx="6.5" stroke="#e4e4e7" stroke-width="1.7" fill="var(--accent-soft, rgba(245,158,11,0.12))" />
                  <circle cx="14" cy="14" r="3" stroke="var(--accent, #f59e0b)" stroke-width="1.2" />
                </svg>
                <span class="tool-mini-label">Alisar</span>
              </button>
              <div id="pop-edit-smooth" class="side-flyout flyout-wide" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Alisar malla</span>
                  <div class="flyout-header-right">
                    <span id="edit-subsurf-badge" class="flyout-badge">Original</span>
                    <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                  </div>
                </div>
                <div class="subsurf-stepper-row">
                  <button type="button" id="btn-edit-subsurf-dec" class="stepper-btn" aria-label="Restar suavizado">−</button>
                  <span id="edit-subsurf-val" class="stepper-value">×0</span>
                  <button type="button" id="btn-edit-subsurf-inc" class="stepper-btn" aria-label="Sumar suavizado">+</button>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Suavidad</span>
                  <input type="range" id="edit-subsurf-smoothness" min="1" max="100" step="1" value="100" />
                  <input type="number" id="edit-subsurf-smoothness-num" class="num-mini" min="1" max="100" step="1" value="100" />
                </div>
                <label class="check-row-compact"><input type="checkbox" id="edit-subsurf-cage" checked /> Ver líneas al seleccionar</label>
                <label class="check-row-compact"><input type="checkbox" id="edit-subsurf-always-cage" /> Ver líneas siempre</label>
              </div>
            </div>

            <!-- 5. Fusionar (2 cubos + submenu Vértices / Mallas) -->
            <div class="tool-slot">
              <button type="button" id="btn-edit-merge-toggle" class="tool-cube-btn" title="Fusionar vértices o soldar mallas">
                <svg viewBox="0 0 28 28" fill="none">
                  <rect x="4" y="9" width="11" height="11" rx="1.2" stroke="#d4d4d8" stroke-width="1.4" fill="rgba(255,255,255,0.06)" />
                  <rect x="13" y="6" width="11" height="11" rx="1.2" stroke="var(--accent, #f59e0b)" stroke-width="1.5" fill="var(--accent-soft, rgba(245,158,11,0.18))" />
                </svg>
                <span class="tool-mini-label">Fusionar</span>
              </button>
              <div id="pop-edit-merge" class="side-flyout flyout-wide" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Fusionar</span>
                  <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                </div>
                <div class="flyout-tabs">
                  <button type="button" id="btn-edit-merge" class="mini-accent-btn" title="Fusionar vértices cercanos de la malla activa">Vértices</button>
                  <button type="button" id="btn-edit-merge-meshes" class="mini-accent-btn is-amber" title="Soldar los objetos marcados en la lista inferior">Mallas</button>
                </div>
                <div class="merge-meshes-wrap">
                  <div class="flyout-label">Mallas a fusionar (Mallas):</div>
                  <div id="edit-merge-targets-list" class="merge-targets-list"></div>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Distancia</span>
                  <input type="number" id="edit-merge-dist" class="num-mini" min="0.0001" step="0.005" value="0.015" />
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label" title="Qué tan consolidada y simplificada queda la unión (0% sin simplificar, 100% máxima unión)">Solidez</span>
                  <input type="range" id="edit-weld-solidity" min="0" max="100" step="5" value="80" />
                  <input type="number" id="edit-weld-solidity-num" class="num-mini" min="0" max="100" step="5" value="80" />
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label" title="Suaviza la costura entre piezas con un collar de transición para evitar marcas duras o cuadradas (0% unión dura, 100% fusión orgánica)">Suavizar pegue</span>
                  <input type="range" id="edit-weld-seam-smooth" min="0" max="100" step="5" value="50" />
                  <input type="number" id="edit-weld-seam-smooth-num" class="num-mini" min="0" max="100" step="5" value="50" />
                </div>
                <label class="check-row-compact" title="Reconstruye la unión como una sola malla orgánica continua todo-quads sin costuras ni marcas de pegue"><input type="checkbox" id="edit-weld-remesh" checked /> Malla única (orgánica)</label>
                <label class="check-row-compact"><input type="checkbox" id="edit-weld-interior" checked /> Quitar caras internas</label>
                <label class="check-row-compact"><input type="checkbox" id="edit-weld-stitch" checked /> Coser costuras (T)</label>
              </div>
            </div>

            <!-- 6. Más herramientas (3 puntos: Biselar, Puente/Rellenar, Dureza arista, Multi, Recuadro, Sel. todo, Eliminar) -->
            <div class="tool-slot">
              <button type="button" id="btn-edit-more" class="tool-cube-btn" title="Más herramientas de edición (Biselar, Puente, Dureza, Selección)">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="19" cy="12" r="2" />
                </svg>
              </button>
              <div id="pop-edit-more" class="side-flyout flyout-wide" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Herramientas extra</span>
                  <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Malla activa</span>
                  <select id="edit-target-mesh" class="input-select-compact flyout-mesh-select" aria-label="Cambiar malla activa para editar"></select>
                </div>
                <div class="flyout-grid2">
                  <button type="button" id="btn-edit-multi-select" class="mini-btn" title="Selección múltiple amarilla">Multi-sel</button>
                  <button type="button" id="btn-edit-box-select" class="mini-btn" title="Arrastrar caja selectora">Recuadro</button>
                  <button type="button" id="btn-edit-select-all" class="mini-btn">Sel. todo</button>
                  <button type="button" id="btn-edit-invert" class="mini-btn">Invertir</button>
                  <button type="button" id="btn-edit-clear-sel" class="mini-btn">Deselec.</button>
                  <button type="button" id="btn-edit-delete" class="mini-btn is-danger">Eliminar</button>
                </div>
                <label class="check-row-compact" title="Al cortar en 360°, reajusta el corte al centro de la cara y márgenes al arrastrar; desactívalo para moverlo y cortar libremente sin correcciones"><input type="checkbox" id="edit-snap-division" checked /> Ajustar división</label>
                <label class="check-row-compact" title="Desactiva la guía por anillos de topología (quads) para cortar en cualquier dirección por plano libre"><input type="checkbox" id="edit-free-topology-cut" /> Corte libre (sin topología)</label>
                <button type="button" id="btn-edit-more-free-cut" class="mini-btn btn-full" title="Corta trazando líneas libres directamente sobre el modelo sin seguir la topología">Corte libre (Línea)</button>
                <div class="flyout-divider"></div>
                <div class="flyout-row">
                  <button type="button" id="btn-edit-bevel" class="mini-accent-btn">Biselar</button>
                  <input type="number" id="edit-bevel-width" class="num-mini" min="0.005" step="0.02" value="0.08" title="Ancho de bisel" />
                  <input type="number" id="edit-bevel-segments" class="num-mini" min="1" max="4" step="1" value="1" title="Segmentos" />
                </div>
                <button type="button" id="btn-edit-bridge-fill" class="mini-btn btn-full">Rellenar hueco / Puente</button>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Dureza <span id="edit-crease-val">0%</span></span>
                  <input type="range" id="edit-crease-range" min="0" max="100" step="5" value="0" />
                </div>
                <div class="flyout-row">
                  <button type="button" class="mini-btn" data-edit-crease="0">Suave</button>
                  <button type="button" class="mini-btn" data-edit-crease="0.5">Medio</button>
                  <button type="button" class="mini-btn" data-edit-crease="1">Filo duro</button>
                </div>
                <div class="flyout-divider"></div>
                <div class="flyout-header">
                  <span class="flyout-title">Densidad</span>
                  <span id="edit-density-badge" class="flyout-badge">0 V</span>
                </div>
                <div class="subsurf-stepper-row">
                  <button type="button" id="btn-edit-density-dec" class="stepper-btn" aria-label="Disminuir densidad de vértices" title="Disminuir vértices manteniendo la forma">−</button>
                  <span id="edit-density-val" class="stepper-value">0 V</span>
                  <button type="button" id="btn-edit-density-inc" class="stepper-btn" aria-label="Agrandar densidad de vértices" title="Agrandar densidad de vértices">+</button>
                </div>
                <div class="flyout-slider-row">
                  <input type="range" id="edit-density-scale" min="1" max="400" step="1" value="100" title="Porcentaje objetivo de vértices respecto al original (1% a 400%)" />
                  <input type="number" id="edit-density-scale-num" class="num-mini" min="1" max="400" step="1" value="100" title="Porcentaje de densidad respecto al original" />
                  <button type="button" id="btn-edit-density-apply" class="mini-accent-btn">Aplicar</button>
                </div>
                <div id="edit-mesh-info" class="flyout-info"></div>
              </div>
            </div>
          </div>
`;
