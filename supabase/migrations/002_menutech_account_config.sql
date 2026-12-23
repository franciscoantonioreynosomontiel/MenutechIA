-- MenutechIA: configuración de cuentas de OpenHands.
--
-- Ejecutar después de 001_menutech_multiuser.sql.
-- Solo añade columnas y una función a las tablas mt_*; no toca tablas existentes.

alter table public.mt_openhands_accounts
  add column if not exists slug text;
alter table public.mt_openhands_accounts
  add column if not exists default_repository text;
alter table public.mt_openhands_accounts
  add column if not exists auto_main boolean not null default false;

-- Rellenar el identificador de cuentas antiguas. Se añade un sufijo del id
-- para que no choquen dos etiquetas iguales.
update public.mt_openhands_accounts
set slug = coalesce(
  nullif(regexp_replace(lower(label), '[^a-z0-9]+', '-', 'g'), ''),
  'cuenta'
) || '-' || left(replace(id::text, '-', ''), 4)
where slug is null or slug = '';

alter table public.mt_openhands_accounts
  alter column slug set not null;

create unique index if not exists mt_accounts_slug_idx
  on public.mt_openhands_accounts (slug);

create or replace function public.mt_account_has_key(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, vault
as $$
  select exists (
    select 1
    from public.mt_openhands_accounts a
    join vault.decrypted_secrets d on d.name = a.vault_secret_name
    where a.id = p_account_id
      and (public.mt_is_superadmin() or a.owner_id = auth.uid())
  )
$$;

revoke all on function public.mt_account_has_key(uuid) from public, anon;
grant execute on function public.mt_account_has_key(uuid) to authenticated;
