-- Lectura pública del modelo activo de la bienvenida.
--
-- La bienvenida se abre después del login, pero el modelo se lee sin depender del
-- perfil. Solo se expone la fila activa de mt_models (URLs de los archivos del
-- modelo); las escrituras siguen siendo exclusivas del superadmin.

grant select on table public.mt_models to anon;

drop policy if exists mt_models_select_public on public.mt_models;
create policy mt_models_select_public on public.mt_models
  for select to anon
  using (is_active);
