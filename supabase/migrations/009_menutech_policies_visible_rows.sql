-- Resuelve el rol antes de buscar la fila.
-- Con RETURNING, la fila recién insertada todavía no es visible para la política
-- de lectura: la búsqueda devolvía falso y Postgres rechazaba el insert aunque la
-- persona fuera superadmin.

create or replace function public.mt_can_view_account(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mt_is_superadmin() or exists (
    select 1
    from public.mt_openhands_accounts a
    join public.mt_profiles p on p.id = a.owner_id
    where a.id = p_account_id
      and (
        (a.owner_id = auth.uid() and public.mt_is_active())
        or (public.mt_is_admin() and p.role in ('dev', 'monitor'))
      )
  )
$$;

create or replace function public.mt_can_view_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mt_is_superadmin() or exists (
    select 1
    from public.mt_conversations c
    where c.id = p_conversation_id
      and public.mt_can_view_account(c.account_id)
  )
$$;

create or replace function public.mt_can_view_objective(p_objective_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mt_is_superadmin() or exists (
    select 1
    from public.mt_objectives o
    where o.id = p_objective_id
      and (
        public.mt_is_admin()
        or public.mt_is_monitor()
        or (
          public.mt_is_active()
          and exists (
            select 1
            from public.mt_objective_assignees a
            where a.objective_id = o.id and a.profile_id = auth.uid()
          )
        )
      )
  )
$$;

revoke all on function public.mt_can_view_account(uuid) from public, anon;
revoke all on function public.mt_can_view_conversation(uuid) from public, anon;
revoke all on function public.mt_can_view_objective(uuid) from public, anon;
grant execute on function public.mt_can_view_account(uuid) to authenticated;
grant execute on function public.mt_can_view_conversation(uuid) to authenticated;
grant execute on function public.mt_can_view_objective(uuid) to authenticated;
