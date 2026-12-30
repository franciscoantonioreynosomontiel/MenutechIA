-- El póster 2D se añadió después de crear mt_models en instalaciones antiguas.
-- Esta migración deja la columna disponible sin tocar los modelos ya cargados.
alter table public.mt_models add column if not exists poster_url text;
