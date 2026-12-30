import {
  CONFIG,
  cleanBrandText,
  confirmAction,
  dbActivateModel,
  dbCreateModel,
  dbDeleteModel,
  el,
  escapeHtml,
  friendlyError,
  loadModels,
  relativeTime,
  storageConfigured,
  storageFolder,
  toast,
} from './core.js';

const VARIANTS = [
  { tier: 'high', maxTextureSize: 2048, quality: 0.86, label: 'alta' },
  { tier: 'medium', maxTextureSize: 1024, quality: 0.82, label: 'media' },
  { tier: 'low', maxTextureSize: 512, quality: 0.78, label: 'baja' },
];
const MAX_SOURCE_BYTES = 140 * 1024 * 1024;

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
            <p>El .gltf con su .bin y las texturas, o un solo .glb.</p>
          </div>
          <div class="model-drop-actions">
            <button class="btn btn-sm btn-primary" type="button" data-pick>Elegir archivos</button>
            <button class="btn btn-sm btn-ghost" type="button" data-pick-folder>Elegir carpeta</button>
          </div>
          <input type="file" accept=".gltf,.glb,.bin,.png,.jpg,.jpeg,.webp" multiple hidden data-input />
          <input type="file" webkitdirectory directory multiple hidden data-folder-input />
        </div>

        <div class="model-requirements" data-requirements>
          <span class="model-req" data-req="model"><span class="model-req-dot" aria-hidden="true"></span>Modelo .gltf o .glb</span>
          <span class="model-req" data-req="bin"><span class="model-req-dot" aria-hidden="true"></span>Datos .bin</span>
          <span class="model-req" data-req="textures"><span class="model-req-dot" aria-hidden="true"></span>Texturas</span>
        </div>

        <div class="model-summary hidden" data-summary>
          <span class="model-summary-text" data-summary-text></span>
          <button class="btn btn-sm btn-ghost" type="button" data-clear>Limpiar</button>
        </div>

        <div class="model-file-list" data-files></div>

        <div class="model-help">
          <p><strong>.gltf</strong> necesita el .bin y las texturas.</p>
          <p><strong>.glb</strong> ya incluye todo en un solo archivo.</p>
        </div>

        <div class="field">
          <label for="model-name">Nombre del modelo</label>
          <input id="model-name" data-name placeholder="Asistente" autocomplete="off" />
        </div>

        <div class="model-actions">
          <button class="btn btn-primary" type="button" data-upload disabled>Comprimir y subir</button>
          <div class="model-storage-copy">
            <span class="model-note" data-storage-note></span>
            <span class="model-tiers"><span>Alta 2048</span><span>Media 1024</span><span>Baja 512</span></span>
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
  if (/\.(png|jpe?g|webp)$/i.test(name)) return { key: 'texture', label: 'Textura', tone: 'is-texture' };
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

