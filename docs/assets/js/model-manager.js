import {
  CONFIG,
  cleanBrandText,
  confirmAction,
  dbActivateModel,
  dbCreateModel,
  dbDeleteModel,
  dbSetModelPoster,
  deleteModelAssets,
  el,
  escapeHtml,
  friendlyError,
  loadModels,
  relativeTime,
  storageConfigured,
  storageFolder,
  toast,
} from './core.js';
import { BLANK_TEXTURE, buildGlb, compressionLabels, mimeOf, readGlb } from './gltf-pack.js';

const VARIANTS = [
  { tier: 'high', maxTextureSize: 2048, quality: 0.85, meshoptLevel: 'medium', label: 'alta' },
  { tier: 'medium', maxTextureSize: 768, quality: 0.75, meshoptLevel: 'medium', label: 'media' },
  { tier: 'low', maxTextureSize: 256, quality: 0.62, meshoptLevel: 'high', label: 'baja' },
];
const MAX_SOURCE_BYTES = 250 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
// Por encima de este tamaño recomprimir en el navegador puede agotar la memoria.
const OPTIMIZE_LIMIT = 150 * 1024 * 1024;
const USEFUL_FILE = /\.(gltf|glb|bin|png|jpe?g|webp|avif|ktx2)$/i;

function fail(message) {
  const error = new Error(message);
  error.ownMessage = true;
  return error;
}

const TEMPLATE = `
  <div class="model-manager">
    <div class="model-status">
      <div class="model-status-main">
        <span class="model-status-label">Modelo activo</span>
        <span class="model-status-name" data-active-name>Sin modelo</span>
      </div>
      <div class="model-status-side">
        <span class="model-storage-pill" data-storage-pill>
          <span class="model-dot" aria-hidden="true"></span>
          <span data-storage-state>Comprobando almacenamiento</span>
        </span>
        <span class="model-status-meta" data-active-meta></span>
      </div>
    </div>

    <div class="model-poster-card">
      <div class="model-poster-preview">
        <img data-poster-img alt="Póster de bienvenida" hidden />
      </div>
      <div class="model-poster-copy">
        <div class="model-poster-head">
          <span class="model-status-label">Póster 2D de bienvenida</span>
          <span class="model-poster-note" data-poster-note>Sin póster</span>
        </div>
        <p class="model-note">Se muestra mientras carga el modelo 3D. Usa una imagen vertical.</p>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden data-poster-input />
        <div class="model-poster-actions">
          <button class="btn btn-sm btn-primary" type="button" data-poster-pick>Elegir imagen</button>
          <button class="btn btn-sm" type="button" data-poster-save disabled>Guardar póster</button>
          <button class="btn btn-sm btn-ghost" type="button" data-poster-reset disabled>Quitar póster</button>
        </div>
      </div>
    </div>

    <div class="model-grid">
      <div class="model-form">
        <div class="model-drop" data-drop>
          <span class="model-drop-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 16V4" />
              <path d="m7 9 5-5 5 5" />
              <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
            </svg>
          </span>
          <div class="model-drop-copy">
            <strong>Arrastra aquí los archivos del modelo</strong>
            <p>El .gltf con su .bin y las texturas, o un solo .glb. También puedes soltar la carpeta completa.</p>
          </div>
          <div class="model-drop-actions">
            <button class="btn btn-sm btn-primary" type="button" data-pick>Elegir archivos</button>
            <button class="btn btn-sm btn-ghost" type="button" data-pick-folder>Elegir carpeta</button>
          </div>
          <input type="file" accept=".gltf,.glb,.bin,.png,.jpg,.jpeg,.webp,.avif,.ktx2" multiple hidden data-input />
          <input type="file" webkitdirectory directory multiple hidden data-folder-input />
        </div>

        <div class="model-requirements" data-requirements>
          <span class="model-req" data-req="model"><span class="model-req-dot" aria-hidden="true"></span>Modelo .gltf o .glb</span>
          <span class="model-req" data-req="bin"><span class="model-req-dot" aria-hidden="true"></span>Datos .bin</span>
          <span class="model-req" data-req="textures"><span class="model-req-dot" aria-hidden="true"></span>Texturas</span>
        </div>

        <div class="model-notice hidden" data-notice role="status"></div>

        <div class="model-summary hidden" data-summary>
          <span class="model-summary-text" data-summary-text></span>
          <button class="btn btn-sm btn-ghost" type="button" data-clear>Limpiar</button>
        </div>

        <div class="model-file-list" data-files></div>

        <div class="model-help">
          <p><strong>.gltf</strong> necesita el .bin y las texturas.</p>
          <p><strong>.glb</strong> ya incluye todo en un solo archivo.</p>
          <p>Si el modelo ya viene comprimido (Draco, KTX2 o meshopt), se sube tal cual.</p>
        </div>

        <div class="field">
          <label for="model-name">Nombre del modelo</label>
          <input id="model-name" data-name placeholder="Asistente" autocomplete="off" />
        </div>

        <div class="model-actions">
          <button class="btn btn-primary" type="button" data-upload disabled>Comprimir y subir</button>
          <div class="model-storage-copy">
            <span class="model-note" data-storage-note></span>
            <span class="model-tiers" data-tiers><span>Alta 2048</span><span>Media 768</span><span>Baja 256</span></span>
          </div>
        </div>

        <div class="model-progress hidden" data-progress>
          <div class="model-progress-bar"><div class="model-progress-fill" data-progress-fill></div></div>
          <span class="model-progress-text" data-progress-text></span>
        </div>
        <div class="model-error hidden" data-error role="alert"></div>
      </div>

      <div class="model-preview">
        <span class="model-status-label">Vista previa</span>
        <div class="model-preview-frame">
          <model-viewer
            data-preview
            alt="Vista previa del modelo"
            camera-controls
            touch-action="pan-y"
            interaction-prompt="none"
            environment-image="neutral"
            tone-mapping="neutral"
            shadow-intensity="0.6"
          ></model-viewer>
          <div class="model-preview-empty" data-preview-empty>La vista previa aparecerá aquí.</div>
        </div>
        <span class="model-note" data-preview-note>Sin modelo activo.</span>
      </div>
    </div>

    <div class="model-list-head">
      <span class="model-status-label">Modelos guardados</span>
      <span class="model-note">Solo uno puede estar activo.</span>
    </div>
    <div class="model-list" data-list></div>
  </div>
`;

