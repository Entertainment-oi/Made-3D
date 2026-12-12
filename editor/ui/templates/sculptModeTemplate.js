// Auto-extracted from studio.html for on-demand UI mounting.

export const SCULPT_MODE_HTML = `
          <!-- ========================== MODO ESCULPIDO: BARRA PINCELES IZQUIERDA ========================== -->
          <div id="sculpt-brush-bar" class="float-bar float-bar-left" role="toolbar" aria-label="Pinceles de esculpido" hidden>
            <button type="button" class="brush-btn is-active" data-sculpt-tool="draw" title="Dibujar volumen">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/></svg>
              <span>Dibujar</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="carve" title="Hundir o excavar superficie">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 3v9m0 0l-3.5-3.5M12 12l3.5-3.5"/><path d="M3 15c2.5 0 4.5 4 9 4s6.5-4 9-4"/></svg>
              <span>Hundir</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="clay" title="Añadir arcilla">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><ellipse cx="12" cy="14" rx="8" ry="5"/><path d="M6 12c0-3 2.5-6 6-6s6 3 6 6"/></svg>
              <span>Arcilla</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="crease" title="Hundir surco o hendidura marcada">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 10l9 8 9-8"/><path d="M12 3v10"/></svg>
              <span>Surco</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="grab" title="Agarrar y estirar">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M18 11V6a2 2 0 0 0-4 0v4"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8l-1.5-1.5a2 2 0 0 0-2.8 2.8l5 5.2A4 4 0 0 0 9.5 22H16a4 4 0 0 0 4-4v-7a2 2 0 0 0-2-2z"/></svg>
              <span>Agarrar</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="smooth" title="Suavizar relieve">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 16c3-6 7-8 10-4s5 2 8-4"/></svg>
              <span>Suavizar</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="inflate" title="Inflar volumen">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
              <span>Inflar</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="deflate" title="Desinflar / contraer hacia dentro">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="5"/><path d="M12 2v4m0 0l-2-2m2 2l2-2M12 22v-4m0 0l-2 2m2-2l2 2M2 12h4m0 0L4 10m2 2l-2 2M22 12h-4m0 0l2-2m-2 2l2 2"/></svg>
              <span>Desinflar</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="flatten" title="Aplanar superficie">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 18h16"/><path d="M7 10h10l-2 4H9z"/></svg>
              <span>Aplanar</span>
            </button>
            <button type="button" class="brush-btn" data-sculpt-tool="pinch" title="Pellizcar pliegue">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 6l6 6-6 6M20 6l-6 6 6 6"/></svg>
              <span>Pellizcar</span>
            </button>
          </div>

          <!-- ========================== MODO ESCULPIDO: BARRAS VERTICALES DERECHA (RADIO / FUERZA + ⋯) ========================== -->
          <div id="sculpt-params-bar" class="float-bar float-bar-right" aria-label="Ajustes de pincel" hidden>
            <div class="vslider-group">
              <span class="vslider-title">Radio</span>
              <span id="sculpt-radius-val" class="vslider-num">0.45</span>
              <div class="vslider-wrap">
                <input type="range" id="sculpt-radius" class="v-range" min="0.08" max="2.5" step="0.02" value="0.45" aria-label="Radio del pincel" />
              </div>
            </div>

            <div class="vslider-group">
              <span class="vslider-title">Fuerza</span>
              <span id="sculpt-strength-val" class="vslider-num">0.35</span>
              <div class="vslider-wrap">
                <input type="range" id="sculpt-strength" class="v-range" min="0.04" max="1" step="0.02" value="0.35" aria-label="Fuerza del pincel" />
              </div>
            </div>

            <div class="tool-slot tool-slot-right">
              <button type="button" id="btn-sculpt-more" class="tool-cube-btn" title="Opciones de esculpido">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="19" cy="12" r="2" />
                </svg>
              </button>
              <div id="pop-sculpt-more" class="side-flyout flyout-right flyout-wide" hidden>
                <div class="flyout-header">
                  <span class="flyout-title">Opciones de esculpido</span>
                  <button type="button" class="flyout-close-btn" data-close-flyout aria-label="Cerrar">×</button>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Malla activa</span>
                  <select id="sculpt-target-mesh" class="input-select-compact flyout-mesh-select" aria-label="Cambiar malla activa para esculpir"></select>
                </div>
                <button type="button" id="btn-sculpt-subdivide" class="mini-accent-btn btn-full">Subdividir ×4</button>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Simplificar (WASM) <span id="sculpt-simplify-val">50%</span></span>
                  <input type="range" id="sculpt-simplify-ratio" min="10" max="90" step="5" value="50" />
                </div>
                <button type="button" id="btn-sculpt-simplify" class="mini-btn btn-full">Reducir polígonos</button>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Curva caída</span>
                  <select id="sculpt-falloff" class="input-select-compact"></select>
                </div>
                <div class="flyout-slider-row">
                  <span class="flyout-label">Simetría</span>
                  <select id="sculpt-symmetry" class="input-select-compact"></select>
                </div>
                <label class="check-row-compact"><input type="checkbox" id="sculpt-invert" /> Invertir dirección</label>
                <label class="check-row-compact"><input type="checkbox" id="sculpt-front-only" checked /> Solo caras frontales</label>
                <div class="flyout-divider"></div>
                <div class="flyout-grid2">
                  <button type="button" id="btn-sculpt-clay-mat" class="mini-btn">Mat. Arcilla</button>
                  <button type="button" id="btn-sculpt-new-clay" class="mini-btn">+ Esfera</button>
                </div>
                <div id="sculpt-mesh-info" class="flyout-info"></div>
              </div>
            </div>
          </div>
`;
