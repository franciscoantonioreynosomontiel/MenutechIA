-- Quita cuentas duplicadas vacías del superadmin actual.
-- Conserva la cuenta con secreto, luego la que tiene más conversaciones.
-- Solo borra cuentas sin secreto y sin conversaciones.

create or replace function public.mt_cleanup_my_duplicate_accounts()
returns integer
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_keep uuid;
  v_deleted integer := 0;
begin
  if not public.mt_is_superadmin() or not public.mt_is_active() then
    raise exception 'Solo el superadmin activo puede limpiar cuentas duplicadas.'
      using errcode = '42501';
  end if;

  if (select count(*) from public.mt_openhands_accounts where owner_id = auth.uid()) <= 1 then
    return 0;
  end if;

  select a.id
    into v_keep
  from public.mt_openhands_accounts a
  where a.owner_id = auth.uid()
  order by
    (exists (select 1 from vault.secrets s where s.name = a.vault_secret_name)) desc,
    (select count(*) from public.mt_conversations c where c.account_id = a.id) desc,
    a.created_at asc nulls last,
    a.id
  limit 1;

  with removed as (
    delete from public.mt_openhands_accounts a
    where a.owner_id = auth.uid()
      and a.id <> v_keep
      and not exists (select 1 from vault.secrets s where s.name = a.vault_secret_name)
      and not exists (select 1 from public.mt_conversations c where c.account_id = a.id)
    returning 1
  )
  select count(*) into v_deleted from removed;

  return v_deleted;
end;
$$;

revoke all on function public.mt_cleanup_my_duplicate_accounts() from public, anon;
grant execute on function public.mt_cleanup_my_duplicate_accounts() to authenticated;
