// Auto-extracted from studio.html for on-demand UI mounting.

export const SHADER_RESTORE_PILL_HTML = `
          <button type="button" id="btn-shader-restore-panel" class="shader-restore-pill is-restore-nodes" title="Volver a mostrar editor de nodos" hidden>⇄ Volver Nodos</button>
`;

export const SHADER_EDITOR_HTML = `
        <div id="shader-split-resizer" class="shader-split-resizer" role="separator" aria-label="Redimensionar paneles del editor de shaders" hidden>
          <span class="shader-split-grip" aria-hidden="true"></span>
        </div>

        <!-- Editor visual de Shaders por nodos (derecha en horizontal, abajo en vertical) -->
        <section id="shader-editor-panel" class="shader-editor-panel" aria-label="Editor de Shaders por nodos" hidden>
          <div id="shader-topbar" class="shader-topbar">
            <div class="shader-topbar-group shader-topbar-left">
              <button type="button" id="btn-shader-new" class="shader-btn is-primary" title="Crear nuevo shader para el objeto">+ Nuevo</button>
              <button type="button" id="shader-active-label" class="shader-active-label" title="Shader activo (toca para abrir lista)">Shader 1</button>
            </div>
            <div class="shader-topbar-group shader-topbar-actions">
              <button type="button" id="btn-shader-menu" class="shader-btn is-icon shader-menu-btn" title="Lista y opciones de shaders" aria-label="Menú de shaders" aria-expanded="false">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <line x1="4" y1="6" x2="20" y2="6" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="18" x2="20" y2="18" />
                </svg>
              </button>
              <button type="button" id="btn-shader-toggle-preview" class="shader-btn is-active" title="Mostrar u ocultar vista previa 3D">3D</button>
              <button type="button" id="btn-shader-swap-sides" class="shader-btn" title="Intercambiar lado de la vista 3D y nodos">⇄ Mover</button>
              <button type="button" id="btn-shader-toggle-panel" class="shader-btn is-active" title="Ocultar editor de nodos para ver 3D completo">Nodos</button>
            </div>
          </div>

          <div id="shader-manager-popover" class="shader-manager-popover" hidden>
            <div class="shader-mgr-head">
              <div class="shader-mgr-title-wrap">
                <span class="shader-mgr-title">Shaders</span>
                <span id="shader-mgr-target" class="shader-mgr-target">Sin selección</span>
              </div>
              <div class="shader-mgr-head-actions">
                <button type="button" id="btn-shader-mgr-create" class="shader-btn is-primary" title="Crear nuevo shader">+ Nuevo</button>
                <button type="button" id="btn-shader-mgr-close" class="sn-popover-close" aria-label="Cerrar menú de shaders">×</button>
              </div>
            </div>
            <div id="shader-manager-list" class="shader-manager-list"></div>
          </div>

          <div class="shader-subbar">
            <div class="shader-topbar-group">
              <button type="button" id="btn-shader-add-node" class="shader-btn is-primary" title="Agregar nodo al lienzo">+ Nodo</button>
              <button type="button" id="btn-shader-templates" class="shader-btn" title="Cargar una plantilla lista">Plantillas</button>
              <button type="button" id="btn-shader-undo" class="shader-btn is-icon" title="Deshacer cambio de shader (Ctrl+Z)" aria-label="Deshacer" disabled>↶</button>
              <button type="button" id="btn-shader-redo" class="shader-btn is-icon" title="Rehacer cambio de shader (Ctrl+Y)" aria-label="Rehacer" disabled>↷</button>
              <button type="button" id="btn-shader-del-node" class="shader-btn is-danger" title="Eliminar nodo o cable seleccionado" disabled>Quitar</button>
              <div class="shader-zoom-group" role="group" aria-label="Zoom de nodos">
                <button type="button" id="btn-shader-zoom-out" class="shader-btn is-icon" title="Alejar nodos">−</button>
                <button type="button" id="btn-shader-fit" class="shader-btn" title="Centrar y ajustar grafo">Centrar</button>
                <button type="button" id="btn-shader-zoom-in" class="shader-btn is-icon" title="Acercar nodos">+</button>
              </div>
            </div>
            <div class="shader-topbar-group shader-topbar-actions">
              <span id="shader-object-status" class="shader-status-pill shader-obj-pill">Sin selección</span>
              <span id="shader-status-badge" class="shader-status-pill">0n</span>
              <button type="button" id="btn-shader-code" class="shader-btn" title="Ver GLSL y WGSL generado">Código</button>
            </div>
          </div>

          <div class="sn-stage-wrap">
            <div id="shader-node-stage" class="sn-stage" aria-label="Lienzo de nodos de shader"></div>

            <button type="button" id="btn-shader-restore-preview" class="shader-restore-pill is-restore-3d" title="Volver a mostrar vista previa 3D" hidden>⇄ Volver 3D</button>

            <div id="pop-shader-add-node" class="sn-popover" hidden>
              <div class="sn-popover-head" data-drag-popover="add-node" title="Arrastra para mover este panel">
                <span class="sn-popover-drag-title">Añadir nodo</span>
                <button type="button" class="sn-popover-close" aria-label="Cerrar panel">×</button>
              </div>
              <input type="search" id="shader-add-search" class="sn-picker-search" placeholder="Buscar nodo (Ruido, Fresnel, Ondas...)" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" writingsuggestions="false" />
              <div id="shader-add-node-list" class="sn-picker-scroll"></div>
            </div>

            <div id="pop-shader-templates" class="sn-popover sn-popover-right" hidden>
              <div class="sn-popover-head" data-drag-popover="templates" title="Arrastra para mover este panel">
                <span class="sn-popover-drag-title">Plantillas listas</span>
                <button type="button" class="sn-popover-close" aria-label="Cerrar panel">×</button>
              </div>
              <div id="shader-templates-list" class="sn-picker-scroll"></div>
            </div>
          </div>
        </section>
`;

export const SHADER_MODALS_HTML = `
          <!-- Modal Código GLSL / WGSL generado -->
          <div id="shader-code-modal" class="studio-modal" hidden>
            <div class="studio-modal-card shader-code-card">
              <div class="studio-modal-head">
                <h2 id="shader-code-title" class="group-title">Código generado del Shader</h2>
                <button type="button" id="btn-shader-code-x" class="xyz-panel-close" aria-label="Cerrar">×</button>
              </div>
              <div class="shader-code-tabs">
                <button type="button" id="btn-code-tab-glsl" class="shader-btn is-active">GLSL ES 3.00 (WebGL2)</button>
                <button type="button" id="btn-code-tab-wgsl" class="shader-btn">WGSL (WebGPU)</button>
              </div>
              <pre id="shader-code-pre" class="shader-code-pre"></pre>
              <div class="studio-modal-foot">
                <button type="button" id="btn-shader-code-copy" class="action-btn">Copiar código</button>
                <button type="button" id="btn-shader-code-close" class="action-btn is-accent">Cerrar</button>
              </div>
            </div>
          </div>
`;
