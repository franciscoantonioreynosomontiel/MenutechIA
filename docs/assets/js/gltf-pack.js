// Empaquetado de modelos. Sirve para subir un .gltf con su .bin y sus texturas
// como un único .glb autocontenido, sin recomprimir la geometría.

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
// PNG blanco de 1x1 para las texturas que no se encontraron.
export const BLANK_TEXTURE = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4//8/AAX+Av4zEpUUAAAAAElFTkSuQmCC'),
  (char) => char.charCodeAt(0),
);

const MIME_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  ktx2: 'image/ktx2',
};

const COMPRESSION_LABELS = [
  ['KHR_draco_mesh_compression', 'Draco'],
  ['KHR_texture_basisu', 'KTX2'],
  ['EXT_meshopt_compression', 'meshopt'],
];

export function mimeOf(uri) {
  const extension = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(String(uri || ''))?.[1]?.toLowerCase();
  return MIME_TYPES[extension] || 'application/octet-stream';
}

export function extensionNames(json) {
  return [...(json?.extensionsUsed || []), ...(json?.extensionsRequired || [])];
}

export function compressionLabels(json) {
  const names = extensionNames(json);
  return COMPRESSION_LABELS.filter(([name]) => names.includes(name)).map(([, label]) => label);
}

export function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) {
    throw new Error('El archivo .glb no tiene un formato válido.');
  }
  const length = Math.min(view.getUint32(8, true) || bytes.byteLength, bytes.byteLength);
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= length) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (chunkType === CHUNK_JSON && !json) {
      const text = new TextDecoder().decode(bytes.subarray(start, start + chunkLength));
      json = JSON.parse(text.replace(/\u0000+$/g, '').trim());
    } else if (chunkType === CHUNK_BIN && !bin) {
      bin = bytes.subarray(start, start + chunkLength);
    }
    offset = start + chunkLength + ((4 - (chunkLength % 4)) % 4);
  }
  if (!json) throw new Error('El archivo .glb no tiene un formato válido.');
  return { json, bin };
}

function joinParts(parts, length) {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function dataUriBytes(uri) {
  const match = /^data:([^;,]*)(;base64)?,/i.exec(uri);
  if (!match) return null;
  const body = uri.slice(match[0].length);
  if (!match[2]) return new TextEncoder().encode(decodeURIComponent(body));
  const binary = atob(body);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
}

// Devuelve un .glb con la geometría y las texturas dentro del propio archivo.
// `buffer(uri)` y `image(uri)` resuelven los recursos externos; `embedded(index)`
// devuelve el bloque binario de un .glb de origen.
export function buildGlb(json, { buffer, image, embedded } = {}) {
  const out = JSON.parse(JSON.stringify(json));
  const parts = [];
  let length = 0;
  const append = (data) => {
    const padding = (4 - (length % 4)) % 4;
    if (padding) {
      parts.push(new Uint8Array(padding));
      length += padding;
    }
    const offset = length;
    parts.push(data);
    length += data.byteLength;
    return offset;
  };

  const bufferOffsets = [];
  for (const [index, definition] of (out.buffers || []).entries()) {
    const uri = definition?.uri;
    let data = null;
    if (!uri) data = embedded?.(index) ?? null;
    else if (/^data:/i.test(uri)) data = dataUriBytes(uri);
    else data = buffer?.(uri) ?? null;
    if (!data) {
      throw new Error(`Falta el archivo de datos ${uri ? uri.split('/').pop() : 'del modelo'}.`);
    }
    bufferOffsets.push(append(data));
  }

  const bufferViews = (out.bufferViews ||= []);
  for (const view of bufferViews) {
    view.byteOffset = (view.byteOffset || 0) + (bufferOffsets[view.buffer] || 0);
    view.buffer = 0;
    const meshopt = view.extensions?.EXT_meshopt_compression;
    if (meshopt) {
      meshopt.byteOffset = (meshopt.byteOffset || 0) + (bufferOffsets[meshopt.buffer] || 0);
      meshopt.buffer = 0;
    }
  }

  for (const definition of out.images || []) {
    const uri = definition?.uri;
    if (!uri || /^data:/i.test(uri)) continue;
    const found = image?.(uri) ?? null;
    const bytes = found?.bytes ?? BLANK_TEXTURE;
    bufferViews.push({ buffer: 0, byteOffset: append(bytes), byteLength: bytes.byteLength });
    definition.bufferView = bufferViews.length - 1;
    definition.mimeType = found?.mime || 'image/png';
    delete definition.uri;
  }

  const binLength = length;
  out.buffers = binLength ? [{ byteLength: binLength }] : [];
  if (!bufferViews.length) delete out.bufferViews;

  const jsonBytes = new TextEncoder().encode(JSON.stringify(out));
  const jsonPadding = (4 - (jsonBytes.byteLength % 4)) % 4;
  const binPadding = (4 - (binLength % 4)) % 4;
  const total = 12 + 8 + jsonBytes.byteLength + jsonPadding + (binLength ? 8 + binLength + binPadding : 0);
  const glb = new Uint8Array(total);
  const view = new DataView(glb.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.byteLength + jsonPadding, true);
  view.setUint32(16, CHUNK_JSON, true);
  glb.set(jsonBytes, 20);
  glb.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonBytes.byteLength + jsonPadding);
  if (binLength) {
    const start = 20 + jsonBytes.byteLength + jsonPadding;
    view.setUint32(start, binLength + binPadding, true);
    view.setUint32(start + 4, CHUNK_BIN, true);
    glb.set(joinParts(parts, binLength), start + 8);
  }
  return glb;
}