function missingResources(json, files) {
  const lookup = fileLookup(files);
  const missing = [];
  for (const resource of [...(json.buffers || []), ...(json.images || [])]) {
    const uri = resource?.uri;
    if (!uri || /^data:/i.test(uri)) continue;
    if (!findFile(lookup, uri)) missing.push(fileNameOf(uri));
  }
  return [...new Set(missing)];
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

async function resourceMap(json, files) {
  const lookup = fileLookup(files);
  const resources = {};
  for (const resource of [...(json.buffers || []), ...(json.images || [])]) {
    const uri = resource?.uri;
    if (!uri || /^data:/i.test(uri)) continue;
    const file = findFile(lookup, uri);
    if (!file) throw new Error(`Falta el archivo ${fileNameOf(uri)}.`);
    resources[uri] = new Uint8Array(await file.arrayBuffer());
  }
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
    name: root.querySelector('[data-name]'),
    upload: root.querySelector('[data-upload]'),
    storageNote: root.querySelector('[data-storage-note]'),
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
  };

  const state = {
    models: [],
    files: [],
    mainFile: null,
    fileJson: null,
    busy: false,
    dbError: null,
    autoName: '',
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
    nodes.upload.textContent = busy ? label || 'Trabajando…' : 'Comprimir y subir';
  }

  function canUpload() {
    return Boolean(
      storageConfigured() &&
        !state.dbError &&
        state.mainFile &&
        (state.mainFile.name.toLowerCase().endsWith('.glb') || state.fileJson) &&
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
    nodes.storageNote.textContent = 'Se guardarán tres versiones: alta, media y baja.';
    nodes.upload.disabled = state.busy || !canUpload();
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
    for (const file of state.files) {
      const kind = fileKind(file.name);
      nodes.files.append(
        el(`
          <div class="model-file">
            <span class="model-file-kind ${kind.tone}">${kind.label}</span>
            <span class="model-file-name">${escapeHtml(file.name)}</span>
            <span class="model-file-size">${formatBytes(file.size)}</span>
          </div>`),
      );
    }
  }

  function clearSelection() {
    state.files = [];
    state.mainFile = null;
    state.fileJson = null;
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

  async function validateFiles(files) {
    setError();
    const list = [...files];
    const models = list.filter((file) => /\.(gltf|glb)$/i.test(file.name));
    if (models.length !== 1) {
      throw new Error('Elige un solo archivo .gltf o .glb.');
    }
    const main = models[0];
    const total = list.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_SOURCE_BYTES) {
      throw new Error('El modelo es demasiado grande para procesarlo en el navegador.');
    }

    let json = null;
    if (main.name.toLowerCase().endsWith('.gltf')) {
      json = await readJson(main);
      const missing = missingResources(json, list);
      if (missing.length) {
        throw new Error(`Faltan archivos del modelo: ${missing.join(', ')}.`);
      }
      const used = [...(json.extensionsUsed || []), ...(json.extensionsRequired || [])];
      if (used.some((name) => /KHR_draco_mesh_compression|KHR_texture_basisu/i.test(name))) {
        throw new Error('El modelo ya usa una compresión que no se puede procesar. Expórtalo sin compresión.');
      }
    }

    state.files = list;
    state.mainFile = main;
    state.fileJson = json;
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
      await validateFiles(files);
    } catch (error) {
      state.files = [];
      state.mainFile = null;
      state.fileJson = null;
      nodes.input.value = '';
      nodes.folderInput.value = '';
      renderFiles();
      renderStorage();
      setError(cleanBrandText(error.message));
    }
  }

  async function optimizeAll() {
    const { optimizeGltf, optimizeGlb } = await import('./vendor/gltf-optimizer.js');
    const isGlb = state.mainFile.name.toLowerCase().endsWith('.glb');
    let resources = null;
    let glb = null;
    if (isGlb) {
      glb = new Uint8Array(await state.mainFile.arrayBuffer());
    } else {
      resources = await resourceMap(state.fileJson, state.files);
    }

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
            glb,
            maxTextureSize: variant.maxTextureSize,
            quality: variant.quality,
            meshoptLevel: 'medium',
            onProgress,
          })
        : await optimizeGltf({
            json: state.fileJson,
            resources,
            maxTextureSize: variant.maxTextureSize,
            quality: variant.quality,
            meshoptLevel: 'medium',
            onProgress,
          });
      outputs.push({ ...variant, glb: result });
    }
    return outputs;
  }

  async function handleUpload() {
    if (state.busy || !canUpload()) return;
    setError();
    setBusy(true, 'Comprimiendo…');
    try {
      const outputs = await optimizeAll();
      setProgress(64, 'Subiendo versiones…');
      setBusy(true, 'Subiendo…');

      const baseName = nodes.name.value.trim() || state.mainFile.name.replace(/\.[^.]+$/, '') || 'modelo';
      const stamp = Date.now().toString(36);
      const urls = {};
      const sizes = {};
      for (let index = 0; index < outputs.length; index += 1) {
        const output = outputs[index];
        if (output.glb.byteLength > 100 * 1024 * 1024) {
          throw new Error('Una de las versiones supera el tamaño máximo de subida.');
        }
        const result = await uploadAsset(new Blob([output.glb], { type: 'model/gltf-binary' }), 'raw', {
          publicId: `${slugify(baseName)}-${output.tier}-${stamp}`,
          fileName: `${slugify(baseName)}-${output.tier}.glb`,
          mimeType: 'model/gltf-binary',
        });
        urls[`gltf_${output.tier}_url`] = result.url;
        sizes[`size_${output.tier}`] = result.bytes || output.glb.byteLength;
        setProgress(66 + ((index + 1) / outputs.length) * 24, `Subiendo versión ${output.label}…`);
      }

      let posterUrl = null;
      try {
        const poster = await posterFromPreview(nodes.preview, urls.gltf_high_url);
        if (poster) {
          const uploaded = await uploadAsset(poster, 'image', {
            publicId: `${slugify(baseName)}-poster-${stamp}`,
            fileName: `${slugify(baseName)}-poster.webp`,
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
      toast(activated ? 'Modelo actualizado.' : 'Modelo guardado. Actívalo desde la lista.', {
        type: activated ? 'success' : 'info',
      });
    } catch (error) {
      setError(friendlyError(error, 'No se pudo preparar el modelo.'));
      setProgress(0, '');
      nodes.progress.classList.add('hidden');
    } finally {
      setBusy(false);
      hideProgressLater();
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
      const ok = confirmAction('Se quitará el modelo de la lista. El archivo seguirá en el almacenamiento. ¿Continuar?');
      if (!ok) return;
      remove.disabled = true;
      try {
        await dbDeleteModel(id);
        if (model.is_active) {
          const next = state.models.find((item) => item.id !== id);
          if (next) await dbActivateModel(next.id);
        }
        await refresh();
        toast('Modelo quitado.', { type: 'success' });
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
  nodes.name.addEventListener('input', () => {
    if (nodes.name.value !== state.autoName) state.autoName = '';
  });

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
  nodes.drop.addEventListener('drop', (event) => {
    if (state.busy) return;
    const files = event.dataTransfer?.files;
    if (files?.length) handleInput(files);
  });

  refreshButton?.addEventListener('click', () => refresh());

  render();
  await refresh();
}
