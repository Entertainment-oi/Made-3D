// Auto-extracted from studio.html for on-demand UI mounting.

export const ANIM_TOP_LEFT_HTML = `
          <!-- ========================== MODO ANIMACIÓN: HAMBURGUESA SUPERIOR IZQUIERDA ========================== -->
          <div id="anim-top-left" class="anim-top-left" hidden>
            <button
              type="button"
              id="btn-anim-menu"
              class="anim-hamburger-btn"
              title="Crear, renombrar y borrar animaciones"
              aria-label="Menú de animaciones"
              aria-expanded="false"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>

            <div id="anim-manager-popover" class="anim-manager-popover" hidden>
              <div class="anim-mgr-head">
                <div class="anim-mgr-title-wrap">
                  <span class="anim-mgr-title">Animaciones</span>
                  <span id="anim-mgr-owner" class="anim-mgr-owner">Sin selección</span>
                </div>
                <div class="anim-mgr-head-actions">
                  <button type="button" id="btn-anim-create" class="mini-accent-btn">+ Nueva</button>
                  <button type="button" id="btn-anim-mgr-close" class="xyz-panel-close" aria-label="Cerrar menú de animaciones">×</button>
                </div>
              </div>
              <div id="anim-manager-list" class="anim-manager-list"></div>
            </div>
          </div>
`;

