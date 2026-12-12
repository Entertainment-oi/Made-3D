// Auto-extracted from studio.html for on-demand UI mounting.

export const RENDER_PREVIEW_MODAL_HTML = `
          <!-- Modal de Vista Previa de Render (antes de descargar) -->
          <div id="render-preview-modal" class="studio-modal" hidden>
            <div class="studio-modal-card preview-modal-card">
              <div class="studio-modal-head">
                <h2 id="render-preview-title" class="group-title">Resultado del render</h2>
                <button type="button" id="btn-render-preview-x" class="xyz-panel-close" aria-label="Cerrar vista previa">×</button>
              </div>
              <div class="preview-media-box">
                <img id="render-preview-img" alt="Vista previa del render" hidden />
                <video id="render-preview-video" controls loop playsinline hidden></video>
              </div>
              <div id="render-preview-meta" class="preview-meta"></div>
              <div class="studio-modal-foot">
                <button type="button" id="btn-render-preview-close" class="action-btn">Cerrar</button>
                <button type="button" id="btn-render-preview-download" class="action-btn is-accent">Descargar</button>
              </div>
            </div>
          </div>
`;
