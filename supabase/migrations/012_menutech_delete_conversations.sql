-- MenutechIA: borrado de conversaciones del espejo.
--
-- Solo el superadmin puede borrar conversaciones. El borrado en la plataforma
-- del asistente se hace con la clave de la cuenta; el espejo se borra en la
-- misma operación desde la interfaz. Un dev conserva acceso a su propia cuenta,
-- pero no puede borrar filas del espejo.

create or replace function public.mt_can_delete_conversation(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mt_is_superadmin()
    and public.mt_can_view_account(p_account_id)
$$;

revoke all on function public.mt_can_delete_conversation(uuid) from public, anon;
grant execute on function public.mt_can_delete_conversation(uuid) to authenticated;

drop policy if exists mt_conversations_delete on public.mt_conversations;
create policy mt_conversations_delete on public.mt_conversations
  for delete to authenticated
  using (public.mt_can_delete_conversation(account_id));

drop policy if exists mt_messages_delete on public.mt_messages;
create policy mt_messages_delete on public.mt_messages
  for delete to authenticated
  using (
    public.mt_is_superadmin()
    and public.mt_can_view_conversation(conversation_id)
  );

grant select, insert, update, delete on table public.mt_conversations to authenticated;
grant select, insert, update, delete on table public.mt_messages to authenticated;
