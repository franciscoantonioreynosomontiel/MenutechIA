// MenutechIA · Edge Function "github-webhook"
// Pega este archivo en Supabase → Edge Functions → New function → "github-webhook".
// Desactiva "Verify JWT": GitHub llama sin token de Supabase; la firma HMAC
// con GITHUB_WEBHOOK_SECRET es la autenticación.
//
// Webhook URL: https://<proyecto>.supabase.co/functions/v1/github-webhook
// Eventos: Installation, Installation repositories, Pull request.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SECRET = Deno.env.get("GITHUB_WEBHOOK_SECRET") ?? "";

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function verifySignature(rawBody: string, header: string | null): Promise<boolean> {
  if (!header || !SECRET) return false;
  const expectedPrefix = "sha256=";
  if (!header.startsWith(expectedPrefix)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const received = hexToBytes(header.slice(expectedPrefix.length));
  return crypto.subtle.verify("HMAC", key, received, encoder.encode(rawBody));
}

async function upsertInstallation(installation: any) {
  await admin.from("github_connections").upsert(
    {
      installation_id: installation.id,
      account_id: installation.account?.id ?? null,
      account_login: installation.account?.login ?? "desconocido",
      account_type: installation.account?.type === "Organization" ? "Organization" : "User",
      avatar_url: installation.account?.avatar_url ?? null,
      repository_selection: installation.repository_selection ?? "selected",
      connection_status: "active",
    },
    { onConflict: "installation_id" },
  );
}

async function connectionIdFor(installationId: number): Promise<string | null> {
  const { data } = await admin
    .from("github_connections")
    .select("id")
    .eq("installation_id", installationId)
    .maybeSingle();
  return data?.id ?? null;
}

async function upsertRepository(connectionId: string, repo: any) {
  await admin.from("repositories").upsert(
    {
      github_connection_id: connectionId,
      github_repository_id: repo.id,
      owner: repo.owner?.login ?? repo.full_name.split("/")[0],
      name: repo.name,
      full_name: repo.full_name,
      default_branch: repo.default_branch ?? "main",
      private: Boolean(repo.private),
      html_url: repo.html_url,
      clone_url: repo.clone_url,
      active: true,
    },
    { onConflict: "github_repository_id" },
  );
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const rawBody = await req.text();
  if (!(await verifySignature(rawBody, req.headers.get("x-hub-signature-256")))) {
    return new Response(JSON.stringify({ error: "Firma inválida" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const event = req.headers.get("x-github-event");
  const payload = JSON.parse(rawBody || "{}");

  try {
    if (event === "installation") {
      const installation = payload.installation;
      if (payload.action === "deleted") {
        const connectionId = await connectionIdFor(installation.id);
        if (connectionId) {
          await admin.from("repositories").update({ active: false }).eq("github_connection_id", connectionId);
          await admin
            .from("github_connections")
            .update({ connection_status: "deleted" })
            .eq("id", connectionId);
        }
      } else if (payload.action === "suspend") {
        const connectionId = await connectionIdFor(installation.id);
        if (connectionId) {
          await admin
            .from("github_connections")
            .update({ connection_status: "suspended" })
            .eq("id", connectionId);
        }
      } else {
        await upsertInstallation(installation);
      }
    }

    if (event === "installation_repositories") {
      const connectionId = await connectionIdFor(payload.installation.id);
      if (connectionId) {
        for (const repo of payload.repositories_added ?? []) {
          await upsertRepository(connectionId, repo);
        }
        for (const repo of payload.repositories_removed ?? []) {
          await admin
            .from("repositories")
            .update({ active: false })
            .eq("github_repository_id", repo.id);
        }
      }
    }

    if (event === "pull_request") {
      const pr = payload.pull_request;
      const { data: repository } = await admin
        .from("repositories")
        .select("id")
        .eq("github_repository_id", pr.base?.repo?.id ?? -1)
        .maybeSingle();
      if (repository) {
        const status = pr.merged
          ? "merged"
          : pr.state === "closed"
            ? "closed"
            : pr.draft
              ? "draft"
              : "open";
        await admin
          .from("pull_requests")
          .update({
            status,
            title: pr.title,
            additions: pr.additions,
            deletions: pr.deletions,
            merged_at: pr.merged_at,
            closed_at: pr.closed_at,
          })
          .eq("repository_id", repository.id)
          .eq("github_pr_number", pr.number);
      }
    }
  } catch (err) {
    console.error("webhook error", err);
  }

  return new Response(JSON.stringify({ received: true }), {
    status: 202,
    headers: { "Content-Type": "application/json" },
  });
});
