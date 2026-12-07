-- Rode UMA vez no SQL Editor: login por usuário (e-mail opcional)
alter table public.lm_papeis add column if not exists login text;
alter table public.lm_papeis add column if not exists email_contato text;
