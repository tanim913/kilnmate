// Loads every Supabase migration into an in-memory Postgres (PGlite) with small stand-ins for
// Supabase's auth, realtime and cron schemas, so the SQL can be tested without a server.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const MIG = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
// supabaseGrants: give anon/authenticated the same default privileges a Supabase project does, so
// the migrations' revokes and the RLS policies are tested against realistic grants.
export async function setup({ supabaseGrants = false } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create role authenticator;
    ${supabaseGrants ? `
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;` : ''}
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create schema realtime;
    create table realtime.messages (id serial, extension text, topic text);
    alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql as $$ select ''::text $$;
    create table public.test_sent (id serial primary key, topic text, event text, payload jsonb);
    create function realtime.send(p jsonb, e text, t text, priv boolean) returns void language sql as $$ insert into public.test_sent (topic, event, payload) values (t, e, p) $$;
    create schema cron;
    create function cron.schedule(a text, b text, c text) returns int language sql as $$ select 1 $$;
  `);
  for (const f of fs.readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort()) {
    let sql = fs.readFileSync(MIG + f, 'utf8').replace(/create extension if not exists \w+;/g, '');
    try { await db.exec(sql); } catch (e) { throw new Error(`${f}: ${e.message}`); }
  }
  return db;
}
export const as = (db, uid) => db.query(`select set_config('test.uid', $1, false)`, [uid ?? '']);
