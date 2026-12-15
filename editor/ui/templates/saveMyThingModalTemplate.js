// Auto-extracted from studio.html for on-demand UI mounting.

export const SAVE_MY_THING_MODAL_HTML = `
          <!-- Modal de confirmación para guardar en Escena > Mis Cosas -->
          <div id="save-my-thing-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="save-my-thing-title" hidden>
            <div class="studio-modal-card save-mything-card">
              <div class="studio-modal-head">
                <h2 id="save-my-thing-title" class="group-title">Guardar en Mis Cosas</h2>
                <button type="button" id="btn-save-mything-x" class="xyz-panel-close" aria-label="Cerrar">×</button>
              </div>
              <p class="save-mything-desc">¿Deseas guardar este elemento en <strong>Escena › Mis Cosas</strong> para reutilizarlo en cualquier proyecto?</p>
              <div class="save-mything-preview-box">
                <img id="save-mything-preview" class="save-mything-preview-img" alt="Vista previa del elemento" />
                <div class="save-mything-meta">
                  <span id="save-mything-kind" class="save-mything-kind-badge">Objeto</span>
                  <div id="save-mything-summary" class="save-mything-summary">Objeto 3D</div>
                </div>
              </div>
              <div class="field-row">
                <label class="field-label" for="save-mything-name">Nombre en Mis Cosas</label>
                <input type="text" id="save-mything-name" class="paint-mgr-inline-input" maxlength="64" placeholder="Mi objeto..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false" />
              </div>
              <div class="studio-modal-foot">
                <button type="button" id="btn-save-mything-cancel" class="action-btn">Cancelar</button>
                <button type="button" id="btn-save-mything-confirm" class="action-btn is-accent">Guardar en Mis Cosas</button>
              </div>
            </div>
          </div>
`;
