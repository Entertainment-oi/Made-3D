// Auto-extracted from studio.html for on-demand UI mounting.

export const RIG_MODE_HTML = `
          <!-- ========================== MODO ESQUELETO: BARRA VERTICAL IZQUIERDA ========================== -->
          <div id="rig-tool-bar" class="float-bar float-bar-left" role="toolbar" aria-label="Herramientas de esqueleto" hidden>
            <button type="button" id="btn-rig-bone" class="brush-btn" title="Crear y conectar huesos sobre la malla">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z" />
              </svg>
              <span>Hueso</span>
            </button>
            <button type="button" id="btn-rig-mirror" class="brush-btn" title="Clonar huesos simétricamente al otro lado">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3v18" stroke-dasharray="2.5 2.5" />
                <path d="M8 7l-4 5 4 5V7z" />
                <path d="M16 7l4 5-4 5V7z" />
              </svg>
              <span>Espejo</span>
            </button>
            <button type="button" id="btn-rig-magnet" class="brush-btn" title="Centrar automáticamente el hueso dentro del modelo">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 15v-5a6 6 0 1 1 12 0v5" />
                <path d="M6 15v4h3v-4M15 15v4h3v-4" />
                <path d="M6 15h3M15 15h3" />
              </svg>
              <span>Imán</span>
            </button>
            <button type="button" id="btn-rig-bind" class="brush-btn" title="Fijar esqueleto a la malla con pesos automáticos">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              <span>Fijar</span>
            </button>
            <button type="button" id="btn-rig-weights" class="brush-btn" title="Editar pesos de vértices por hueso" disabled>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18.37 2.63L14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3z" />
                <path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7" />
              </svg>
              <span>Pesos</span>
            </button>
          </div>

          <!-- ========================== MODO ESQUELETO (PESOS): BARRA VERTICAL DERECHA ========================== -->
          <div id="rig-weights-bar" class="float-bar float-bar-right" role="toolbar" aria-label="Herramientas de pesos" hidden>
            <div class="vslider-group">
              <span class="vslider-title">Pincel</span>
              <span id="rig-brush-size-val" class="vslider-num">0.40</span>
              <div class="vslider-wrap">
                <input type="range" id="rig-brush-size" class="v-range" min="0.06" max="2.5" step="0.02" value="0.40" aria-label="Tamaño del pincel de pesos" />
              </div>
            </div>
            <div class="vslider-group">
              <span class="vslider-title">Fuerza</span>
              <span id="rig-brush-strength-val" class="vslider-num">0.20</span>
              <div class="vslider-wrap">
                <input type="range" id="rig-brush-strength" class="v-range" min="0" max="1" step="0.002" value="0.443" aria-label="Fuerza del pincel de pesos" />
              </div>
            </div>
            <button type="button" id="btn-rig-smooth-weights" class="brush-btn rig-right-btn" title="Suavizar transición de pesos entre vértices">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 16c2.5-5 5-7 7.5-7s4.5 4 7 4 3.5-2 3.5-5" />
                <path d="M4 20h16" />
              </svg>
              <span>Suavizar</span>
            </button>
            <button type="button" id="btn-rig-eraser" class="brush-btn rig-right-btn" title="Activar/desactivar borrador de pesos">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
                <path d="M22 21H7" />
                <path d="m5 11 9 9" />
              </svg>
              <span>Borrar</span>
            </button>
          </div>

          <!-- ========================== MODO IK 2D: BARRA IZQUIERDA Y FLECHAS 3D ========================== -->
          <div id="rig-ik-bar" class="float-bar float-bar-left" role="toolbar" aria-label="Herramientas de configuración IK" hidden>
            <button type="button" id="btn-ik-mirror" class="brush-btn is-active" aria-pressed="true" title="Espejo simétrico para extremidades (no afecta espalda ni cabeza)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3v18" stroke-dasharray="2.5 2.5" />
                <path d="M8 7l-4 5 4 5V7z" />
                <path d="M16 7l4 5-4 5V7z" />
              </svg>
              <span>Espejo</span>
            </button>
            <button type="button" id="btn-ik-accept" class="brush-btn is-ik-accept" title="Fijar puntos al modelo y activar esqueleto IK">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              <span>Aceptar</span>
            </button>
            <button type="button" id="btn-ik-cancel" class="brush-btn is-ik-cancel" title="Cancelar configuración IK">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
              <span>Cancelar</span>
            </button>
          </div>

          <canvas id="ik-view-gizmo" class="ik-view-gizmo" width="104" height="104" title="Arrastra para rotar o toca una flecha para ajustar vista" hidden></canvas>
`;

export const RIG_MODALS_HTML = `
          <!-- Modal de selección FK / IK al entrar en Esqueleto -->
          <div id="rig-mode-choice-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="rig-mode-choice-title" hidden>
            <div class="studio-modal-card rig-choice-card">
              <div class="studio-modal-head">
                <div>
                  <h2 id="rig-mode-choice-title" class="group-title">Modo Esqueleto</h2>
                  <p id="rig-mode-choice-sub" class="rig-choice-sub">¿Cómo deseas configurar el esqueleto?</p>
                </div>
                <button type="button" id="btn-rig-choice-x" class="xyz-panel-close" aria-label="Cerrar">×</button>
              </div>
              <div class="rig-choice-grid">
                <button type="button" id="btn-rig-choice-fk" class="rig-choice-btn">
                  <span class="rig-choice-badge">FK</span>
                  <strong>Cinemática directa (FK)</strong>
                  <small>Huesos manuales conectados, dedos o edición de pesos.</small>
                </button>
                <button type="button" id="btn-rig-choice-ik" class="rig-choice-btn is-ik">
                  <span class="rig-choice-badge is-ik">IK</span>
                  <strong>Cinemática inversa (IK)</strong>
                  <small>Vista 2D aislada con puntos de cuerpo completo, espejo e imán.</small>
                </button>
              </div>
              <div class="studio-modal-foot">
                <button type="button" id="btn-rig-choice-cancel" class="action-btn">Cancelar</button>
              </div>
            </div>
          </div>
`;
