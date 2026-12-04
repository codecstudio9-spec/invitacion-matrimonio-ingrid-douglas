-- Marcas de "ya entregado" de la contabilidad de la boda (panel de admin).
-- Cada fila es un pago pendiente (p. ej. "bolsa-1", "comida-almuerzo-vie")
-- que se marca cuando entregamos el dinero. Así la marca se ve igual en el
-- celular de Ingrid y en el de Douglas, en vivo.
--
-- Cómo correrlo: Supabase → SQL Editor → pegar todo esto → Run.

create table if not exists public.finance_checks (
  id         text primary key,
  paid       boolean not null default false,
  paid_at    timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.finance_checks enable row level security;

-- Mismo esquema de permisos que wedding_config: el panel de admin usa la
-- llave pública (anon), así que leer/crear/actualizar debe estar permitido.
drop policy if exists "Anyone can read finance checks" on public.finance_checks;
create policy "Anyone can read finance checks" on public.finance_checks for select using (true);

drop policy if exists "Anyone can insert finance checks" on public.finance_checks;
create policy "Anyone can insert finance checks" on public.finance_checks for insert with check (true);

drop policy if exists "Anyone can update finance checks" on public.finance_checks;
create policy "Anyone can update finance checks" on public.finance_checks for update using (true);

-- Tiempo real: que una marca aparezca al instante en el otro celular.
do $$
begin
  alter publication supabase_realtime add table public.finance_checks;
exception when duplicate_object then null;
end $$;
