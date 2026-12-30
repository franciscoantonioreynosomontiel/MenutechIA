import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

type Asset = { kind: 'raw' | 'image'; publicId: string };

// https://res.cloudinary.com/<cuenta>/raw/upload/v123/menutech/modelos/x.glb
function parseAsset(value: unknown): Asset | null {
  let url: URL;
  try {
    url = new URL(String(value ?? ''));
  } catch {
    return null;
  }
  if (!/res\.cloudinary\.com$/i.test(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const typeIndex = parts.findIndex((part) => part === 'upload' || part === 'private' || part === 'authenticated');
  if (typeIndex < 1 || parts.length <= typeIndex + 1) return null;
  const kind = parts[typeIndex - 1];
  if (kind !== 'raw' && kind !== 'image') return null;
  const rest = parts.slice(typeIndex + 1);
  if (/^v\d+$/.test(rest[0] ?? '')) rest.shift();
  if (!rest.length) return null;
  const publicId = decodeURIComponent(rest.join('/'));
  return { kind, publicId: kind === 'image' ? publicId.replace(/\.[a-z0-9]+$/i, '') : publicId };
}

async function sha1(value: string) {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const cloudName = Deno.env.get('CLOUDINARY_CLOUD_NAME');
  const apiKey = Deno.env.get('CLOUDINARY_API_KEY');
  const apiSecret = Deno.env.get('CLOUDINARY_API_SECRET');
  if (!url || !anonKey) return json({ error: 'Falta la configuración de Supabase.' }, 500);
  if (!cloudName || !apiKey || !apiSecret) {
    return json({ error: 'Falta la clave de la API del almacenamiento de archivos.' }, 500);
  }

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return json({ error: 'Falta la sesión.' }, 401);

  const userClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) return json({ error: 'Sesión no válida.' }, 401);

  const { data: caller, error: callerError } = await userClient
    .from('mt_profiles')
    .select('role,is_active')
    .eq('id', user.id)
    .maybeSingle();
  if (callerError) return json({ error: 'No se pudo leer el perfil.' }, 500);
  if (caller?.role !== 'superadmin' || caller?.is_active === false) {
    return json({ error: 'Solo la persona con acceso total puede borrar archivos.' }, 403);
  }

  let payload: { urls?: unknown };
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Petición no válida.' }, 400);
  }
  const urls = Array.isArray(payload?.urls) ? payload.urls.slice(0, 20) : [];
  const assets = urls.map(parseAsset).filter((asset): asset is Asset => Boolean(asset));
  if (!assets.length) return json({ deleted: 0, failed: 0 });

  const deleted: string[] = [];
  const failed: string[] = [];
  for (const asset of assets) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = await sha1(`public_id=${asset.publicId}&timestamp=${timestamp}${apiSecret}`);
    const form = new URLSearchParams({
      public_id: asset.publicId,
      timestamp: String(timestamp),
      api_key: apiKey,
      signature,
    });
    try {
      const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${asset.kind}/destroy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      });
      const result = await response.json().catch(() => null);
      if (response.ok && (result?.result === 'ok' || result?.result === 'not found')) {
        deleted.push(asset.publicId);
      } else {
        failed.push(asset.publicId);
      }
    } catch {
      failed.push(asset.publicId);
    }
  }

  return json({ deleted: deleted.length, failed: failed.length, missing: urls.length - assets.length });
});
