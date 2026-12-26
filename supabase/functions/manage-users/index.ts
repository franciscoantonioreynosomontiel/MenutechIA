import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ASSIGNABLE_ROLES = ['dev', 'admin', 'monitor'];
const BAN_FOREVER = '876000h';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function roleOf(value: unknown) {
  const role = String(value ?? '').trim();
  return ASSIGNABLE_ROLES.includes(role) ? role : null;
}

function emailOf(value: unknown) {
  return String(value ?? '').trim().toLowerCase();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('MENUTECH_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) {
    return json({ error: 'Falta la service role de Supabase en los secretos de la función.' }, 500);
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
    return json({ error: 'Solo la persona con acceso total puede gestionar usuarios.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }

  const action = String(body.action ?? '');
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (action === 'create') {
    const email = emailOf(body.email);
    const password = String(body.password ?? '');
    const fullName = String(body.full_name ?? '').trim();
    const role = body.role === undefined ? 'dev' : roleOf(body.role);

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Correo inválido.' }, 400);
    if (password.length < 6) {
      return json({ error: 'La contraseña debe tener al menos 6 caracteres.' }, 400);
    }
    if (!fullName) return json({ error: 'El nombre es obligatorio.' }, 400);
    if (!role) return json({ error: 'Rol inválido.' }, 400);

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (createError) return json({ error: createError.message }, 400);

    const { error: profileError } = await admin.from('mt_profiles').upsert(
      {
        id: created.user.id,
        email,
        display_name: fullName,
        role,
        is_active: true,
      },
      { onConflict: 'id' },
    );
    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
      return json({ error: `No se pudo crear el perfil: ${profileError.message}` }, 500);
    }

    return json({ user: { id: created.user.id, email, full_name: fullName, role } });
  }

  const userId = String(body.user_id ?? '').trim();
  if (!userId) return json({ error: 'Falta el usuario.' }, 400);

  const { data: target, error: targetError } = await admin
    .from('mt_profiles')
    .select('id,role,is_active')
    .eq('id', userId)
    .maybeSingle();
  if (targetError) return json({ error: 'No se pudo leer el usuario.' }, 500);
  if (!target) return json({ error: 'El usuario no existe.' }, 404);
  if (target.role === 'superadmin' && target.id !== user.id) {
    return json({ error: 'No puedes modificar a otra persona con acceso total.' }, 403);
  }

  if (action === 'delete') {
    if (target.id === user.id) return json({ error: 'No puedes eliminar tu propio usuario.' }, 400);
    if (target.role === 'superadmin') {
      return json({ error: 'No puedes eliminar a otra persona con acceso total.' }, 403);
    }

    const { count, error: countError } = await admin
      .from('mt_openhands_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', target.id);
    if (countError) return json({ error: 'No se pudieron revisar las cuentas del usuario.' }, 500);
    if (count) {
      return json({ error: 'Reasigna sus cuentas antes de eliminar este usuario.' }, 409);
    }

    const { error: deleteError } = await admin.auth.admin.deleteUser(target.id);
    if (deleteError) return json({ error: deleteError.message }, 400);
    return json({ ok: true });
  }

  if (action === 'disconnect' || action === 'reconnect') {
    if (target.id === user.id) return json({ error: 'No puedes desconectar tu propio usuario.' }, 400);
    if (target.role === 'superadmin') {
      return json({ error: 'No puedes desconectar a otra persona con acceso total.' }, 403);
    }

    const active = action === 'reconnect';
    const { error: authError } = await admin.auth.admin.updateUserById(target.id, {
      ban_duration: active ? 'none' : BAN_FOREVER,
    });
    if (authError) return json({ error: authError.message }, 500);

    const { error: profileError } = await admin
      .from('mt_profiles')
      .update({ is_active: active })
      .eq('id', target.id);
    if (profileError) return json({ error: profileError.message }, 500);

    return json({ ok: true, is_active: active });
  }

  if (action === 'update') {
    const fullName = body.full_name === undefined ? undefined : String(body.full_name ?? '').trim();
    const email = body.email === undefined ? undefined : emailOf(body.email);
    const password = body.password === undefined ? undefined : String(body.password ?? '');
    const role = body.role === undefined ? undefined : roleOf(body.role);

    if (fullName !== undefined && !fullName) return json({ error: 'El nombre es obligatorio.' }, 400);
    if (email !== undefined && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return json({ error: 'Correo inválido.' }, 400);
    }
    if (password !== undefined && password.length < 6) {
      return json({ error: 'La contraseña debe tener al menos 6 caracteres.' }, 400);
    }
    if (body.role !== undefined && !role) return json({ error: 'Rol inválido.' }, 400);
    if (role && target.id === user.id && role !== 'superadmin') {
      return json({ error: 'No puedes cambiarte el rol a ti mismo.' }, 400);
    }

    const authPatch: Record<string, unknown> = {};
    if (email !== undefined) {
      authPatch.email = email;
      authPatch.email_confirm = true;
    }
    if (password !== undefined && password) authPatch.password = password;
    if (fullName !== undefined) authPatch.user_metadata = { full_name: fullName };
    if (Object.keys(authPatch).length) {
      const { error: authError } = await admin.auth.admin.updateUserById(target.id, authPatch);
      if (authError) return json({ error: authError.message }, 400);
    }

    const profilePatch: Record<string, unknown> = {};
    if (fullName !== undefined) profilePatch.display_name = fullName;
    if (email !== undefined) profilePatch.email = email;
    if (role) profilePatch.role = role;
    if (Object.keys(profilePatch).length) {
      const { error: profileError } = await admin
        .from('mt_profiles')
        .update(profilePatch)
        .eq('id', target.id);
      if (profileError) return json({ error: profileError.message }, 500);
    }

    return json({ user: { id: target.id, full_name: fullName, email, role } });
  }

  return json({ error: 'Acción no válida.' }, 400);
});