function formatBytes(value) {
  const bytes = Number(value);
  if (!bytes) return '—';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fileKind(name) {
  if (/\.(gltf|glb)$/i.test(name)) return { key: 'model', label: 'Modelo', tone: 'is-model' };
  if (/\.bin$/i.test(name)) return { key: 'bin', label: 'Datos', tone: 'is-bin' };
  if (/\.(png|jpe?g|webp|avif|ktx2)$/i.test(name)) return { key: 'texture', label: 'Textura', tone: 'is-texture' };
  return { key: 'other', label: 'Archivo', tone: 'is-other' };
}

function countFiles(files) {
  const counts = { model: 0, bin: 0, texture: 0, other: 0, total: 0 };
  for (const file of files) {
    counts[fileKind(file.name).key] += 1;
    counts.total += file.size;
  }
  return counts;
}

function slugify(value) {
  return String(value || 'modelo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'modelo';
}

function fileNameOf(uri) {
  const clean = String(uri).split(/[?#]/)[0];
  try {
    return decodeURIComponent(clean.split('/').pop() || '');
  } catch {
    return clean.split('/').pop() || '';
  }
}

function fileLookup(files) {
  const lookup = new Map();
  for (const file of files) {
    lookup.set(file.name, file);
    if (file.webkitRelativePath) lookup.set(file.webkitRelativePath, file);
  }
  return lookup;
}

function findFile(lookup, uri) {
  if (lookup.has(uri)) return lookup.get(uri);
  const name = fileNameOf(uri);
  if (lookup.has(name)) return lookup.get(name);
  for (const file of lookup.values()) {
    if (file.name === name) return file;
  }
  return null;
}

// Separa los recursos del modelo entre los que están y los que faltan. Las
// texturas ausentes no bloquean la subida; el bloque binario sí.
function resourceMaps(json, files) {
  const lookup = fileLookup(files);
  const buffers = new Map();
  const images = new Map();
  const missingBuffers = [];
  const missingImages = [];
  for (const resource of json?.buffers || []) {
    const uri = resource?.uri;
    if (!uri || /^data:/i.test(uri)) continue;
    const file = findFile(lookup, uri);
    if (file) buffers.set(uri, file);
    else missingBuffers.push(fileNameOf(uri));
  }
  for (const resource of json?.images || []) {
    const uri = resource?.uri;
    if (!uri || /^data:/i.test(uri)) continue;
    const file = findFile(lookup, uri);
    if (file) images.set(uri, file);
    else missingImages.push(fileNameOf(uri));
  }
  return {
    buffers,
    images,
    missingBuffers: [...new Set(missingBuffers)],
    missingImages: [...new Set(missingImages)],
  };
}

function readJson(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('No se pudo leer el modelo.'));
    reader.onload = () => {
      try {
        resolve(JSON.parse(String(reader.result || '').replace(/^\uFEFF/, '')));
      } catch {
        reject(new Error('El archivo .gltf no tiene un formato válido.'));
      }
    };
    reader.readAsText(file);
  });
}

function readFileBytes(file) {
  return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

function withRelativePath(file, path) {
  try {
    Object.defineProperty(file, 'webkitRelativePath', { value: path, configurable: true });
  } catch {
    // La ruta relativa solo ayuda a encontrar recursos en subcarpetas.
  }
  return file;
}

// Al soltar una carpeta el navegador solo entrega la carpeta, así que hay que
// recorrerla para quedarse con el .gltf, el .bin y las texturas.
async function filesFromDrop(transfer) {
  const entries = [...(transfer?.items || [])]
    .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
    .filter(Boolean);
  if (!entries.length) return [...(transfer?.files || [])];

  const files = [];
  const walk = async (entry, prefix = '') => {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject)).catch(() => null);
      if (file) files.push(withRelativePath(file, `${prefix}${entry.name}`));
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject)).catch(() => []);
      if (!batch.length) break;
      for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
    }
  };
  for (const entry of entries) await walk(entry);
  return files;
}

