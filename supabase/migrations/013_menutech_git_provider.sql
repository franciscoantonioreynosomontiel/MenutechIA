-- Conexión de repositorios elegida para cada cuenta.
-- Cuando una cuenta tiene varias conexiones del mismo tipo, el chat necesita
-- saber cuál usar para no arrancar con una conexión de solo lectura.
alter table public.mt_openhands_accounts
  add column if not exists git_provider_id integer;

comment on column public.mt_openhands_accounts.git_provider_id is
  'Conexión de repositorios (auth_providers.id) que usa esta cuenta.';
