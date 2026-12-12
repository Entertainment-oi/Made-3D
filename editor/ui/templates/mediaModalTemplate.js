// Auto-extracted from studio.html for on-demand UI mounting.

export const MEDIA_MODAL_HTML = `
          <!-- Mini-editor de Imagen / Video (Chroma Key + Opacidad) -->
          <div id="media-editor-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="media-editor-title" hidden>
            <div class="studio-modal-card media-editor-card">
              <div class="studio-modal-head">
                <h2 id="media-editor-title" class="group-title">Importar imagen / video</h2>
                <button type="button" id="btn-media-x" class="xyz-panel-close" aria-label="Cerrar">×</button>
              </div>

              <div class="media-preview-wrap" title="Toca sobre el fondo para elegir el color a quitar">
                <canvas id="media-preview-canvas" class="media-preview-canvas"></canvas>
                <span class="media-preview-tip">Toca el fondo para usar cuentagotas</span>
              </div>

              <div id="media-video-controls" class="media-video-controls" hidden>
                <button type="button" id="btn-media-video-play" class="mini-btn is-accent">Reproducir</button>
                <input type="range" id="media-video-scrub" min="0" max="1" step="0.02" value="0" />
                <span id="media-video-time" class="val-num">0.0s / 0.0s</span>
              </div>

              <div class="media-editor-section">
                <div class="media-editor-subhead">
                  <span>Quitar fondo (Chroma / Transparencia)</span>
                </div>
                <div class="media-preset-grid">
                  <button type="button" class="media-preset-btn is-active" data-media-preset="none">
                    <span class="media-swatch is-checker"></span>
                    <span>Original</span>
                  </button>
                  <button type="button" class="media-preset-btn" data-media-preset="green">
                    <span class="media-swatch" style="background:#00b140"></span>
                    <span>Verde</span>
                  </button>
                  <button type="button" class="media-preset-btn" data-media-preset="white">
                    <span class="media-swatch" style="background:#ffffff"></span>
                    <span>Blanco</span>
                  </button>
                  <button type="button" class="media-preset-btn" data-media-preset="black">
                    <span class="media-swatch" style="background:#000000"></span>
                    <span>Negro</span>
                  </button>
                  <button type="button" class="media-preset-btn" data-media-preset="blue">
                    <span class="media-swatch" style="background:#0047bb"></span>
                    <span>Azul</span>
                  </button>
                  <button type="button" class="media-preset-btn" data-media-preset="custom">
                    <span class="media-swatch is-custom"></span>
                    <span>Elegir</span>
                  </button>
                </div>

                <div id="media-custom-color-row" class="field-row" hidden>
                  <label class="field-label" for="media-custom-color">Color personalizado (o toca la imagen)</label>
                  <input type="color" id="media-custom-color" class="input-color" value="#00b140" />
                </div>

                <div id="media-chroma-sliders" class="media-chroma-sliders" hidden>
                  <div class="field-row">
                    <label class="field-label" for="media-tolerance">Tolerancia de color <span id="media-tolerance-val" class="val-num">26%</span></label>
                    <input type="range" id="media-tolerance" min="2" max="90" step="1" value="26" />
                  </div>
                  <div class="field-row">
                    <label class="field-label" for="media-softness">Suavizado de borde <span id="media-softness-val" class="val-num">12%</span></label>
                    <input type="range" id="media-softness" min="0" max="50" step="1" value="12" />
                  </div>
                </div>

                <div class="field-row">
                  <label class="field-label" for="media-opacity">Opacidad <span id="media-opacity-val" class="val-num">100%</span></label>
                  <input type="range" id="media-opacity" min="0" max="100" step="1" value="100" />
                </div>
              </div>

              <div id="media-target-section" class="media-target-section" hidden>
                <label class="check-row"><input type="radio" name="media-target" id="media-target-plane" value="plane" checked /> Crear plano 3D con transparencia / chroma</label>
                <label class="check-row"><input type="radio" name="media-target" id="media-target-texture" value="texture" /> Aplicar como textura al objeto seleccionado</label>
              </div>

              <label id="media-extract-audio-row" class="check-row" hidden>
                <input type="checkbox" id="media-extract-audio-check" checked />
                <span id="media-extract-audio-label">Importar audio del video como pista editable</span>
              </label>

              <label id="media-open-anim-row" class="check-row" hidden>
                <input type="checkbox" id="media-open-anim-check" checked />
                <span>Abrir en modo Animación con línea de tiempo del video</span>
              </label>

              <div class="studio-modal-foot">
                <button type="button" id="btn-media-cancel" class="action-btn">Cancelar</button>
                <button type="button" id="btn-media-confirm" class="action-btn is-accent">Importar</button>
              </div>
            </div>
          </div>
`;