// El optimizador necesita todos los recursos juntos; las texturas que faltan se
// sustituyen por un PNG blanco para no detener la subida.
async function optimizerResources(maps) {
  const resources = {};
  for (const [uri, file] of maps.buffers) resources[uri] = await readFileBytes(file);
  for (const [uri, file] of maps.images) resources[uri] = await readFileBytes(file);
  for (const uri of maps.missingImages) resources[uri] = BLANK_TEXTURE;
  return resources;
}

function uploadEndpoint(kind) {
  const cloudName = String(CONFIG.cloudinary?.cloudName || '').trim();
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${kind}/upload`;
}

async function uploadAsset(blob, kind, { publicId, fileName, mimeType }) {
  const form = new FormData();
  form.append('file', new File([blob], fileName, { type: mimeType }));
  form.append('upload_preset', CONFIG.cloudinary.uploadPreset);
  const folder = storageFolder();
  if (folder) form.append('folder', folder);
  if (publicId) form.append('public_id', publicId);

  const response = await fetch(uploadEndpoint(kind), { method: 'POST', body: form });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.error) {
    throw new Error(payload?.error?.message || 'No se pudo subir el archivo.');
  }
  if (!payload?.secure_url) throw new Error('No se pudo subir el archivo.');
  return { url: payload.secure_url, bytes: Number(payload.bytes || blob.size) };
}

function posterFromPreview(viewer, src) {
  return new Promise((resolve) => {
    if (!viewer || typeof viewer.toBlob !== 'function') {
      resolve(null);
      return;
    }
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      viewer.removeEventListener('load', onLoad);
      viewer.removeEventListener('error', onError);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 5000);
    const onLoad = async () => {
      try {
        const blob = await viewer.toBlob({ mimeType: 'image/webp', qualityArgument: 0.9, idealAspect: true });
        finish(blob || null);
      } catch {
        finish(null);
      }
    };
    const onError = () => finish(null);
    if (viewer.getAttribute('src') === src && viewer.loaded) {
      onLoad();
    } else {
      viewer.addEventListener('load', onLoad);
      viewer.addEventListener('error', onError);
      viewer.setAttribute('src', src);
    }
  });
}

export async function mountModelManager({ root, refreshButton }) {
  if (!root) return;
  const viewerClass = customElements.get('model-viewer');
  if (viewerClass) {
    viewerClass.meshoptDecoderLocation = 'assets/js/vendor/meshopt_decoder.js';
  }
  root.innerHTML = TEMPLATE;

  const nodes = {
    activeName: root.querySelector('[data-active-name]'),
    activeMeta: root.querySelector('[data-active-meta]'),
    drop: root.querySelector('[data-drop]'),
    pick: root.querySelector('[data-pick]'),
    pickFolder: root.querySelector('[data-pick-folder]'),
    input: root.querySelector('[data-input]'),
    folderInput: root.querySelector('[data-folder-input]'),
    files: root.querySelector('[data-files]'),
    summary: root.querySelector('[data-summary]'),
    summaryText: root.querySelector('[data-summary-text]'),
    clear: root.querySelector('[data-clear]'),
    reqModel: root.querySelector('[data-req="model"]'),
    reqBin: root.querySelector('[data-req="bin"]'),
    reqTextures: root.querySelector('[data-req="textures"]'),
    notice: root.querySelector('[data-notice]'),
    name: root.querySelector('[data-name]'),
    upload: root.querySelector('[data-upload]'),
    storageNote: root.querySelector('[data-storage-note]'),
    tiers: root.querySelector('[data-tiers]'),
    storagePill: root.querySelector('[data-storage-pill]'),
    storageState: root.querySelector('[data-storage-state]'),
    progress: root.querySelector('[data-progress]'),
    progressFill: root.querySelector('[data-progress-fill]'),
    progressText: root.querySelector('[data-progress-text]'),
    error: root.querySelector('[data-error]'),
    preview: root.querySelector('[data-preview]'),
    previewNote: root.querySelector('[data-preview-note]'),
    previewEmpty: root.querySelector('[data-preview-empty]'),
    list: root.querySelector('[data-list]'),
    posterImg: root.querySelector('[data-poster-img]'),
    posterNote: root.querySelector('[data-poster-note]'),
    posterInput: root.querySelector('[data-poster-input]'),
    posterPick: root.querySelector('[data-poster-pick]'),
    posterSave: root.querySelector('[data-poster-save]'),
    posterReset: root.querySelector('[data-poster-reset]'),
  };

  const state = {
    models: [],
    files: [],
    mainFile: null,
    json: null,
    glb: null,
    bin: null,
    maps: null,
    missingImages: [],
    compression: [],
    sourceBytes: 0,
    note: '',
    busy: false,
    dbError: null,
    autoName: '',
    posterFile: null,
    posterPreview: '',
  };

  try {
    const viewer = await Promise.race([
      customElements.whenDefined('model-viewer').then(() => customElements.get('model-viewer')),
      new Promise((resolve) => setTimeout(() => resolve(null), 3500)),
    ]);
    if (viewer) viewer.meshoptDecoderLocation = 'assets/js/vendor/meshopt_decoder.js';
  } catch {
    // La vista previa es opcional.
  }

  function setError(message = '') {
    nodes.error.textContent = message;
    nodes.error.classList.toggle('hidden', !message);
  }

  function setProgress(value, message) {
    nodes.progress.classList.remove('hidden');
    nodes.progressFill.style.width = `${Math.max(0, Math.min(100, value))}%`;
    nodes.progressText.textContent = message;
  }

  function hideProgressLater() {
    setTimeout(() => {
      if (state.busy) return;
      nodes.progress.classList.add('hidden');
      nodes.progressFill.style.width = '0';
      nodes.progressText.textContent = '';
    }, 1400);
  }

  function setBusy(busy, label = '') {
    state.busy = busy;
    nodes.upload.disabled = busy || !canUpload();
    nodes.pick.disabled = busy;
    nodes.pickFolder.disabled = busy;
    nodes.input.disabled = busy;
    nodes.folderInput.disabled = busy;
    nodes.clear.disabled = busy;
    nodes.upload.textContent = busy ? label || 'Trabajando…' : uploadLabel();
    renderPoster();
  }

  function uploadLabel() {
    return usesSingleVersion() ? 'Subir modelo' : 'Comprimir y subir';
  }

  function canUpload() {
    return Boolean(
      storageConfigured() &&
        !state.dbError &&
        state.mainFile &&
        state.json &&
        state.files.length,
    );
  }

  function activeModel() {
    return state.models.find((model) => model.is_active) ?? state.models[0] ?? null;
  }

  function previewUrl(model) {
    if (!model) return CONFIG.welcome?.modelUrl || '';
    return model.gltf_medium_url || model.gltf_high_url || model.gltf_low_url || '';
  }

  function clearPosterSelection() {
    if (state.posterPreview) URL.revokeObjectURL(state.posterPreview);
    state.posterFile = null;
    state.posterPreview = '';
    nodes.posterInput.value = '';
  }

  function renderPoster() {
    if (!nodes.posterImg) return;
    const model = activeModel();
    const saved = model?.poster_url || '';
    const src = state.posterPreview || saved;
    if (src) {
      if (nodes.posterImg.getAttribute('src') !== src) nodes.posterImg.src = src;
      nodes.posterImg.hidden = false;
    } else {
      nodes.posterImg.removeAttribute('src');
      nodes.posterImg.hidden = true;
    }
    nodes.posterNote.textContent = state.posterFile
      ? 'Listo para guardar'
      : saved
        ? 'Póster personalizado'
        : 'Sin póster';
    nodes.posterPick.disabled = state.busy || !model;
    nodes.posterSave.disabled = state.busy || !model || !state.posterFile;
    nodes.posterReset.disabled = state.busy || !model || !saved;
  }

  function renderStorage() {
    const ready = storageConfigured();
    const blocked = !ready || Boolean(state.dbError);
    nodes.storagePill.classList.toggle('is-ok', ready && !state.dbError);
    nodes.storagePill.classList.toggle('is-warn', blocked);
    nodes.storageState.textContent = blocked ? 'Revisar almacenamiento' : 'Almacenamiento listo';

    if (!ready) {
      nodes.storageNote.textContent = 'Falta configurar el almacenamiento de archivos.';
      nodes.upload.disabled = true;
      return;
    }
    if (state.dbError) {
      nodes.storageNote.textContent = 'No se pudo leer la lista de modelos. Revisa la preparación de la base de datos.';
      nodes.upload.disabled = true;
      return;
    }
    const single = usesSingleVersion();
    nodes.storageNote.textContent = single
      ? 'Se guardará una sola versión, sin recomprimir.'
      : 'Se guardarán tres versiones: alta, media y baja.';
    nodes.tiers.classList.toggle('hidden', single);
    if (!state.busy) nodes.upload.textContent = uploadLabel();
    nodes.upload.disabled = state.busy || !canUpload();
  }

  function usesSingleVersion() {
    return Boolean(state.compression.length) || state.sourceBytes > OPTIMIZE_LIMIT;
  }

  function renderRequirements() {
    const counts = countFiles(state.files);
    const isGlb = Boolean(state.mainFile && /\.glb$/i.test(state.mainFile.name));
    const binOptional = isGlb || !state.files.length;
    const texturesOptional = isGlb || !state.files.length;

    nodes.reqModel.classList.toggle('is-ok', counts.model > 0);
    nodes.reqBin.classList.toggle('is-ok', counts.bin > 0);
    nodes.reqTextures.classList.toggle('is-ok', counts.texture > 0);
    nodes.reqBin.classList.toggle('is-optional', binOptional);
    nodes.reqTextures.classList.toggle('is-optional', texturesOptional);
    nodes.reqBin.title = isGlb ? 'Opcional cuando usas .glb' : '';
    nodes.reqTextures.title = isGlb ? 'Opcional cuando usas .glb' : '';
  }

  function renderNotice() {
    const parts = [];
    if (state.note) parts.push(state.note);
    if (state.compression.length) {
      parts.push(`El modelo ya viene comprimido (${state.compression.join(', ')}). Se sube tal cual, sin recomprimir.`);
    }
    if (!state.compression.length && state.sourceBytes > OPTIMIZE_LIMIT) {
      parts.push('El modelo es muy grande para recomprimirlo; se sube tal cual.');
    }
    if (state.missingImages.length) {
      parts.push(`No se encontraron estas texturas: ${state.missingImages.join(', ')}. Se usarán en blanco.`);
    }
    nodes.notice.textContent = parts.join(' ');
    nodes.notice.classList.toggle('hidden', !parts.length);
  }

  function renderSummary(counts) {
    if (!state.files.length) {
      nodes.summary.classList.add('hidden');
      nodes.summaryText.textContent = '';
      return;
    }

    const parts = [];
    if (counts.model) parts.push(`${counts.model} modelo${counts.model === 1 ? '' : 's'}`);
    if (counts.bin) parts.push(`${counts.bin} .bin`);
    if (counts.texture) parts.push(`${counts.texture} textura${counts.texture === 1 ? '' : 's'}`);
    if (counts.other) parts.push(`${counts.other} archivo${counts.other === 1 ? '' : 's'}`);
    parts.push(formatBytes(counts.total));

    nodes.summaryText.textContent = parts.join(' · ');
    nodes.summary.classList.remove('hidden');
  }

  function renderFiles() {
    nodes.files.innerHTML = '';
    const counts = countFiles(state.files);
    renderSummary(counts);
    renderRequirements();
    renderNotice();
    state.files.forEach((file, index) => {
      const kind = fileKind(file.name);
      const main = file === state.mainFile;
      nodes.files.append(
        el(`
          <div class="model-file${main ? ' is-main' : ''}">
            <span class="model-file-kind ${kind.tone}">${kind.label}</span>
            <span class="model-file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
            <span class="model-file-size">${formatBytes(file.size)}</span>
            <button class="model-file-remove" type="button" data-remove="${index}" aria-label="Quitar ${escapeHtml(file.name)}" title="Quitar archivo">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>`),
      );
    });
  }

  function clearSelection() {
    state.files = [];
    state.mainFile = null;
    state.json = null;
    state.glb = null;
    state.bin = null;
    state.maps = null;
    state.missingImages = [];
    state.compression = [];
    state.sourceBytes = 0;
    state.note = '';
    state.autoName = '';
    nodes.input.value = '';
    nodes.folderInput.value = '';
    nodes.name.value = '';
    setError();
    renderFiles();
    renderStorage();
  }

  function renderStatus() {
    const model = activeModel();
    nodes.activeName.textContent = model?.name || 'Sin modelo';
    nodes.activeMeta.textContent = model?.created_at ? relativeTime(model.created_at) : '';
    const url = previewUrl(model);
    const size = model?.size_medium || model?.size_high || model?.size_low;
    const note = model
      ? `${model.name || 'Modelo'}${size ? ` · ${formatBytes(size)}` : ''}`
      : 'Sin modelo activo.';
    nodes.previewNote.textContent = note;
    nodes.previewEmpty.classList.toggle('is-hidden', Boolean(url));
    if (url) {
      if (nodes.preview.getAttribute('src') !== url) nodes.preview.setAttribute('src', url);
    } else {
      nodes.preview.removeAttribute('src');
    }
  }

  function renderList() {
    nodes.list.innerHTML = '';
    if (state.dbError) {
      nodes.list.append(el(`<p class="model-empty">${escapeHtml(friendlyError(state.dbError, 'No se pudo leer la lista de modelos.'))}</p>`));
      return;
    }
    if (!state.models.length) {
      nodes.list.append(el('<p class="model-empty">Todavía no hay modelos.</p>'));
      return;
    }
    for (const model of state.models) {
      const active = Boolean(model.is_active);
      const item = el(`
        <div class="model-item${active ? ' is-active' : ''}">
          <div class="model-item-main">
            <span class="model-item-name">${escapeHtml(model.name || 'Modelo')}</span>
            <span class="model-item-meta">${escapeHtml(relativeTime(model.created_at))} · ${formatBytes(model.size_medium || model.size_high || model.size_low)}</span>
          </div>
          <div class="model-item-actions">
            ${active ? '<span class="pill">Activo</span>' : `<button class="btn btn-sm" type="button" data-activate="${escapeHtml(model.id)}">Activar</button>`}
            <button class="btn btn-sm btn-ghost" type="button" data-delete="${escapeHtml(model.id)}">Quitar</button>
          </div>
        </div>`);
      nodes.list.append(item);
    }
  }

  function render() {
    renderStorage();
    renderFiles();
    renderStatus();
    renderPoster();
    renderList();
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  async function refresh() {
    try {
      state.models = await loadModels();
      state.dbError = null;
    } catch (error) {
      state.models = [];
      state.dbError = error;
    }
    render();
  }

  function chooseModel(models) {
    if (models.length === 1) return models[0];
    const binary = models.filter((file) => /\.glb$/i.test(file.name));
    return binary.length === 1 ? binary[0] : models[0];
  }

  function hasExternalImages(json) {
    return (json?.images || []).some((image) => image?.uri && !/^data:/i.test(image.uri));
  }

  async function applySelection(list) {
    setError();
    const files = [...list].filter((file) => USEFUL_FILE.test(file.name) && file.size > 0);
    if (!files.length) throw fail('Elige un archivo .gltf o .glb.');
    const models = files.filter((file) => /\.(gltf|glb)$/i.test(file.name));
    if (!models.length) throw fail('Falta el archivo .gltf o .glb.');
    const main = chooseModel(models);
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_SOURCE_BYTES) {
      throw fail(`Los archivos suman ${formatBytes(total)} y el máximo para procesarlos en el navegador es ${formatBytes(MAX_SOURCE_BYTES)}.`);
    }

    let json = null;
    let glb = null;
    let bin = null;
    if (/\.glb$/i.test(main.name)) {
      glb = await readFileBytes(main);
      ({ json, bin } = readGlb(glb));
    } else {
      json = await readJson(main);
    }
    const maps = resourceMaps(json, files);
    if (maps.missingBuffers.length) {
      throw fail(`Falta el archivo de datos ${maps.missingBuffers.join(', ')}. Añadelo y vuelve a intentarlo.`);
    }

    state.files = files;
    state.mainFile = main;
    state.json = json;
    state.glb = glb;
    state.bin = bin;
    state.maps = maps;
    state.missingImages = maps.missingImages;
    state.compression = compressionLabels(json);
    state.sourceBytes = total;
    state.note = models.length > 1 ? `Se usará ${main.name}.` : '';

    const base = main.name.replace(/\.[^.]+$/, '');
    if (!nodes.name.value || nodes.name.value === state.autoName) {
      nodes.name.value = base;
      state.autoName = base;
    }
    renderFiles();
    renderStorage();
  }

  async function handleInput(files) {
    if (state.busy || !files || !files.length) return;
    try {
      await applySelection(files);
    } catch (error) {
      state.files = [];
      state.mainFile = null;
      state.json = null;
      state.glb = null;
      state.bin = null;
      state.maps = null;
      state.missingImages = [];
      state.compression = [];
      state.sourceBytes = 0;
      state.note = '';
      nodes.input.value = '';
      nodes.folderInput.value = '';
      renderFiles();
      renderStorage();
      setError(cleanBrandText(error.message));
    }
  }

  async function removeFile(index) {
    if (state.busy) return;
    const remaining = state.files.filter((_, position) => position !== index);
    if (!remaining.some((file) => /\.(gltf|glb)$/i.test(file.name))) {
      clearSelection();
      return;
    }
    try {
      await applySelection(remaining);
    } catch (error) {
      state.files = remaining;
      state.mainFile = null;
      state.json = null;
      state.glb = null;
      state.bin = null;
      state.maps = null;
      state.missingImages = [];
      state.compression = [];
      state.sourceBytes = 0;
      state.note = '';
      renderFiles();
      renderStorage();
      setError(cleanBrandText(error.message));
    }
  }

  async function optimizeAll() {
    const { optimizeGltf, optimizeGlb } = await import('./vendor/gltf-optimizer.js');
    const isGlb = /\.glb$/i.test(state.mainFile.name);
    const resources = isGlb ? null : await optimizerResources(state.maps);

    const outputs = [];
    for (let index = 0; index < VARIANTS.length; index += 1) {
      const variant = VARIANTS[index];
      const base = (index / VARIANTS.length) * 62;
      const span = 62 / VARIANTS.length;
      const onProgress = (stage, info) => {
        let fraction = 0.2;
        let label = variant.label;
        if (stage === 'textures') {
          fraction = 0.35 + (info.total ? (info.index / info.total) * 0.4 : 0.2);
          label = `Comprimiendo texturas (${variant.label})`;
        } else if (stage === 'geometry') {
          fraction = 0.8;
          label = `Comprimiendo geometría (${variant.label})`;
        } else {
          fraction = 0.95;
          label = `Preparando archivo (${variant.label})`;
        }
        setProgress(base + span * fraction, label);
      };

      const result = isGlb
        ? await optimizeGlb({
            glb: state.glb,
            maxTextureSize: variant.maxTextureSize,
            quality: variant.quality,
            meshoptLevel: variant.meshoptLevel,
            onProgress,
          })
        : await optimizeGltf({
            json: state.json,
            resources,
            maxTextureSize: variant.maxTextureSize,
            quality: variant.quality,
            meshoptLevel: variant.meshoptLevel,
            onProgress,
          });
      outputs.push({ ...variant, glb: result });
    }
    return outputs;
  }

  async function packModel() {
    if (state.glb && !hasExternalImages(state.json)) return state.glb;
    const buffers = new Map();
    for (const [uri, file] of state.maps.buffers) buffers.set(uri, await readFileBytes(file));
    const images = new Map();
    for (const [uri, file] of state.maps.images) {
      images.set(uri, { bytes: await readFileBytes(file), mime: mimeOf(uri) });
    }
    return buildGlb(state.json, {
      buffer: (uri) => buffers.get(uri) ?? null,
      image: (uri) => images.get(uri) ?? null,
      embedded: (index) => (index === 0 ? state.bin : null),
    });
  }

  async function buildOutputs() {
    if (usesSingleVersion()) {
      return { single: true, glb: await packModel() };
    }
    try {
      return { single: false, outputs: await optimizeAll() };
    } catch (error) {
      console.warn('[menutech] no se pudo recomprimir el modelo:', error);
      state.note = 'El modelo no se pudo recomprimir; se sube tal cual.';
      renderNotice();
      return { single: true, glb: await packModel() };
    }
  }

  function uploadFile(glb, publicId, fileName) {
    if (glb.byteLength > MAX_UPLOAD_BYTES) {
      throw fail(`El archivo final ocupa ${formatBytes(glb.byteLength)} y el máximo por archivo es ${formatBytes(MAX_UPLOAD_BYTES)}. Reduce las texturas.`);
    }
    return uploadAsset(new Blob([glb], { type: 'model/gltf-binary' }), 'raw', {
      publicId,
      fileName,
      mimeType: 'model/gltf-binary',
    });
  }

  async function handleUpload() {
    if (state.busy || !canUpload()) return;
    setError();
    setBusy(true, 'Preparando…');
    try {
      const built = await buildOutputs();
      const baseName = nodes.name.value.trim() || state.mainFile.name.replace(/\.[^.]+$/, '') || 'modelo';
      const slug = slugify(baseName);
      const stamp = Date.now().toString(36);
      const urls = {};
      const sizes = {};

      if (built.single) {
        setProgress(64, 'Subiendo modelo…');
        setBusy(true, 'Subiendo…');
        const result = await uploadFile(built.glb, `${slug}-${stamp}`, `${slug}.glb`);
        urls.gltf_high_url = result.url;
        urls.gltf_medium_url = result.url;
        urls.gltf_low_url = result.url;
        const bytes = result.bytes || built.glb.byteLength;
        sizes.size_high = bytes;
        sizes.size_medium = bytes;
        sizes.size_low = bytes;
      } else {
        setProgress(64, 'Subiendo versiones…');
        setBusy(true, 'Subiendo…');
        for (let index = 0; index < built.outputs.length; index += 1) {
          const output = built.outputs[index];
          const result = await uploadFile(
            output.glb,
            `${slug}-${output.tier}-${stamp}`,
            `${slug}-${output.tier}.glb`,
          );
          urls[`gltf_${output.tier}_url`] = result.url;
          sizes[`size_${output.tier}`] = result.bytes || output.glb.byteLength;
          setProgress(66 + ((index + 1) / built.outputs.length) * 24, `Subiendo versión ${output.label}…`);
        }
      }

      let posterUrl = null;
      try {
        const poster = await posterFromPreview(nodes.preview, urls.gltf_high_url);
        if (poster) {
          const uploaded = await uploadAsset(poster, 'image', {
            publicId: `${slug}-poster-${stamp}`,
            fileName: `${slug}-poster.webp`,
            mimeType: poster.type || 'image/webp',
          });
          posterUrl = uploaded.url;
        }
      } catch {
        posterUrl = null;
      }

      setProgress(94, 'Guardando modelo…');
      const model = await dbCreateModel({
        name: baseName,
        gltf_high_url: urls.gltf_high_url,
        gltf_medium_url: urls.gltf_medium_url,
        gltf_low_url: urls.gltf_low_url,
        poster_url: posterUrl,
        size_high: sizes.size_high ?? null,
        size_medium: sizes.size_medium ?? null,
        size_low: sizes.size_low ?? null,
      });
      let activated = true;
      try {
        await dbActivateModel(model.id);
      } catch {
        activated = false;
      }

      setProgress(100, 'Modelo listo.');
      clearSelection();
      await refresh();
      const saved = activated ? 'Modelo actualizado.' : 'Modelo guardado. Actívalo desde la lista.';
      toast(built.single ? `${saved} Se subió sin recomprimir.` : saved, {
        type: activated ? 'success' : 'info',
      });
    } catch (error) {
      setError(error?.ownMessage ? cleanBrandText(error.message) : friendlyError(error, 'No se pudo preparar el modelo.'));
      setProgress(0, '');
      nodes.progress.classList.add('hidden');
    } finally {
      setBusy(false);
      hideProgressLater();
    }
  }

  function choosePoster(file) {
    if (!file) return;
    const validType = /^image\/(png|jpe?g|webp|svg\+xml)$/i.test(file.type || '');
    const validName = /\.(png|jpe?g|webp|svg)$/i.test(file.name || '');
    if (!validType && !validName) {
      setError('El póster debe ser PNG, JPG, WebP o SVG.');
      return;
    }
    clearPosterSelection();
    state.posterFile = file;
    state.posterPreview = URL.createObjectURL(file);
    setError();
    renderPoster();
  }

  async function savePoster() {
    const model = activeModel();
    if (!model || !state.posterFile || state.busy) return;
    setBusy(true, 'Guardando póster…');
    try {
      const stamp = Date.now().toString(36);
      const base = slugify(model.name || 'modelo');
      const uploaded = await uploadAsset(state.posterFile, 'image', {
        publicId: `${base}-poster-${stamp}`,
        fileName: `${base}-poster.${(state.posterFile.name.split('.').pop() || 'png').toLowerCase()}`,
        mimeType: state.posterFile.type || 'image/png',
      });
      await dbSetModelPoster(model.id, uploaded.url);
      state.models = state.models.map((item) =>
        item.id === model.id ? { ...item, poster_url: uploaded.url } : item,
      );
      clearPosterSelection();
      render();
      toast('Póster guardado.', { type: 'success' });
    } catch (error) {
      setError(friendlyError(error, 'No se pudo guardar el póster.'));
    } finally {
      setBusy(false);
    }
  }

  async function resetPoster() {
    const model = activeModel();
    if (!model || state.busy) return;
    setBusy(true, 'Quitando póster…');
    try {
      await dbSetModelPoster(model.id, null);
      state.models = state.models.map((item) =>
        item.id === model.id ? { ...item, poster_url: null } : item,
      );
      clearPosterSelection();
      render();
      toast('Se quitó el póster.', { type: 'success' });
    } catch (error) {
      setError(friendlyError(error, 'No se pudo quitar el póster.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleListClick(event) {
    const activate = event.target.closest('[data-activate]');
    if (activate) {
      activate.disabled = true;
      try {
        await dbActivateModel(activate.dataset.activate);
        await refresh();
        toast('Modelo activado.', { type: 'success' });
      } catch (error) {
        toast(friendlyError(error, 'No se pudo activar el modelo.'), { type: 'error' });
        activate.disabled = false;
      }
      return;
    }
    const remove = event.target.closest('[data-delete]');
    if (remove) {
      const id = remove.dataset.delete;
      const model = state.models.find((item) => item.id === id);
      if (!model) return;
      const ok = confirmAction('Se quitará el modelo y se borrarán sus archivos. ¿Continuar?');
      if (!ok) return;
      remove.disabled = true;
      try {
        const removed = await deleteModelAssets([
          model.gltf_high_url,
          model.gltf_medium_url,
          model.gltf_low_url,
          model.poster_url,
        ]);
        await dbDeleteModel(id);
        if (model.is_active) {
          const next = state.models.find((item) => item.id !== id);
          if (next) await dbActivateModel(next.id);
        }
        await refresh();
        toast(removed ? 'Modelo y archivos eliminados.' : 'Modelo eliminado.', { type: 'success' });
      } catch (error) {
        toast(friendlyError(error, 'No se pudo quitar el modelo.'), { type: 'error' });
        remove.disabled = false;
      }
    }
  }

  nodes.pick.addEventListener('click', () => nodes.input.click());
  nodes.pickFolder.addEventListener('click', () => nodes.folderInput.click());
  nodes.input.addEventListener('change', () => handleInput(nodes.input.files));
  nodes.folderInput.addEventListener('change', () => handleInput(nodes.folderInput.files));
  nodes.clear.addEventListener('click', clearSelection);
  nodes.upload.addEventListener('click', handleUpload);
  nodes.list.addEventListener('click', handleListClick);
  nodes.files.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove]');
    if (button) removeFile(Number(button.dataset.remove));
  });
  nodes.name.addEventListener('input', () => {
    if (nodes.name.value !== state.autoName) state.autoName = '';
  });
  nodes.posterPick.addEventListener('click', () => nodes.posterInput.click());
  nodes.posterInput.addEventListener('change', () => choosePoster(nodes.posterInput.files?.[0]));
  nodes.posterSave.addEventListener('click', savePoster);
  nodes.posterReset.addEventListener('click', resetPoster);

  for (const name of ['dragenter', 'dragover']) {
    nodes.drop.addEventListener(name, (event) => {
      event.preventDefault();
      nodes.drop.classList.add('is-dragging');
    });
  }
  for (const name of ['dragleave', 'drop']) {
    nodes.drop.addEventListener(name, (event) => {
      event.preventDefault();
      nodes.drop.classList.remove('is-dragging');
    });
  }
  nodes.drop.addEventListener('drop', async (event) => {
    if (state.busy) return;
    const files = await filesFromDrop(event.dataTransfer);
    if (files.length) handleInput(files);
  });

  refreshButton?.addEventListener('click', () => refresh());

  render();
  await refresh();
}
