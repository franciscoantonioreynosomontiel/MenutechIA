// MenutechIA · Edge Function "api"
// Pega este archivo completo en Supabase → Edge Functions → New function → "api".
// Los secretos se configuran en Supabase → Edge Functions → Secrets.
//
// Rutas (todas bajo /functions/v1/api):
//   GET    /health
//   GET    /admin/overview
//   GET    /admin/developers            POST /admin/developers
//   PATCH  /admin/developers/:id
//   GET    /admin/github/connections    GET  /admin/github/install-url
//   POST   /admin/github/sync           POST /admin/github/connections/:id/sync
//   DELETE /admin/github/connections/:id
//   GET    /admin/github/repositories   PATCH /admin/github/repositories/:id
//   POST   /admin/github/repositories/:id/refresh-pages
//   GET    /admin/github/assignments    POST /admin/github/assignments
//   DELETE /admin/github/assignments/:developerId
//   GET    /admin/settings              PUT  /admin/settings
//   POST   /pull-requests/refresh
//   POST   /conversations/:id/messages  (dispara GitHub Actions)
//   POST   /conversations/:id/cancel
//   POST   /conversations/:id/events    (callback del workflow, x-runner-token)
//   GET    /github/callback             (redirect de la instalación de la App)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const env = (name: string, fallback = "") => Deno.env.get(name) ?? fallback;