export const ANIM_TIMELINE_HTML = `
          <!-- ========================== MODO ANIMACIÓN: LÍNEA DE TIEMPO SOBRE EL DOCK ========================== -->
          <section id="anim-timeline" class="anim-timeline" aria-label="Línea de tiempo de animación" hidden>
            <div id="anim-tl-resize" class="anim-tl-resize" title="Arrastrar hacia arriba o abajo para cambiar tamaño">
              <span class="anim-tl-grip"></span>
            </div>

            <div class="anim-tl-header">
              <div class="anim-tl-controls anim-tl-controls-left">
                <!-- 1. Configuración (•••) -->
                <div class="tl-pop-anchor">
                  <button type="button" id="btn-tl-more" class="tl-icon-btn" title="Configuración de animación">
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="5" cy="12" r="2" />
                      <circle cx="12" cy="12" r="2" />
                      <circle cx="19" cy="12" r="2" />
                    </svg>
                  </button>
                  <div id="anim-settings-popover" class="tl-popover tl-popover-wide" hidden>
                    <div class="tl-pop-title">Ajustes de animación</div>
                    <div class="field-row">
                      <label class="field-label" for="anim-set-speed">Velocidad <span id="anim-set-speed-val" class="val-num">1.00×</span></label>
                      <input type="range" id="anim-set-speed" min="0.1" max="3" step="0.05" value="1" />
                    </div>
                    <div class="flyout-slider-row">
                      <span class="flyout-label">Duración (s)</span>
                      <input type="number" id="anim-set-duration" class="num-mini" min="0.2" step="any" value="3.0" />
                    </div>
                    <div class="field-row">
                      <label class="field-label" for="anim-set-loop">Modo de bucle</label>
                      <select id="anim-set-loop" class="input-select-compact">
                        <option value="repeat" selected>Repetir (Loop)</option>
                        <option value="once">Una vez</option>
                        <option value="pingpong">Rebote (Ping-Pong)</option>
                      </select>
                    </div>
                    <label class="check-row-compact"><input type="checkbox" id="anim-set-autokey" checked /> Keyframe automático al mover</label>
                    <label class="check-row-compact"><input type="checkbox" id="anim-set-snap" checked /> Ajustar al paso (0.05s)</label>
                  </div>
                </div>

                <!-- 2. Curva de interpolación -->
                <div class="tl-pop-anchor">
                  <button type="button" id="btn-tl-curve" class="tl-icon-btn" title="Curva de interpolación">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M4 19C9 19 8 5 20 5" stroke-linecap="round" />
                      <circle cx="4" cy="19" r="2" fill="currentColor" />
                      <circle cx="20" cy="5" r="2" fill="currentColor" />
                    </svg>
                  </button>
                  <div id="anim-curve-popover" class="tl-popover" hidden>
                    <div class="tl-pop-title">Tipo de interpolación</div>
                    <button type="button" class="tl-pop-option is-active" data-anim-interp="linear">
                      <span>Normal (Lineal)</span>
                      <small>Velocidad constante</small>
                    </button>
                    <button type="button" class="tl-pop-option" data-anim-interp="smooth">
                      <span>Suave</span>
                      <small>Inicio y fin suaves</small>
                    </button>
                    <button type="button" class="tl-pop-option" data-anim-interp="easeIn">
                      <span>Entrada suave</span>
                      <small>Acelera al salir</small>
                    </button>
                    <button type="button" class="tl-pop-option" data-anim-interp="easeOut">
                      <span>Salida suave</span>
                      <small>Frena al llegar</small>
                    </button>
                    <button type="button" class="tl-pop-option" data-anim-interp="step">
                      <span>Escalón</span>
                      <small>Salto inmediato</small>
                    </button>
                  </div>
                </div>

                <!-- 3. Minimizar zoom (-) -->
                <button type="button" id="btn-tl-zoom-out" class="tl-icon-btn" title="Alejar línea de tiempo (ver más tiempo)">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M21 21l-4.35-4.35M8 11h6" />
                  </svg>
                </button>

                <!-- 4. Maximizar zoom (+) -->
                <button type="button" id="btn-tl-zoom-in" class="tl-icon-btn" title="Acercar línea de tiempo (más detalle)">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M21 21l-4.35-4.35M11 8v6M8 11h6" />
                  </svg>
                </button>

                <span class="tl-sep"></span>

                <!-- 5. Reproducción: segundo cero, anterior, play/stop, siguiente -->
                <button type="button" id="btn-tl-zero" class="tl-icon-btn" title="Regresar al segundo 0">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1">
                    <line x1="6" y1="5" x2="6" y2="19" stroke-linecap="round" />
                    <polygon points="18,6 9,12 18,18" fill="currentColor" stroke="none" />
                  </svg>
                </button>

                <button type="button" id="btn-tl-prev-kf" class="tl-icon-btn" title="Ir al keyframe anterior (&lt;)">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                    <path d="M15 6l-6 6 6 6" />
                  </svg>
                </button>

                <button type="button" id="btn-tl-play" class="tl-icon-btn tl-play-btn" title="Reproducir / Pausar (Espacio)">
                  <svg class="icon-play" viewBox="0 0 24 24" fill="currentColor">
                    <polygon points="7,4 20,12 7,20" />
                  </svg>
                  <svg class="icon-pause" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="4" width="4.5" height="16" rx="1.2" />
                    <rect x="13.5" y="4" width="4.5" height="16" rx="1.2" />
                  </svg>
                </button>

                <button type="button" id="btn-tl-next-kf" class="tl-icon-btn" title="Ir al siguiente keyframe (&gt;)">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>
              </div>

              <div class="anim-tl-right">
                <div id="anim-video-tools" class="anim-video-tools" hidden>
                  <button type="button" id="btn-media-track-switch" class="mini-btn anim-media-track-badge" title="Cambiar pista activa entre Video y Audio" hidden>Video</button>
                  <button type="button" id="btn-video-split" class="mini-btn" title="Dividir segmento en el cabezal">Dividir</button>
                  <button type="button" id="btn-video-cut" class="mini-btn is-danger" title="Eliminar tramo seleccionado (cortar)">Cortar tramo</button>
                  <button type="button" id="btn-video-close-gaps" class="mini-btn" title="Juntar tramos eliminando huecos">Juntar</button>
                  <button type="button" id="btn-video-mute" class="mini-btn" title="Silenciar o activar audio" hidden>Silenciar</button>
                  <button type="button" id="btn-video-chroma" class="mini-btn" title="Editar fondo chroma y opacidad">Chroma</button>
                </div>
                <span id="anim-tl-clip-label" class="anim-tl-clip-label">Sin animación</span>

                <!-- Keyframe en esquina superior derecha -->
                <button type="button" id="btn-tl-keyframe" class="tl-icon-btn tl-kf-btn" title="Insertar o quitar keyframe en el tiempo actual">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M12 3l8 9-8 9-8-9 8-9z" fill="currentColor" fill-opacity="0.22" />
                    <line class="kf-slash" x1="4" y1="20" x2="20" y2="4" stroke="#ef4444" stroke-width="2.4" stroke-linecap="round" />
                  </svg>
                </button>
              </div>
            </div>

            <div id="anim-tl-track-wrap" class="anim-tl-track-wrap">
              <canvas id="anim-tl-canvas" class="anim-tl-canvas"></canvas>
              <div id="anim-kf-menu" class="anim-kf-menu" hidden></div>
            </div>
          </section>
`;
