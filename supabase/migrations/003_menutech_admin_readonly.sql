-- Un admin puede ver cuentas de devs, pero nunca usarlas ni obtener su clave.
-- Aunque una cuenta quede a nombre de un admin, mt_can_use_account devuelve
-- false para ese rol. El superadmin conserva acceso total.

create or replace function public.mt_can_use_account(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mt_is_superadmin()
    or exists (
      select 1
      from public.mt_openhands_accounts a
      where a.id = p_account_id
        and a.owner_id = auth.uid()
        and public.mt_current_role() <> 'admin'
    )
$$;

revoke all on function public.mt_can_use_account(uuid) from public, anon;
grant execute on function public.mt_can_use_account(uuid) to authenticated;
