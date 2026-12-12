// Auto-extracted from studio.html for on-demand UI mounting.

export const EXPORT_MODAL_HTML = `
          <!-- Modal de Opciones de Exportación -->
          <div id="export-options-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="export-opt-title" hidden>
            <div class="studio-modal-card export-options-card">
              <div class="studio-modal-head">
                <h2 id="export-opt-title" class="group-title">Opciones de exportación</h2>
                <button type="button" id="btn-export-opt-x" class="xyz-panel-close" aria-label="Cancelar exportación">×</button>
              </div>

              <div class="export-opt-section">
                <div class="field-row">
                  <label class="field-label" for="export-opt-scope">Alcance</label>
                  <select id="export-opt-scope" class="input-select">
                    <option value="scene">Toda la escena</option>
                    <option value="selected">Solo un objeto específico</option>
                  </select>
                </div>
                <div id="export-opt-target-row" class="field-row" hidden>
                  <label class="field-label" for="export-opt-target">Objeto a exportar</label>
                  <select id="export-opt-target" class="input-select"></select>
                </div>
              </div>

              <div class="export-opt-section">
                <div class="export-opt-subtitle">Contenido a incluir</div>
                <label id="row-export-opt-rigging" class="check-row">
                  <input type="checkbox" id="export-opt-rigging" checked />
                  <span>Rigging y esqueleto</span>
                </label>
                <label id="row-export-opt-textures" class="check-row">
                  <input type="checkbox" id="export-opt-textures" checked />
                  <span>Texturas, pintura y UVs</span>
                </label>
                <div id="export-opt-tex-mode-row" class="export-opt-subchoices" hidden>
                  <div class="export-opt-subtitle">Cómo exportar varias texturas</div>
                  <label class="tex-bg-choice">
                    <input type="radio" name="export-opt-tex-mode" id="export-opt-tex-individual" value="individual" checked />
                    <div class="tex-bg-choice-text">
                      <strong>Usar todas por individual</strong>
                      <small>Mantiene cada malla con su textura y sus UVs originales por separado.</small>
                    </div>
                  </label>
                  <label class="tex-bg-choice">
                    <input type="radio" name="export-opt-tex-mode" id="export-opt-tex-merge" value="merge" />
                    <div class="tex-bg-choice-text">
                      <strong>Fusionar todas las texturas en una sola</strong>
                      <small>Reempaca las mallas exportadas en un solo atlas sin modificar tus texturas originales de la escena.</small>
                    </div>
                  </label>
                </div>
                <label id="row-export-opt-animations" class="check-row">
                  <input type="checkbox" id="export-opt-animations" checked />
                  <span>Animaciones</span>
                </label>
              </div>

              <div id="export-opt-optimize-section" class="export-opt-section" hidden>
                <div class="export-opt-subtitle">Optimización MadeOptimize (WASM)</div>
                <label id="row-export-opt-optimize" class="check-row">
                  <input type="checkbox" id="export-opt-optimize" checked />
                  <span>Optimizar caché y vértices GPU</span>
                </label>
                <label id="row-export-opt-draco" class="check-row">
                  <input type="checkbox" id="export-opt-draco" />
                  <span>Comprimir geometría con Draco (archivo más ligero)</span>
                </label>
              </div>

              <div id="export-opt-anim-wrap" class="export-opt-anim-wrap" hidden>
                <div class="export-opt-anim-head">
                  <span id="export-anim-desc" class="export-anim-desc">Clips detectados</span>
                  <div class="export-anim-quick">
                    <button type="button" id="btn-export-opt-anim-all" class="mini-btn">Todas</button>
                    <button type="button" id="btn-export-opt-anim-none" class="mini-btn">Ninguna</button>
                  </div>
                </div>
                <div id="export-opt-anim-list" class="export-anim-list"></div>
              </div>

              <div class="studio-modal-foot">
                <button type="button" id="btn-export-opt-cancel" class="action-btn">Cancelar</button>
                <button type="button" id="btn-export-opt-confirm" class="action-btn is-accent">Exportar</button>
              </div>
            </div>
          </div>
`;
