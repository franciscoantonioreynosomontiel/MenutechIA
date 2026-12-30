-- Comprueba qué puede hacer la sesión actual sin dejar rastro: cada prueba se
-- ejecuta en una subtransacción que siempre se deshace.

create or replace function public.mt_diagnose()
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  v_role text := public.mt_current_role();
  v_active boolean := public.mt_is_active();
  v_accounts text := 'skip';
  v_keys text := 'skip';
  v_accounts_error text;
  v_keys_error text;
  v_slug text;
  v_name text;
begin
  if not public.mt_is_superadmin() then
    return jsonb_build_object(
      'role', v_role,
      'active', v_active,
      'email', v_claims ->> 'email',
      'accounts', 'skip',
      'keys', 'skip'
    );
  end if;

  begin
    v_slug := 'diag-' || replace(gen_random_uuid()::text, '-', '');
    insert into public.mt_openhands_accounts (label, slug, owner_id, vault_secret_name)
    values ('Diagnóstico', v_slug, auth.uid(), 'menutech-' || v_slug);
    raise exception 'rollback' using errcode = 'P0001';
  exception
    when sqlstate 'P0001' then v_accounts := 'ok';
    when others then
      v_accounts := 'denied';
      v_accounts_error := sqlerrm;
  end;

  begin
    v_name := 'menutech-diag-' || replace(gen_random_uuid()::text, '-', '');
    perform public.mt_set_secret(v_name, 'prueba');
    raise exception 'rollback' using errcode = 'P0001';
  exception
    when sqlstate 'P0001' then v_keys := 'ok';
    when others then
      v_keys := 'denied';
      v_keys_error := sqlerrm;
  end;

  return jsonb_build_object(
    'role', v_role,
    'active', v_active,
    'email', v_claims ->> 'email',
    'accounts', v_accounts,
    'keys', v_keys,
    'accounts_error', v_accounts_error,
    'keys_error', v_keys_error
  );
end;
$$;

revoke all on function public.mt_diagnose() from public, anon;
grant execute on function public.mt_diagnose() to authenticated;