const SUPABASE_URL = env("SUPABASE_URL");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const GITHUB_API = env("GITHUB_API_URL", "https://api.github.com");
const FRONTEND_URL = env("FRONTEND_URL", "").replace(/\/$/, "");
const STATE_SECRET = env("GITHUB_WEBHOOK_SECRET", "change-me");

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const cors = {
  "Access-Control-Allow-Origin": env("ALLOWED_ORIGIN", "*"),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-runner-token",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const fail = (status: number, message: string, code?: string) =>
  json({ error: { message, code: code ?? "error" } }, status);

/* ----------------------------- utilidades ---------------------------- */
const encoder = new TextEncoder();

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToBytes(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/, "")
    .replace(/-----END [^-]+-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function hmac(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(STATE_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return b64url(new Uint8Array(signature));
}

async function signState(payload: Record<string, unknown>): Promise<string> {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${await hmac(body)}`;
}

async function verifyState(state: string | null): Promise<Record<string, any>> {
  if (!state) throw new Error("state ausente");
  const [body, signature] = state.split(".");
  if (!body || !signature || (await hmac(body)) !== signature) {
    throw new Error("state inválido");
  }
  const payload = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
  if (Date.now() - Number(payload.ts ?? 0) > 15 * 60 * 1000) {
    throw new Error("state caducado");
  }
  return payload;
}

/* ----------------------------- GitHub App ---------------------------- */
async function appJwt(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      iat: now - 60,
      exp: now + 540,
      iss: env("GITHUB_APP_ID"),
    }),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(env("GITHUB_APP_PRIVATE_KEY")),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    encoder.encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64url(new Uint8Array(signature))}`;
}

async function gh(path: string, options: { token: string; method?: string; body?: unknown }) {
  const response = await fetch(`${GITHUB_API}${path}`, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${options.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "MenutechIA",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(data?.message ?? `GitHub ${response.status}`);
    (error as any).status = response.status;
    throw error;
  }
  return data;
}

const appConfigured = () => Boolean(env("GITHUB_APP_ID") && env("GITHUB_APP_PRIVATE_KEY"));

async function installationToken(installationId: number | string): Promise<string> {
  const data = await gh(`/app/installations/${installationId}/access_tokens`, {
    token: await appJwt(),
    method: "POST",
  });
  return data.token;
}

async function upsertInstallation(installationId: number, actorId?: string) {
  const data = await gh(`/app/installations/${installationId}`, { token: await appJwt() });
  const row = {
    installation_id: installationId,
    account_id: data.account?.id ?? null,
    account_login: data.account?.login ?? "desconocido",
    account_type: data.account?.type === "Organization" ? "Organization" : "User",
    avatar_url: data.account?.avatar_url ?? null,
    repository_selection: data.repository_selection ?? "selected",
    permissions: data.permissions ?? {},
    connection_status: "active",
    ...(actorId ? { created_by: actorId } : {}),
  };
  const { data: saved, error } = await admin
    .from("github_connections")
    .upsert(row, { onConflict: "installation_id" })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return saved;
}

async function syncRepositoriesForConnection(connectionId: string): Promise<number> {
  const { data: connection, error } = await admin
    .from("github_connections")
    .select("*")
    .eq("id", connectionId)
    .single();
  if (error || !connection) throw new Error("Conexión no encontrada");

  const token = await installationToken(connection.installation_id);
  let page = 1;
  let count = 0;
  while (page < 20) {
    const data = await gh(`/installation/repositories?per_page=100&page=${page}`, { token });
    for (const repo of data.repositories ?? []) {
      const row = {
        github_connection_id: connectionId,
        github_repository_id: repo.id,
        owner: repo.owner.login,
        name: repo.name,
        full_name: repo.full_name,
        default_branch: repo.default_branch ?? "main",
        private: Boolean(repo.private),
        html_url: repo.html_url,
        clone_url: repo.clone_url,
        active: true,
      };
      const { error: upsertError } = await admin
        .from("repositories")
        .upsert(row, { onConflict: "github_repository_id" });
      if (upsertError) throw new Error(upsertError.message);
      count += 1;
    }
    if (!data.repositories || data.repositories.length < 100) break;
    page += 1;
  }
  await admin
    .from("github_connections")
    .update({ connection_status: "active" })
    .eq("id", connectionId);
  return count;
}

async function syncAll(): Promise<{ connections: number; repositories: number }> {
  const jwt = await appJwt();
  let installations: any[] = [];
  let page = 1;
  while (page < 10) {
    const data = await gh(`/app/installations?per_page=100&page=${page}`, { token: jwt });
    installations = installations.concat(data ?? []);
    if (!data || data.length < 100) break;
    page += 1;
  }
  let repositories = 0;
  for (const installation of installations) {
    if (installation.suspended_at) continue;
    const connection = await upsertInstallation(installation.id);
    repositories += await syncRepositoriesForConnection(connection.id);
  }
  return { connections: installations.length, repositories };
}

/* -------------------------- sesión / perfiles ------------------------ */
async function requireProfile(req: Request, { adminOnly = false } = {}) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw Object.assign(new Error("No autenticado"), { status: 401 });
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) {
    throw Object.assign(new Error("Sesión no válida"), { status: 401 });
  }
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("*")
    .eq("id", data.user.id)
    .single();
  if (profileError || !profile) {
    throw Object.assign(new Error("Perfil no encontrado"), { status: 403 });
  }
  if (!profile.active) throw Object.assign(new Error("Usuario desactivado"), { status: 403 });
  if (adminOnly && profile.role !== "admin") {
    throw Object.assign(new Error("Solo el administrador puede hacer esto"), { status: 403 });
  }
  return profile;
}

async function audit(actorId: string | null, action: string, targetType?: string, targetId?: string, metadata: unknown = {}) {
  await admin.from("audit_log").insert({
    actor_id: actorId,
    action,
    target_type: targetType ?? null,
    target_id: targetId ?? null,
    metadata,
  });
}

/* ----------------------------- settings ------------------------------ */
const SETTINGS_KEYS = [
  "platform_name",
  "platform_accent",
  "platform_logo_url",
  "llm_provider",
  "llm_model",
  "max_iterations",
  "pr_branch_prefix",
  "auto_create_pull_request",
];

async function readSettings(): Promise<Record<string, any>> {
  const { data } = await admin.from("platform_settings").select("key, value");
  const map: Record<string, any> = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  return {
    platform_name: map.platform_name ?? "MenutechIA",
    platform_accent: map.platform_accent ?? "#6d5efc",
    platform_logo_url: map.platform_logo_url ?? "",
    llm_provider: map.llm_provider ?? "openai",
    llm_model: map.llm_model ?? "gpt-4.1",
    max_iterations: Number(map.max_iterations ?? 80),
    pr_branch_prefix: map.pr_branch_prefix ?? "openhands",
    auto_create_pull_request: map.auto_create_pull_request !== false,
    agent_timeout_seconds: Number(map.agent_timeout_seconds ?? 2700),
  };
}

async function writeSettings(actorId: string, body: Record<string, any>) {
  const mapping: Record<string, string> = {
    platformName: "platform_name",
    accent: "platform_accent",
    logoUrl: "platform_logo_url",
    llmProvider: "llm_provider",
    llmModel: "llm_model",
    maxIterations: "max_iterations",
    prBranchPrefix: "pr_branch_prefix",
    autoCreatePullRequest: "auto_create_pull_request",
  };
  const rows = Object.entries(mapping)
    .filter(([key]) => body[key] !== undefined)
    .map(([key, column]) => ({ key: column, value: body[key], updated_by: actorId }));
  if (!rows.length) return readSettings();
  const { error } = await admin.from("platform_settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(error.message);
  return readSettings();
}

/* ------------------------------ rutas -------------------------------- */
async function handle(req: Request, path: string): Promise<Response> {
  const method = req.method;
  const body = method === "GET" || method === "DELETE" ? {} : await req.json().catch(() => ({}));

  if (path === "/health") {
    return json({
      status: "ok",
      github: { configured: appConfigured(), appSlug: env("GITHUB_APP_SLUG") || null },
      openhands: {
        ok: Boolean(env("OPENHANDS_URL")),
        url: env("OPENHANDS_URL"),
        detail: env("OPENHANDS_URL") ? "Agent Server configurado" : "Falta OPENHANDS_URL",
      },
    });
  }

  // Callback público de la instalación de la GitHub App.
  const callback = path.match(/^\/github\/callback$/);
  if (callback && method === "GET") {
    const url = new URL(req.url);
    const installationId = Number(url.searchParams.get("installation_id"));
    try {
      await verifyState(url.searchParams.get("state"));
      if (installationId) await upsertInstallation(installationId);
    } catch (_err) {
      /* state inválido: se ignora, el webhook sincronizará igualmente */
    }
    const target = `${FRONTEND_URL || url.origin}/admin.html?tab=integrations&github=connected`;
    return new Response(null, { status: 302, headers: { Location: target } });
  }

  // Callback del workflow de GitHub Actions (token por conversación).
  const runner = path.match(/^\/conversations\/([0-9a-f-]{36})\/events$/);
  if (runner && method === "POST") {
    return runnerCallback(req, runner[1], body);
  }

  const profile = await requireProfile(req, { adminOnly: path.startsWith("/admin") });

  // ---------------------------------------------------------------- admin
  if (path === "/admin/overview" && method === "GET") {
    const [profiles, connections, repositories, assignments, conversations, pullRequests] =
      await Promise.all([
        admin.from("profiles").select("id, role, active, last_seen_at"),
        admin.from("github_connections").select("id, connection_status"),
        admin.from("repositories").select("id, active"),
        admin.from("developer_assignments").select("id").eq("active", true),
        admin.from("conversations").select("id, status"),
        admin.from("pull_requests").select("id, status"),
      ]);
    const devs = (profiles.data ?? []).filter((row) => row.role === "developer");
    const convs = conversations.data ?? [];
    const prs = pullRequests.data ?? [];
    const { data: activity } = await admin
      .from("audit_log")
      .select("action, target_type, created_at, actor_id")
      .order("created_at", { ascending: false })
      .limit(10);
    const ids = [...new Set((activity ?? []).map((row) => row.actor_id).filter(Boolean))];
    const { data: actors } = ids.length
      ? await admin.from("profiles").select("id, display_name, email").in("id", ids)
      : { data: [] };
    const actorName = (id: string) => {
      const actor = (actors ?? []).find((row) => row.id === id);
      return actor?.display_name ?? actor?.email ?? "Sistema";
    };
    const settings = await readSettings();
    return json({
      overview: {
        totalDevelopers: devs.length,
        activeDevelopers: devs.filter((row) => row.active).length,
        githubConnections: (connections.data ?? []).filter((row) => row.connection_status === "active").length,
        repositories: (repositories.data ?? []).length,
        activeAssignments: (assignments.data ?? []).length,
        activeConversations: convs.filter((row) => ["queued", "preparing", "running"].includes(row.status)).length,
        completedConversations: convs.filter((row) => row.status === "completed").length,
        pendingPullRequests: prs.filter((row) => row.status === "open").length,
        mergedPullRequests: prs.filter((row) => row.status === "merged").length,
      },
      activity: (activity ?? []).map((row) => ({
        title: row.action,
        actor: actorName(row.actor_id),
        status: "ok",
        created_at: row.created_at,
      })),
      openhands: {
        ok: Boolean(env("OPENHANDS_URL")),
        mode: "agent_server",
        model: settings.llm_model,
        detail: env("OPENHANDS_URL")
          ? "GitHub Actions ejecuta OpenHands en cada repositorio"
          : "Falta configurar OPENHANDS_URL",
      },
    });
  }

  if (path === "/admin/developers" && method === "GET") {
    const { data: profiles } = await admin.from("profiles").select("*").order("created_at");
    const { data: assignments } = await admin
      .from("developer_assignments")
      .select("developer_id, repository_id, created_at, repositories(full_name, owner, name, default_branch)")
      .eq("active", true);
    const assignmentFor = (id: string) => {
      const row = (assignments ?? []).find((item) => item.developer_id === id);
      if (!row) return null;
      const repo = row.repositories as any;
      return {
        repositoryId: row.repository_id,
        fullName: repo?.full_name ?? "",
        defaultBranch: repo?.default_branch ?? "main",
        assignedAt: row.created_at,
      };
    };
    return json({
      developers: (profiles ?? []).map((row) => ({
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        active: row.active,
        lastSeenAt: row.last_seen_at,
        createdAt: row.created_at,
        assignment: assignmentFor(row.id),
      })),
    });
  }

  if (path === "/admin/developers" && method === "POST") {
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    if (!email || password.length < 8) {
      return fail(400, "Email y contraseña (mínimo 8 caracteres) son obligatorios");
    }
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: body.displayName ?? email },
    });
    if (error || !created?.user) return fail(400, error?.message ?? "No se pudo crear el usuario");

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .upsert(
        {
          id: created.user.id,
          email,
          display_name: body.displayName ?? email,
          role: body.role === "admin" ? "admin" : "developer",
          active: true,
        },
        { onConflict: "id" },
      )
      .select()
      .single();
    if (profileError) return fail(400, profileError.message);

    if (body.repositoryId) {
      await admin.from("developer_assignments").update({ active: false, ended_at: new Date().toISOString() })
        .eq("developer_id", profile.id).eq("active", true);
      await admin.from("developer_assignments").insert({
        developer_id: profile.id,
        repository_id: body.repositoryId,
        assigned_by: profile.id,
        active: true,
      });
    }
    await audit(profile.id, "developer.created", "profile", profile.id, { email });
    return json({ developer: { id: profile.id, email: profile.email } }, 201);
  }

  const developerPatch = path.match(/^\/admin\/developers\/([0-9a-f-]{36})$/);
  if (developerPatch && method === "PATCH") {
    const id = developerPatch[1];
    const changes: Record<string, any> = {};
    if (body.displayName !== undefined) changes.display_name = body.displayName;
    if (body.role) changes.role = body.role === "admin" ? "admin" : "developer";
    if (body.active !== undefined) changes.active = Boolean(body.active);
    if (Object.keys(changes).length) {
      const { error } = await admin.from("profiles").update(changes).eq("id", id);
      if (error) return fail(400, error.message);
    }
    if (body.password) {
      const { error } = await admin.auth.admin.updateUserById(id, { password: String(body.password) });
      if (error) return fail(400, error.message);
    }
    if (body.active !== undefined) {
      await admin.auth.admin.updateUserById(id, {
        ban_duration: body.active ? "none" : "876000h",
      }).catch(() => {});
    }
    await audit(profile.id, "developer.updated", "profile", id, changes);
    const { data: updated } = await admin.from("profiles").select("*").eq("id", id).single();
    return json({ developer: updated });
  }

  // ------------------------------------------------------------- github
  if (path === "/admin/github/connections" && method === "GET") {
    const { data } = await admin.from("github_connections").select("*").order("account_login");
    const { data: repositories } = await admin.from("repositories").select("id, github_connection_id, active");
    const { data: assignments } = await admin
      .from("developer_assignments")
      .select("repository_id, repositories(github_connection_id)")
      .eq("active", true);
    return json({
      configured: appConfigured(),
      appSlug: env("GITHUB_APP_SLUG") || null,
      connections: (data ?? []).map((row) => ({
        id: row.id,
        installationId: row.installation_id,
        accountLogin: row.account_login,
        accountType: row.account_type,
        avatarUrl: row.avatar_url,
        status: row.connection_status,
        repositorySelection: row.repository_selection,
        repositoryCount: (repositories ?? []).filter((repo) => repo.github_connection_id === row.id && repo.active).length,
        assignedCount: (assignments ?? []).filter(
          (item) => (item.repositories as any)?.github_connection_id === row.id,
        ).length,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  }

  if (path === "/admin/github/install-url" && method === "GET") {
    if (!appConfigured() || !env("GITHUB_APP_SLUG")) {
      return fail(404, "La GitHub App no está configurada en los secretos de la función");
    }
    const state = await signState({ purpose: "github_install", actorId: profile.id, ts: Date.now() });
    const url = `https://github.com/apps/${env("GITHUB_APP_SLUG")}/installations/new?state=${encodeURIComponent(state)}`;
    return json({ url, state });
  }

  if (path === "/admin/github/sync" && method === "POST") {
    if (!appConfigured()) return fail(404, "La GitHub App no está configurada");
    const result = await syncAll();
    await audit(profile.id, "github.synced", "github_connection", undefined, result);
    return json(result);
  }

  const connectionSync = path.match(/^\/admin\/github\/connections\/([0-9a-f-]{36})\/sync$/);
  if (connectionSync && method === "POST") {
    const repositories = await syncRepositoriesForConnection(connectionSync[1]);
    return json({ connectionId: connectionSync[1], repositories });
  }

  const connectionDelete = path.match(/^\/admin\/github\/connections\/([0-9a-f-]{36})$/);
  if (connectionDelete && method === "DELETE") {
    const { data: connection } = await admin
      .from("github_connections")
      .select("*")
      .eq("id", connectionDelete[1])
      .single();
    if (!connection) return fail(404, "Conexión no encontrada");
    if (appConfigured()) {
      await gh(`/app/installations/${connection.installation_id}`, {
        token: await appJwt(),
        method: "DELETE",
      }).catch(() => {});
    }
    await admin.from("repositories").update({ active: false }).eq("github_connection_id", connection.id);
    await admin.from("github_connections").update({ connection_status: "deleted" }).eq("id", connection.id);
    await audit(profile.id, "github.disconnected", "github_connection", connection.id, {
      accountLogin: connection.account_login,
    });
    return new Response(null, { status: 204, headers: cors });
  }

  if (path === "/admin/github/repositories" && method === "GET") {
    const connectionId = new URL(req.url).searchParams.get("connectionId");
    let query = admin
      .from("repositories")
      .select("*, github_connections(account_login, account_type, connection_status), developer_assignments(developer_id, active, profiles(display_name, email))")
      .order("full_name");
    if (connectionId) query = query.eq("github_connection_id", connectionId);
    const { data } = await query;
    return json({
      repositories: (data ?? []).map((row) => {
        const assignment = (row.developer_assignments ?? []).find((item: any) => item.active);
        return {
          id: row.id,
          connectionId: row.github_connection_id,
          githubRepositoryId: row.github_repository_id,
          owner: row.owner,
          name: row.name,
          fullName: row.full_name,
          defaultBranch: row.default_branch,
          private: row.private,
          htmlUrl: row.html_url,
          pagesUrl: row.pages_url,
          pagesStatus: row.pages_status,
          active: row.active,
          accountLogin: row.github_connections?.account_login ?? "",
          accountType: row.github_connections?.account_type ?? "",
          connectionStatus: row.github_connections?.connection_status ?? "",
          assignedDeveloperId: assignment?.developer_id ?? null,
          assignedDeveloperName: (assignment?.profiles as any)?.display_name
            ?? (assignment?.profiles as any)?.email
            ?? null,
        };
      }),
    });
  }

  const repositoryPatch = path.match(/^\/admin\/github\/repositories\/([0-9a-f-]{36})$/);
  if (repositoryPatch && method === "PATCH") {
    const changes: Record<string, any> = {};
    if (body.pagesUrl !== undefined) changes.pages_url = body.pagesUrl || null;
    if (body.active !== undefined) changes.active = Boolean(body.active);
    const { data, error } = await admin
      .from("repositories")
      .update(changes)
      .eq("id", repositoryPatch[1])
      .select()
      .single();
    if (error) return fail(400, error.message);
    await audit(profile.id, "repository.updated", "repository", repositoryPatch[1], changes);
    return json({ repository: data });
  }

  const pagesRefresh = path.match(/^\/admin\/github\/repositories\/([0-9a-f-]{36})\/refresh-pages$/);
  if (pagesRefresh && method === "POST") {
    const { data: repository } = await admin
      .from("repositories")
      .select("*, github_connections(installation_id)")
      .eq("id", pagesRefresh[1])
      .single();
    if (!repository) return fail(404, "Repositorio no encontrado");
    let status = "unknown";
    let pagesUrl = repository.pages_url;
    try {
      const token = await installationToken(repository.github_connections.installation_id);
      const pages = await gh(`/repos/${repository.full_name}/pages`, { token });
      status = pages.status ?? "built";
      pagesUrl = pages.html_url ?? pagesUrl;
    } catch (err) {
      status = (err as any).status === 404 ? "disabled" : "errored";
    }
    const { data: updated } = await admin
      .from("repositories")
      .update({ pages_status: status, pages_url: pagesUrl })
      .eq("id", repository.id)
      .select()
      .single();
    return json({ repository: updated });
  }

  if (path === "/admin/github/assignments" && method === "GET") {
    const { data } = await admin
      .from("developer_assignments")
      .select("id, developer_id, repository_id, created_at, profiles(display_name, email), repositories(full_name, default_branch, pages_url, github_connections(account_login))")
      .eq("active", true);
    return json({
      assignments: (data ?? []).map((row) => {
        const dev = row.profiles as any;
        const repo = row.repositories as any;
        return {
          id: row.id,
          developerId: row.developer_id,
          developerName: dev?.display_name ?? "",
          developerEmail: dev?.email ?? "",
          repositoryId: row.repository_id,
          repositoryFullName: repo?.full_name ?? "",
          defaultBranch: repo?.default_branch ?? "main",
          accountLogin: repo?.github_connections?.account_login ?? "",
          pagesUrl: repo?.pages_url ?? null,
          assignedAt: row.created_at,
        };
      }),
    });
  }

  if (path === "/admin/github/assignments" && method === "POST") {
    const developerId = String(body.developerId ?? "");
    const repositoryId = String(body.repositoryId ?? "");
    if (!developerId || !repositoryId) return fail(400, "developerId y repositoryId son obligatorios");
    await admin
      .from("developer_assignments")
      .update({ active: false, ended_at: new Date().toISOString() })
      .eq("developer_id", developerId)
      .eq("active", true);
    const { data, error } = await admin
      .from("developer_assignments")
      .insert({ developer_id: developerId, repository_id: repositoryId, assigned_by: profile.id, active: true })
      .select()
      .single();
    if (error) return fail(400, error.message);
    await audit(profile.id, "assignment.created", "developer_assignment", data.id, { developerId, repositoryId });
    return json({ assignment: data }, 201);
  }

  const assignmentDelete = path.match(/^\/admin\/github\/assignments\/([0-9a-f-]{36})$/);
  if (assignmentDelete && method === "DELETE") {
    await admin
      .from("developer_assignments")
      .update({ active: false, ended_at: new Date().toISOString() })
      .eq("developer_id", assignmentDelete[1])
      .eq("active", true);
    await audit(profile.id, "assignment.removed", "profile", assignmentDelete[1]);
    return new Response(null, { status: 204, headers: cors });
  }

  // ----------------------------------------------------------- settings
  if (path === "/admin/settings" && method === "GET") {
    const settings = await readSettings();
    return json({
      settings,
      openhands: {
        ok: Boolean(env("OPENHANDS_URL")),
        mode: "agent_server",
        url: env("OPENHANDS_URL"),
        publicUrl: env("OPENHANDS_URL"),
        detail: env("OPENHANDS_URL") ? "GitHub Actions ejecuta OpenHands" : "Falta OPENHANDS_URL",
      },
      llm: {
        provider: settings.llm_provider,
        model: settings.llm_model,
        apiKeyConfigured: Boolean(env("LLM_API_KEY")),
      },
      github: {
        configured: appConfigured(),
        appSlug: env("GITHUB_APP_SLUG") || null,
        webhookConfigured: Boolean(env("GITHUB_WEBHOOK_SECRET")),
      },
      limits: { timeoutMinutes: Math.round(settings.agent_timeout_seconds / 60) },
    });
  }

  if (path === "/admin/settings" && method === "PUT") {
    const settings = await writeSettings(profile.id, body);
    await audit(profile.id, "settings.updated", "platform_settings", undefined, body);
    return json({ settings });
  }

  // ------------------------------------------------------ pull requests
  if (path === "/pull-requests/refresh" && method === "POST") {
    const { data: pullRequests } = await admin
      .from("pull_requests")
      .select("*, repositories(full_name, github_connections(installation_id))");
    let updated = 0;
    for (const pr of pullRequests ?? []) {
      const installationId = pr.repositories?.github_connections?.installation_id;
      if (!installationId || !pr.github_pr_number) continue;
      try {
        const token = await installationToken(installationId);
        const data = await gh(`/repos/${pr.repositories.full_name}/pulls/${pr.github_pr_number}`, { token });
        await admin
          .from("pull_requests")
          .update({
            status: data.merged ? "merged" : data.state === "closed" ? "closed" : data.draft ? "draft" : "open",
            title: data.title,
            additions: data.additions,
            deletions: data.deletions,
            merged_at: data.merged_at,
            closed_at: data.closed_at,
          })
          .eq("id", pr.id);
        updated += 1;
      } catch (_err) {
        /* PR eliminado o sin permisos */
      }
    }
    return json({ updated });
  }

  // ------------------------------------------------------- conversaciones
  const message = path.match(/^\/conversations\/([0-9a-f-]{36})\/messages$/);
  if (message && method === "POST") {
    return startTask(profile, message[1], String(body.message ?? ""));
  }

  const cancel = path.match(/^\/conversations\/([0-9a-f-]{36})\/cancel$/);
  if (cancel && method === "POST") {
    const { data: conversation } = await admin
      .from("conversations")
      .select("*, repositories(full_name)")
      .eq("id", cancel[1])
      .single();
    if (!conversation) return fail(404, "Conversación no encontrada");
    if (profile.role !== "admin" && conversation.developer_id !== profile.id) {
      return fail(403, "No autorizado");
    }
    await admin
      .from("conversations")
      .update({ status: "cancelled", status_detail: "Cancelada por el usuario" })
      .eq("id", conversation.id);
    await addEvent(conversation.id, {
      kind: "StatusEvent",
      status: "cancelled",
      content: "Cancelación solicitada por el usuario.",
    });
    return json({ cancelled: true });
  }

  return fail(404, `Ruta no encontrada: ${method} ${path}`);
}

/* --------------------------- ejecución ------------------------------- */
async function addEvent(
  conversationId: string,
  event: { kind: string; role?: string; content?: string; status?: string; toolName?: string; payload?: unknown },
) {
  const { data } = await admin
    .from("agent_events")
    .insert({
      conversation_id: conversationId,
      kind: event.kind,
      role: event.role ?? null,
      content: event.content ?? null,
      status: event.status ?? null,
      tool_name: event.toolName ?? null,
      payload: event.payload ?? {},
    })
    .select()
    .single();
  return data;
}

async function startTask(profile: any, conversationId: string, prompt: string) {
  if (!prompt.trim()) return fail(400, "La instrucción está vacía");
  const { data: conversation, error } = await admin
    .from("conversations")
    .select("*, repositories(full_name, default_branch, github_connections(installation_id))")
    .eq("id", conversationId)
    .single();
  if (error || !conversation) return fail(404, "Conversación no encontrada");
  if (profile.role !== "admin" && conversation.developer_id !== profile.id) {
    return fail(403, "No autorizado");
  }
  if (["queued", "preparing", "running"].includes(conversation.status)) {
    return fail(409, "Ya hay una tarea en ejecución en esta conversación", "run_active");
  }

  const repository = conversation.repositories;
  const installationId = repository?.github_connections?.installation_id;
  if (!installationId) return fail(400, "El repositorio no tiene una conexión de GitHub activa");

  const settings = await readSettings();
  const branch = `${settings.pr_branch_prefix}/${conversation.id.slice(0, 8)}`;
  const title = conversation.title === "Nueva conversación" ? prompt.slice(0, 90) : conversation.title;

  await admin
    .from("conversations")
    .update({
      status: "queued",
      status_detail: "Tarea enviada a GitHub Actions",
      last_prompt: prompt,
      title,
      branch_name: branch,
      runner_started_at: new Date().toISOString(),
      last_activity_at: new Date().toISOString(),
    })
    .eq("id", conversation.id);

  await addEvent(conversation.id, { kind: "MessageEvent", role: "user", content: prompt });
  await addEvent(conversation.id, {
    kind: "StatusEvent",
    status: "queued",
    content: "Tarea enviada a GitHub Actions. Esperando un runner…",
  });

  try {
    const token = await installationToken(installationId);
    await gh(`/repos/${repository.full_name}/dispatches`, {
      token,
      method: "POST",
      body: {
        event_type: "openhands-task",
        client_payload: {
          conversation_id: conversation.id,
          prompt,
          branch,
          base_branch: repository.default_branch ?? "main",
          model: settings.llm_model,
          max_iterations: settings.max_iterations,
          callback_url: `${SUPABASE_URL}/functions/v1/api/conversations/${conversation.id}/events`,
          runner_token: conversation.runner_token,
        },
      },
    });
  } catch (err) {
    await admin
      .from("conversations")
      .update({ status: "failed", status_detail: (err as Error).message })
      .eq("id", conversation.id);
    await addEvent(conversation.id, {
      kind: "StatusEvent",
      status: "error",
      content: `No se pudo iniciar la tarea: ${(err as Error).message}`,
    });
    return fail(502, `No se pudo iniciar la tarea: ${(err as Error).message}`);
  }

  return json({ started: true, branch }, 202);
}

async function runnerCallback(req: Request, conversationId: string, body: Record<string, any>) {
  const token = req.headers.get("x-runner-token") ?? "";
  const { data: conversation } = await admin
    .from("conversations")
    .select("*")
    .eq("id", conversationId)
    .eq("runner_token", token)
    .single();
  if (!conversation) return fail(401, "Token de ejecución no válido");

  const action = String(body.action ?? "event");
  if (action === "status") {
    const status = String(body.status ?? "running");
    await admin
      .from("conversations")
      .update({
        status,
        status_detail: body.detail ?? null,
        last_activity_at: new Date().toISOString(),
        ...(status === "completed" || status === "failed" ? { runner_finished_at: new Date().toISOString() } : {}),
      })
      .eq("id", conversation.id);
    await addEvent(conversation.id, {
      kind: "StatusEvent",
      status: status === "failed" ? "error" : status,
      content: body.detail ?? status,
    });
    return json({ ok: true });
  }

  if (action === "event") {
    await addEvent(conversation.id, {
      kind: String(body.kind ?? "MessageEvent"),
      role: body.role,
      content: body.content,
      status: body.status,
      toolName: body.tool_name,
      payload: body.payload ?? {},
    });
    return json({ ok: true });
  }

  if (action === "pr") {
    const pr = body.pull_request ?? {};
    const { data: repository } = await admin
      .from("repositories")
      .select("id")
      .eq("full_name", body.repository ?? "")
      .single();
    if (!repository) return fail(400, "Repositorio desconocido");
    await admin.from("pull_requests").upsert(
      {
        developer_id: conversation.developer_id,
        repository_id: repository.id,
        conversation_id: conversation.id,
        github_pr_number: pr.number,
        github_pr_url: pr.url,
        title: pr.title ?? "Cambios propuestos",
        body: pr.body ?? null,
        summary: pr.summary ?? null,
        branch_name: pr.branch ?? conversation.branch_name ?? "",
        base_branch: pr.base ?? "main",
        status: "open",
        files_changed: pr.files ?? [],
        additions: pr.additions ?? null,
        deletions: pr.deletions ?? null,
      },
      { onConflict: "repository_id,github_pr_number" },
    );
    await addEvent(conversation.id, {
      kind: "PullRequestEvent",
      content: `Pull Request #${pr.number} creado`,
      payload: {
        number: pr.number,
        url: pr.url,
        title: pr.title,
        branch: pr.branch,
        base: pr.base,
        files: pr.files ?? [],
      },
    });
    return json({ ok: true });
  }

  return fail(400, "Acción desconocida");
}

/* ------------------------------ entry -------------------------------- */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const path = url.pathname
    .replace(/^\/functions\/v1\/api/, "")
    .replace(/^\/api/, "") || "/";
  try {
    return await handle(req, path);
  } catch (err) {
    const status = (err as any).status ?? 500;
    if (status >= 500) console.error(err);
    return fail(status, (err as Error).message ?? "Error interno");
  }
});
