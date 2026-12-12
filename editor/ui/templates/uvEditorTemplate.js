// Auto-extracted from studio.html for on-demand UI mounting.

export const UV_RESTORE_PILL_HTML = `
          <button type="button" id="btn-uv-restore-panel" class="uv-restore-pill is-restore-uv" title="Mostrar editor de UV" hidden>⇄ Volver UV</button>
`;

export const UV_EDITOR_HTML = `
        <div id="uv-split-resizer" class="uv-split-resizer" role="separator" aria-label="Redimensionar escena 3D y editor de UV" hidden>
          <span class="uv-split-grip" aria-hidden="true"></span>
        </div>

        <!-- Editor interactivo de UV (pantalla dividida: 3D izquierda, UV derecha) -->
        <section id="uv-editor-panel" class="uv-editor-panel" aria-label="Editor interactivo de UV" hidden>
          <div class="uv-topbar">
            <div class="uv-topbar-group">
              <span class="uv-topbar-title">Editor UV</span>
              <span id="uv-mode-badge" class="uv-mode-badge">Por islas / caras</span>
            </div>
            <div class="uv-topbar-group uv-topbar-actions">
              <button type="button" id="btn-uv-toggle-3d" class="shader-btn is-active" title="Mostrar u ocultar escena 3D">3D</button>
              <button type="button" id="btn-uv-swap-sides" class="shader-btn" title="Intercambiar lado de la escena 3D y editor UV">⇄ Mover</button>
              <button type="button" id="btn-uv-toggle-panel" class="shader-btn is-active" title="Ocultar editor UV para seleccionar caras en 3D">UV</button>
              <button type="button" id="btn-uv-cancel" class="shader-btn is-danger" title="Descartar cambios de UV">Cancelar</button>
              <button type="button" id="btn-uv-done" class="shader-btn is-primary" title="Guardar UVs ajustadas">Hecho</button>
            </div>
          </div>

          <div class="uv-subbar">
            <div class="uv-topbar-group">
              <button type="button" class="shader-btn is-active" data-uv-tool="move" title="Mover UVs seleccionadas">Mover</button>
              <button type="button" class="shader-btn" data-uv-tool="scale" title="Escalar UVs seleccionadas">Escalar</button>
              <button type="button" class="shader-btn" data-uv-tool="rotate" title="Rotar UVs seleccionadas">Rotar</button>
              <button type="button" class="shader-btn" data-uv-tool="pan" title="Desplazar vista del lienzo UV">Pan</button>
              <div class="shader-zoom-group" role="group" aria-label="Zoom UV">
                <button type="button" id="btn-uv-zoom-out" class="shader-btn is-icon" title="Alejar mapa UV">−</button>
                <button type="button" id="btn-uv-fit" class="shader-btn" title="Centrar vista UV">Centrar</button>
                <button type="button" id="btn-uv-zoom-in" class="shader-btn is-icon" title="Acercar mapa UV">+</button>
              </div>
            </div>
            <div class="uv-topbar-group">
              <button type="button" id="btn-uv-carry-paint" class="shader-btn is-active" aria-pressed="true" title="Trasladar también lo pintado cuando mueves o escalas las UVs">Llevar pintura</button>
              <button type="button" id="btn-uv-sel-all" class="shader-btn" title="Seleccionar todas las UVs">Todo</button>
              <button type="button" id="btn-uv-sel-none" class="shader-btn" title="Deseleccionar UVs">Nada</button>
              <button type="button" id="btn-uv-sel-inv" class="shader-btn" title="Invertir selección UV">Inv.</button>
              <button type="button" id="btn-uv-auto-repack" class="shader-btn is-primary" title="Reubicar todas las UVs automáticamente sin superposición">Reubicar auto</button>
            </div>
          </div>

          <div id="uv-stage-wrap" class="uv-stage-wrap">
            <canvas id="uv-editor-canvas" class="uv-editor-canvas"></canvas>
            <button type="button" id="btn-uv-restore-3d" class="uv-restore-pill is-restore-3d" title="Volver a mostrar escena 3D" hidden>⇄ Volver 3D</button>
            <div id="uv-status-bar" class="uv-status-bar">Toca una cara en 3D para seleccionar/deseleccionar · Mantén presionado y arrastra para selección múltiple</div>
          </div>
        </section>

`;

export const UV_MODALS_HTML = `
          <!-- Modal de elección de modo para Editar UV -->
          <div id="uv-mode-choice-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="uv-mode-choice-title" hidden>
            <div class="studio-modal-card rig-choice-card">
              <div class="studio-modal-head">
                <div>
                  <h2 id="uv-mode-choice-title" class="group-title">Editar UV</h2>
                  <p id="uv-mode-choice-sub" class="rig-choice-sub">Elige cómo quieres organizar y mover las piezas de la textura:</p>
                </div>
                <button type="button" id="btn-uv-choice-x" class="xyz-panel-close" aria-label="Cerrar">×</button>
              </div>
              <div class="rig-choice-grid">
                <button type="button" id="btn-uv-choice-island" class="rig-choice-btn is-ik">
                  <span class="rig-choice-badge is-ik">Islas</span>
                  <strong>UV por caras / islas</strong>
                  <small>Un cubo se divide en 6 caras y una esfera ("círculo") en 2 círculos (mitades). Al tocar seleccionas toda la cara o mitad completa.</small>
                </button>
                <button type="button" id="btn-uv-choice-triangle" class="rig-choice-btn">
                  <span class="rig-choice-badge">Triángulos</span>
                  <strong>UV por triángulo individual</strong>
                  <small>Cada triángulo queda independiente para poder mover, rotar o escalar cada pieza por separado.</small>
                </button>
              </div>
              <div class="studio-modal-foot">
                <button type="button" id="btn-uv-choice-cancel" class="action-btn">Cancelar</button>
              </div>
            </div>
          </div>

          <!-- Modal de reubicación automática dentro del Editor UV -->
          <div id="uv-repack-modal" class="studio-modal" role="dialog" aria-modal="true" aria-labelledby="uv-repack-title" hidden>
            <div class="studio-modal-card rig-choice-card">
              <div class="studio-modal-head">
                <div>
                  <h2 id="uv-repack-title" class="group-title">Reubicar UVs automáticamente</h2>
                  <p class="rig-choice-sub">¿Qué deseas hacer con la pintura actual al reacomodar las piezas?</p>
                </div>
                <button type="button" id="btn-uv-repack-x" class="xyz-panel-close" aria-label="Cerrar">×</button>
              </div>
              <div class="rig-choice-grid">
                <button type="button" id="btn-uv-repack-keep" class="rig-choice-btn is-ik">
                  <span class="rig-choice-badge is-ik">Conservar</span>
                  <strong>Conservar lo pintado</strong>
                  <small>Reacomoda todas las UVs sin superponerlas y traslada tu pintura actual a sus nuevas posiciones.</small>
                </button>
                <button type="button" id="btn-uv-repack-fresh" class="rig-choice-btn">
                  <span class="rig-choice-badge">Nueva</span>
                  <strong>Con textura nueva</strong>
                  <small>Reacomoda todas las UVs limpiamente y crea un lienzo limpio con el color base.</small>
                </button>
              </div>
              <div class="studio-modal-foot">
                <button type="button" id="btn-uv-repack-cancel" class="action-btn">Cancelar</button>
              </div>
            </div>
          </div>
`;
