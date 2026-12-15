// Auto-extracted from studio.html for on-demand UI mounting.

export const PAINT_MODE_HTML = `
          <!-- ========================== MODO PINTAR: HAMBURGUESA SUPERIOR IZQUIERDA (GESTOR DE TEXTURAS) ========================== -->
          <div id="paint-top-left" class="paint-top-left" hidden>
            <button
              type="button"
              id="btn-paint-menu"
              class="anim-hamburger-btn"
              title="Gestionar texturas y carpetas de este objeto"
              aria-label="Menú de texturas"
              aria-expanded="false"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>

            <div id="paint-manager-popover" class="paint-manager-popover" hidden>
              <div class="anim-mgr-head">
                <div class="anim-mgr-title-wrap">
                  <span class="anim-mgr-title">Texturas</span>
                  <span id="paint-mgr-owner" class="anim-mgr-owner">Sin selección</span>
                </div>
                <div class="anim-mgr-head-actions">
                  <button type="button" id="btn-paint-mgr-new-tex" class="mini-accent-btn">+ Nueva</button>
                  <button type="button" id="btn-paint-mgr-close" class="xyz-panel-close" aria-label="Cerrar menú de texturas">×</button>
                </div>
              </div>

              <div class="paint-mgr-toolbar">
                <span class="paint-mgr-space-hint">Carpetas de este objeto / modelo</span>
                <button type="button" id="btn-paint-folder-add" class="paint-mgr-icon-btn" title="Crear carpeta para agrupar texturas">+ Carpeta</button>
              </div>

              <div id="paint-mgr-inline-form" class="paint-mgr-inline-form" hidden>
                <input type="text" id="paint-mgr-inline-input" class="paint-mgr-inline-input" maxlength="64" placeholder="Nombre..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false" />
                <button type="button" id="btn-paint-mgr-inline-ok" class="mini-accent-btn">OK</button>
                <button type="button" id="btn-paint-mgr-inline-cancel" class="xyz-panel-close" aria-label="Cancelar">×</button>
              </div>

              <div id="paint-atlas-sync-row" class="paint-atlas-sync-row" hidden>
                <span id="paint-atlas-sync-text" class="paint-atlas-sync-text">Hay piezas nuevas en esta carpeta sin integrar al atlas.</span>
                <button type="button" id="btn-paint-atlas-sync" class="mini-accent-btn">Integrar piezas</button>
              </div>

              <div id="paint-tex-root-drop" class="paint-tex-root-drop" hidden>Soltar aquí para sacar de la carpeta</div>

              <div id="paint-tex-list" class="paint-tex-list"></div>
            </div>
          </div>

          <!-- ========================== MODO PINTAR: VISTA PREVIA UV SUPERIOR IZQUIERDA ========================== -->
          <button
            type="button"
            id="paint-uv-card"
            class="paint-uv-card"
            title="Abrir textura y mapeado UV en grande"
            aria-label="Ver textura y mapeado UV"
            hidden
          >
            <canvas id="paint-uv-mini-canvas" class="paint-uv-mini-canvas" width="128" height="128"></canvas>
            <span class="paint-uv-card-badge">UV</span>
          </button>

          <!-- ========================== MODO PINTAR: BARRA DE PINCELES IZQUIERDA ========================== -->
          <div id="paint-brush-bar" class="float-bar float-bar-left" role="toolbar" aria-label="Herramientas de pintura" hidden>
            <button type="button" id="btn-paint-brush" class="brush-btn has-sub-corner is-active" data-paint-tool="brush" title="Pincel (2× clic para tipos de pincel)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18.37 2.63L14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3Z" />
                <path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7" />
              </svg>
              <span>Pincel</span>
              <span class="brush-sub-corner" aria-hidden="true"></span>
            </button>
            <button type="button" class="brush-btn" data-paint-tool="airbrush" title="Aerógrafo difuso">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 12h7l4-3v6l-4-3" />
                <circle cx="17" cy="8" r="1" fill="currentColor" stroke="none" />
                <circle cx="20" cy="10" r="1.1" fill="currentColor" stroke="none" />
                <circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none" />
                <circle cx="20.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
                <circle cx="17" cy="16" r="1" fill="currentColor" stroke="none" />
              </svg>
              <span>Spray</span>
            </button>
            <button type="button" class="brush-btn" data-paint-tool="blur" title="Difuminar colores existentes">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 2.5C12 2.5 6 9.5 6 14a6 6 0 0 0 12 0c0-4.5-6-11.5-6-11.5Z" />
                <path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5" />
              </svg>
              <span>Difuminar</span>
            </button>
            <button type="button" class="brush-btn" data-paint-tool="smudge" title="Arrastrar y mezclar color">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 17c3.5-5 6.5-5 8.5-2.5S17 17 20 9" />
                <path d="M16 9h4v4" />
              </svg>
              <span>Mezclar</span>
            </button>
            <button type="button" class="brush-btn" data-paint-tool="fill" title="Rellenar isla o zona de color">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z" />
                <path d="m5 2 5 5" />
                <path d="M2 13h15" />
                <path d="M21 17.5a2 2 0 1 1-4 0c0-1.2 2-3.5 2-3.5s2 2.3 2 3.5Z" />
              </svg>
              <span>Relleno</span>
            </button>
            <button type="button" class="brush-btn" data-paint-tool="eraser" title="Borrar pintura al color base">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
                <path d="M22 21H7" />
                <path d="m5 11 9 9" />
              </svg>
              <span>Borrador</span>
            </button>
            <button type="button" class="brush-btn" data-paint-tool="picker" title="Capturar color del modelo">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="m2 22 1-1h3l9-9" />
                <path d="M3 21v-3l9-9" />
                <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3L15 6Z" />
              </svg>
              <span>Gotero</span>
            </button>
          </div>

          <!-- Submenú de tipos de pincel (2× tap en Pincel) -->
          <div id="pop-paint-brushes" class="side-flyout flyout-wide paint-brushes-flyout" hidden>
            <div class="flyout-header">
              <span class="flyout-title">Tipos de pincel</span>
              <div class="flyout-header-right">
                <span id="paint-brush-preset-badge" class="flyout-badge">Redondo</span>
                <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
              </div>
            </div>
            <div class="paint-brush-presets-grid" role="group" aria-label="Tipos de pincel">
              <button type="button" class="paint-preset-btn is-active" data-paint-brush-preset="round" title="Punta redonda clásica equilibrada">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <circle cx="12" cy="12" r="7" fill="currentColor" fill-opacity="0.22" />
                </svg>
                <span>Redondo</span>
              </button>
              <button type="button" class="paint-preset-btn" data-paint-brush-preset="hard" title="Tinta sólida con borde definido">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <circle cx="12" cy="12" r="7" fill="currentColor" />
                </svg>
                <span>Duro</span>
              </button>
              <button type="button" class="paint-preset-btn" data-paint-brush-preset="soft" title="Pincel suave muy difuminado">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                  <circle cx="12" cy="12" r="8" stroke-dasharray="2.5 2.5" opacity="0.55" />
                  <circle cx="12" cy="12" r="4.5" fill="currentColor" fill-opacity="0.35" stroke="none" />
                </svg>
                <span>Suave</span>
              </button>
              <button type="button" class="paint-preset-btn" data-paint-brush-preset="chisel" title="Pluma biselada caligráfica angular">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <ellipse cx="12" cy="12" rx="8.5" ry="3.1" transform="rotate(-35 12 12)" fill="currentColor" fill-opacity="0.35" />
                </svg>
                <span>Biselado</span>
              </button>
              <button type="button" class="paint-preset-btn" data-paint-brush-preset="stipple" title="Tiza / Punteado con textura granulada">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="8" cy="8" r="1.4" />
                  <circle cx="14" cy="7" r="1.1" />
                  <circle cx="11" cy="12" r="1.6" />
                  <circle cx="16.5" cy="11.5" r="1.3" />
                  <circle cx="7.5" cy="14.5" r="1.2" />
                  <circle cx="13" cy="16.5" r="1.4" />
                  <circle cx="16.5" cy="16" r="0.9" />
                </svg>
                <span>Tiza</span>
              </button>
              <button type="button" class="paint-preset-btn" data-paint-brush-preset="splatter" title="Salpicadura orgánica de gotas">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="12" cy="12" r="3.4" />
                  <circle cx="6" cy="7.5" r="1.5" />
                  <circle cx="18" cy="7" r="1.8" />
                  <circle cx="18.5" cy="15.5" r="1.4" />
                  <circle cx="7" cy="17" r="1.9" />
                  <circle cx="12.5" cy="5.5" r="1" />
                </svg>
                <span>Salpicar</span>
              </button>
              <button type="button" class="paint-preset-btn" data-paint-brush-preset="pixel" title="Punta cuadrada nítida estilo píxel">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <rect x="6" y="6" width="12" height="12" fill="currentColor" fill-opacity="0.32" />
                </svg>
                <span>Píxel</span>
              </button>
              <button type="button" class="paint-preset-btn" data-paint-brush-preset="rake" title="Cerdas paralelas para pelaje o pincel seco">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
                  <path d="M5 7h14" />
                  <path d="M5 10.5h14" />
                  <path d="M5 14h14" />
                  <path d="M5 17.5h14" />
                </svg>
                <span>Cerdas</span>
              </button>
            </div>
          </div>

          <!-- ========================== MODO PINTAR: BARRA VERTICAL DERECHA (COLOR / RADIO / OPACIDAD + ⋯) ========================== -->
          <div id="paint-params-bar" class="float-bar float-bar-right" aria-label="Ajustes de pintura" hidden>
            <div class="tool-slot tool-slot-right">
              <button type="button" id="btn-paint-color" class="paint-color-trigger" title="Círculo cromático y color" aria-expanded="false">
                <span id="paint-color-preview" class="paint-color-preview"></span>
              </button>
              <div id="pop-paint-color" class="side-flyout flyout-right flyout-wide paint-color-flyout" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Círculo cromático</span>
                  <div class="flyout-header-right">
                    <span id="paint-color-hex-badge" class="flyout-badge">#EF4444</span>
                    <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                  </div>
                </div>
                <div class="paint-color-body">
                  <div id="paint-color-wheel-wrap" class="paint-color-wheel-wrap">
                    <canvas id="paint-color-wheel" class="paint-color-wheel" width="176" height="176" aria-label="Círculo cromático HSV"></canvas>
                    <span id="paint-wheel-cursor" class="paint-wheel-cursor" aria-hidden="true"></span>
                  </div>
                  <div class="paint-color-controls">
                    <div class="flyout-slider-row">
                      <span class="flyout-label">Brillo</span>
                      <input type="range" id="paint-color-value" class="paint-value-range" min="0" max="100" step="1" value="94" aria-label="Brillo del color" />
                      <span id="paint-color-value-num" class="paint-num-badge">94%</span>
                    </div>
                    <div class="paint-hex-row">
                      <span id="paint-wheel-swatch" class="paint-wheel-swatch" aria-hidden="true"></span>
                      <input type="text" id="paint-hex-input" class="paint-hex-input" value="#EF4444" maxlength="7" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false" aria-label="Código hexadecimal de color" />
                      <label class="paint-native-picker-btn" title="Selector de color del sistema">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                          <circle cx="12" cy="12" r="9" />
                          <circle cx="9.5" cy="9.5" r="1" fill="currentColor" stroke="none" />
                          <circle cx="14.5" cy="9.5" r="1" fill="currentColor" stroke="none" />
                          <circle cx="9.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
                          <circle cx="14.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
                        </svg>
                        <input type="color" id="paint-color" class="paint-color-native" value="#ef4444" aria-label="Selector nativo de color" />
                      </label>
                    </div>
                    <div id="paint-palette-grid" class="paint-palette-grid" role="group" aria-label="Paleta rápida"></div>
                  </div>
                </div>
              </div>
            </div>

            <div class="vslider-group">
              <span class="vslider-title">Radio</span>
              <span id="paint-radius-val" class="vslider-num">0.32</span>
              <div class="vslider-wrap">
                <input type="range" id="paint-radius" class="v-range" min="0.05" max="2.5" step="0.01" value="0.32" aria-label="Radio del pincel de pintura" />
              </div>
            </div>

            <div class="vslider-group">
              <span class="vslider-title">Opacidad</span>
              <span id="paint-strength-val" class="vslider-num">0.85</span>
              <div class="vslider-wrap">
                <input type="range" id="paint-strength" class="v-range" min="0.05" max="1" step="0.01" value="0.85" aria-label="Opacidad del pincel" />
              </div>
            </div>

            <div class="tool-slot tool-slot-right">
              <button type="button" id="btn-paint-more" class="tool-cube-btn" title="Opciones de pintura">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="19" cy="12" r="2" />
                </svg>
              </button>
              <div id="pop-paint-more" class="side-flyout flyout-right flyout-wide" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Opciones de pintura</span>
                  <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Malla activa</span>
                  <select id="paint-target-mesh" class="input-select-compact flyout-mesh-select" aria-label="Cambiar malla activa para pintar"></select>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Dureza</span>
                  <input type="range" id="paint-hardness" min="0" max="0.98" step="0.02" value="0.45" aria-label="Dureza del pincel" />
                  <span id="paint-hardness-val" class="paint-num-badge">0.45</span>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Simetría</span>
                  <select id="paint-symmetry" class="input-select-compact"></select>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Modo</span>
                  <select id="paint-mode" class="input-select-compact"></select>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Resolución</span>
                  <select id="paint-resolution" class="input-select-compact"></select>
                </div>
                <label class="check-row-compact"><input type="checkbox" id="paint-front-only" checked /> Solo caras frontales</label>
                <div class="flyout-divider"></div>
                <div class="flyout-grid2">
                  <button type="button" id="btn-paint-fill-all" class="mini-accent-btn">Rellenar</button>
                  <button type="button" id="btn-paint-clear" class="mini-btn is-danger">Limpiar</button>
                </div>
                <button type="button" id="btn-paint-create-tex" class="mini-accent-btn" hidden>Configurar textura / UV...</button>
                <button type="button" id="btn-paint-edit-uv" class="mini-accent-btn">Editar UV...</button>
                <div id="paint-mesh-info" class="flyout-info"></div>
              </div>
            </div>
          </div>
`;

