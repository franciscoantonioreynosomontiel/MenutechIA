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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) {
    return json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY en los secretos de la función.' }, 500);
  }

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) {
    return json({ error: 'Falta la sesión del superadmin.' }, 401);
  }

  const userClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) return json({ error: 'Sesión no válida.' }, 401);

  const { data: profile, error: profileError } = await userClient
    .from('mt_profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) return json({ error: 'No se pudo leer el perfil.' }, 500);
  if (profile?.role !== 'superadmin') {
    return json({ error: 'Solo el superadmin puede crear usuarios.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }

  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const fullName = String(body.full_name ?? '').trim();
  const role = String(body.role ?? 'dev');

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Correo inválido.' }, 400);
  if (password.length < 6) {
    return json({ error: 'La contraseña debe tener al menos 6 caracteres.' }, 400);
  }
  if (!['dev', 'admin', 'superadmin'].includes(role)) return json({ error: 'Rol inválido.' }, 400);
  if (!fullName) return json({ error: 'El nombre es obligatorio.' }, 400);

  const adminClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (createError) return json({ error: createError.message }, 400);

  const { error: profileUpsertError } = await adminClient.from('mt_profiles').upsert(
    {
      id: created.user.id,
      email,
      display_name: fullName,
      role,
    },
    { onConflict: 'id' },
  );
  if (profileUpsertError) {
    await adminClient.auth.admin.deleteUser(created.user.id).catch(() => {});
    return json({ error: `No se pudo crear el perfil: ${profileUpsertError.message}` }, 500);
  }

  return json({
    user: {
      id: created.user.id,
      email,
      full_name: fullName,
      role,
    },
  });
});
