import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
function section(from, until) {
  const start = sql.indexOf(from);
  const end = sql.indexOf(until, start + 1);
  if (start < 0 || end < 0) throw new Error('Missing schema section ' + from);
  return sql.slice(start, end);
}
export const audit = section('-- 6b.', '-- 6c.');
export const version = section('-- 6c.', '-- RLS bật mọi bảng');
export const confirmation = section('-- 6d.', '-- =====');
export const auth = `
  create schema auth;
  create function auth.jwt() returns jsonb language sql stable as $$
    select current_setting('request.jwt.claims')::jsonb
  $$;
  select set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false);
`;
export const extended = readFileSync(new URL('../supabase/v1.1-extended-family.sql',import.meta.url),'utf8');

// Install just the test tables and their real policies. No backfill or Storage setup.
export const memberFixture = [
  section('-- 1. Bảng members', '-- Project cũ'),
  audit, version, confirmation,
  section('revoke all on all tables in schema public from anon;', 'create policy pr_insert').split('alter table public.pending_requests')[0],
  sql.slice(sql.indexOf('create or replace function public.set_child_mother(')),
].join('\n');