export const PAINT_MODALS_HTML = `
          <!-- Modal de Textura y Mapeado UV en Grande -->
          <div id="paint-uv-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="paint-uv-modal-title" hidden>
            <div class="studio-modal-card paint-uv-modal-card">
              <div class="studio-modal-head">
                <h2 id="paint-uv-modal-title" class="group-title">Textura y mapeado UV</h2>
                <button type="button" id="btn-paint-uv-x" class="xyz-panel-close" aria-label="Cerrar vista UV">×</button>
              </div>
              <div class="paint-uv-large-wrap">
                <canvas id="paint-uv-large-canvas" class="paint-uv-large-canvas" width="512" height="512"></canvas>
              </div>
              <div class="paint-uv-modal-toolbar">
                <label class="check-row-compact"><input type="checkbox" id="paint-uv-wireframe" checked /> Mostrar malla UV</label>
                <span id="paint-uv-meta" class="preview-meta"></span>
              </div>
              <div class="field-row">
                <label class="field-label" for="paint-uv-size-preset">Tamaño PNG</label>
                <select id="paint-uv-size-preset" class="input-select">
                  <option value="auto" selected>Original de textura</option>
                  <option value="512x512">512 × 512 px</option>
                  <option value="1024x1024">1024 × 1024 px</option>
                  <option value="2048x2048">2048 × 2048 px</option>
                  <option value="4096x4096">4096 × 4096 px</option>
                  <option value="custom">Personalizado</option>
                </select>
              </div>
              <div class="res-inputs">
                <label class="num-field">Ancho <input type="number" id="paint-uv-width" min="64" max="8192" step="1" value="1024" /></label>
                <label class="num-field">Alto <input type="number" id="paint-uv-height" min="64" max="8192" step="1" value="1024" /></label>
              </div>
              <div class="studio-modal-foot">
                <button type="button" id="btn-paint-uv-close" class="action-btn">Cerrar</button>
                <button type="button" id="btn-paint-uv-download" class="action-btn is-accent">Descargar PNG</button>
              </div>
            </div>
          </div>

          <!-- Modal de Configuración Inicial de Textura (si el modelo aún no tiene textura o al crear una nueva) -->
          <div id="paint-tex-setup-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="paint-tex-setup-title" hidden>
            <div class="studio-modal-card paint-tex-setup-card">
              <div class="studio-modal-head">
                <div>
                  <h2 id="paint-tex-setup-title" class="group-title">Crear textura</h2>
                  <p id="paint-tex-setup-mesh" class="paint-tex-setup-sub">Configura cómo deseas crear la textura.</p>
                </div>
                <button type="button" id="btn-paint-tex-setup-x" class="xyz-panel-close" aria-label="Cancelar creación de textura">×</button>
              </div>

              <div class="export-opt-section">
                <div class="field-row">
                  <label class="field-label" for="paint-tex-name-input">Nombre</label>
                  <input type="text" id="paint-tex-name-input" class="input-text" maxlength="64" placeholder="Ej. Piel_modelo" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false" />
                </div>
              </div>

              <div id="paint-tex-scope-row" class="export-opt-section" hidden>
                <div class="export-opt-subtitle">¿Para qué deseas crear esta textura?</div>
                <p id="paint-tex-scope-desc" class="paint-tex-setup-sub">Este objeto está dentro de una carpeta con varias piezas.</p>
                <label class="tex-bg-choice">
                  <input type="radio" name="paint-tex-scope" id="paint-tex-scope-folder" value="folder" checked />
                  <div class="tex-bg-choice-text">
                    <strong>Todo el modelo / carpeta (1 textura compartida)</strong>
                    <small>Reacomoda todas las piezas sin superponerse en un solo atlas y mantiene editable lo ya pintado.</small>
                  </div>
                </label>
                <label class="tex-bg-choice">
                  <input type="radio" name="paint-tex-scope" id="paint-tex-scope-single" value="single" />
                  <div class="tex-bg-choice-text">
                    <strong>Solo el objeto seleccionado</strong>
                    <small>Crea una textura individual únicamente para esta pieza.</small>
                  </div>
                </label>
              </div>

              <div class="export-opt-section">
                <div class="export-opt-subtitle">¿De cuánto por cuánto quieres la textura?</div>
                <div class="field-row">
                  <label class="field-label" for="paint-tex-setup-preset">Resolución</label>
                  <select id="paint-tex-setup-preset" class="input-select">
                    <option value="256x256">256 × 256 px</option>
                    <option value="512x512">512 × 512 px</option>
                    <option value="1024x1024" selected>1024 × 1024 px</option>
                    <option value="2048x2048">2048 × 2048 px</option>
                    <option value="custom">Personalizado</option>
                  </select>
                </div>
                <div class="res-inputs">
                  <label class="num-field">Ancho <input type="number" id="paint-tex-setup-width" min="64" max="4096" step="1" value="1024" /></label>
                  <label class="num-field">Alto <input type="number" id="paint-tex-setup-height" min="64" max="4096" step="1" value="1024" /></label>
                </div>
              </div>

              <div class="export-opt-section">
                <div class="export-opt-subtitle">Fondo y color base</div>
                <div class="paint-tex-setup-base-row">
                  <input type="color" id="paint-tex-bg-color" class="paint-tex-bg-color-input" value="#ffffff" aria-label="Color base de textura" />
                  <span id="paint-tex-setup-swatch" class="paint-tex-setup-swatch" hidden aria-hidden="true"></span>
                  <span id="paint-tex-setup-base-label" class="paint-tex-setup-base-label">Color base del modelo</span>
                </div>
                <label class="tex-bg-choice">
                  <input type="radio" name="paint-tex-bg-mode" id="paint-tex-bg-uv" value="uv-only" checked />
                  <div class="tex-bg-choice-text">
                    <strong>Solo UVs (fondo transparente)</strong>
                    <small>Mapea las UVs primero, aplica el color base solo donde hay UVs del modelo y deja el resto sin fondo.</small>
                  </div>
                </label>
                <label class="tex-bg-choice">
                  <input type="radio" name="paint-tex-bg-mode" id="paint-tex-bg-solid" value="solid" />
                  <div class="tex-bg-choice-text">
                    <strong>Todo el fondo con el color base</strong>
                    <small>Mapea las UVs y rellena toda la textura con el color base elegido.</small>
                  </div>
                </label>
                <label class="tex-bg-choice">
                  <input type="radio" name="paint-tex-bg-mode" id="paint-tex-bg-transparent" value="transparent" />
                  <div class="tex-bg-choice-text">
                    <strong>Lienzo 100% transparente (PNG vacío)</strong>
                    <small>Deja toda la textura transparente para pintar solo encima (ideal para detalles o calcomanías).</small>
                  </div>
                </label>
                <label id="paint-tex-preserve-row" class="check-row" hidden>
                  <input type="checkbox" id="paint-tex-preserve-check" checked />
                  <span>Conservar textura / colores actuales para seguir editando</span>
                </label>
              </div>

              <div class="studio-modal-foot">
                <button type="button" id="btn-paint-tex-setup-cancel" class="action-btn">Cancelar</button>
                <button type="button" id="btn-paint-tex-setup-confirm" class="action-btn is-accent">Crear textura</button>
              </div>
            </div>
          </div>
`;
