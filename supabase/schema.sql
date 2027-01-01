-- ============================================================================
-- LUNAR ERP : schema, security policies, functions and demo seed data
-- Paste this whole file into Supabase > SQL Editor > Run. It is safe to re-run:
-- objects are created only if missing and demo data is seeded only once.
--
-- 1 brass = 100 cubic feet = 2.8316846592 cubic metres
-- ============================================================================

create sequence if not exists public.site_code_seq start 101;
create sequence if not exists public.challan_seq   start 1;
create sequence if not exists public.bill_seq      start 1;

-- ---------------------------------------------------------------- tables ----

-- A profile with no role has NO access. Roles are granted by an Admin, the
-- create-user script, or SQL; never by the person signing up.
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  login_id   text not null unique,
  full_name  text not null default '',
  role       text check (role in ('Admin', 'Site Manager', 'Operator')),
  created_at timestamptz not null default now()
);

create table if not exists public.clients (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) > 0),
  contact_person text not null default '',
  phone          text not null default '',
  email          text not null default '',
  address        text not null default '',
  created_at     timestamptz not null default now()
);

create table if not exists public.sites (
  id                 uuid primary key default gen_random_uuid(),
  client_id          uuid references public.clients(id) on delete restrict,
  code               text not null unique default ('SITE-' || nextval('public.site_code_seq')),
  name               text not null check (length(trim(name)) > 0),
  location           text not null default '',
  status             text not null default 'Active' check (status in ('Active', 'On Hold', 'Completed')),
  -- material requirement: area (sq ft) x layer thickness (in) / 12 / 100 = brass
  area_sqft          numeric(12,2) not null default 0 check (area_sqft >= 0),
  layer_thickness_in numeric(6,2)  not null default 6 check (layer_thickness_in >= 0),
  target_brass       numeric(12,2) not null default 0 check (target_brass >= 0),
  target_is_manual   boolean not null default false,
  -- excavation pit, metres
  exc_length_m       numeric(10,2) not null default 0 check (exc_length_m >= 0),
  exc_breadth_m      numeric(10,2) not null default 0 check (exc_breadth_m >= 0),
  exc_depth_m        numeric(10,2) not null default 0 check (exc_depth_m >= 0),
  exc_target_date    date,
  -- haul route
  lat                double precision,
  lng                double precision,
  crusher_name       text not null default 'Crusher',
  crusher_lat        double precision,
  crusher_lng        double precision,
  route              jsonb,                       -- [[lat,lng], ...] crusher -> site
  distance_km        numeric(8,2) not null default 0 check (distance_km >= 0),
  created_at         timestamptz not null default now()
);
create index if not exists sites_client_idx on public.sites(client_id);

create table if not exists public.camera_slots (
  id         uuid primary key default gen_random_uuid(),
  site_id    uuid not null references public.sites(id) on delete cascade,
  camera_id  text not null unique,
  kind       text not null check (kind in ('gate', 'excavator')),
  label      text not null,
  stream_url text not null default ''
);
create index if not exists camera_slots_site_idx on public.camera_slots(site_id);

create table if not exists public.material_rates (
  material       text primary key check (length(trim(material)) between 1 and 60),
  rate_per_brass numeric(12,2) not null check (rate_per_brass >= 0),
  gst_percent    numeric(5,2)  not null check (gst_percent between 0 and 100)
);

create table if not exists public.vehicles (
  id                uuid primary key default gen_random_uuid(),
  plate             text not null,
  plate_key         text generated always as (regexp_replace(upper(plate), '[^A-Z0-9]', '', 'g')) stored unique,
  type              text not null default 'Tipper',
  default_material  text not null,
  capacity_brass    numeric(6,2) not null default 3 check (capacity_brass > 0),
  mileage_kmpl      numeric(6,2) not null default 4 check (mileage_kmpl > 0),
  tank_litres       numeric(8,2) not null default 200 check (tank_litres > 0),
  fuel_level_pct    numeric(5,2) not null default 70 check (fuel_level_pct between 0 and 100),
  puc_expiry        date,
  insurance_expiry  date,
  passing_expiry    date,
  created_at        timestamptz not null default now()
);

create table if not exists public.bills (
  id          uuid primary key default gen_random_uuid(),
  bill_no     text not null unique default ('INV-' || lpad(nextval('public.bill_seq')::text, 5, '0')),
  client_id   uuid not null references public.clients(id) on delete restrict,
  site_id     uuid not null references public.sites(id) on delete restrict,
  bill_date   date not null default (now() at time zone 'Asia/Kolkata')::date,
  lines       jsonb not null,  -- rates are frozen here at billing time
  subtotal    numeric(14,2) not null,
  gst         numeric(14,2) not null,
  total       numeric(14,2) not null,
  paid_amount numeric(14,2) not null default 0,
  status      text generated always as (
                case when paid_amount >= total then 'Paid' when paid_amount > 0 then 'Partial' else 'Pending' end
              ) stored,
  pdf_path    text,
  created_at  timestamptz not null default now(),
  check (paid_amount >= 0 and paid_amount <= total)
);
create index if not exists bills_client_idx on public.bills(client_id);
create index if not exists bills_site_idx   on public.bills(site_id);

create table if not exists public.material_loads (
  id            uuid primary key default gen_random_uuid(),
  challan_no    text not null unique default ('CH-' || lpad(nextval('public.challan_seq')::text, 5, '0')),
  site_id       uuid not null references public.sites(id) on delete restrict,
  vehicle_id    uuid references public.vehicles(id) on delete set null,
  plate         text not null,
  material      text not null,
  brass         numeric(6,2) not null check (brass > 0),
  entry_at      timestamptz not null default now(),
  source        text not null default 'anpr',
  camera_id     text,
  confidence    numeric(5,4),
  is_override   boolean not null default false,
  snapshot_path text,
  challan_path  text,
  bill_id       uuid references public.bills(id) on delete set null,
  created_by    uuid references public.profiles(id) on delete set null
);
create index if not exists material_loads_site_idx  on public.material_loads(site_id, entry_at desc);
create index if not exists material_loads_plate_idx on public.material_loads(plate, entry_at desc);
create index if not exists material_loads_entry_idx on public.material_loads(entry_at desc);
create index if not exists material_loads_bill_idx  on public.material_loads(bill_id);

create table if not exists public.machines (
  id              uuid primary key default gen_random_uuid(),
  site_id         uuid not null references public.sites(id) on delete cascade,
  name            text not null,
  operator        text not null default '',
  attachment      text not null default 'Bucket' check (attachment in ('Bucket', 'Breaker')),
  state           text not null default 'Off' check (state in ('Working', 'Idle', 'Off')),
  state_since     timestamptz not null default now(),
  working_seconds bigint not null default 0,   -- closed sessions only
  idle_seconds    bigint not null default 0,
  task_title      text not null default 'Pit excavation',
  task_seconds    bigint not null default 0,
  task_started_at timestamptz
);
create index if not exists machines_site_idx on public.machines(site_id);

create table if not exists public.machine_sessions (
  id         bigint generated always as identity primary key,
  machine_id uuid not null references public.machines(id) on delete cascade,
  state      text not null check (state in ('Working', 'Idle')),
  started_at timestamptz not null default now(),
  ended_at   timestamptz
);
create index if not exists machine_sessions_idx on public.machine_sessions(machine_id, started_at desc);

create table if not exists public.excavation_loads (
  id         uuid primary key default gen_random_uuid(),
  site_id    uuid not null references public.sites(id) on delete restrict,
  machine_id uuid references public.machines(id) on delete set null,
  plate      text not null,
  brass      numeric(6,2) not null check (brass > 0),
  exit_at    timestamptz not null default now(),
  bill_id    uuid references public.bills(id) on delete set null
);
create index if not exists excavation_loads_site_idx on public.excavation_loads(site_id, exit_at desc);
create index if not exists excavation_loads_bill_idx on public.excavation_loads(bill_id);

-- Latest known position per truck (one row each)
create table if not exists public.vehicle_status (
  vehicle_id       uuid primary key references public.vehicles(id) on delete cascade,
  lat              double precision not null,
  lng              double precision not null,
  speed_kmh        numeric(6,2) not null default 0,
  halted_since     timestamptz,
  queue_started_at timestamptz,
  queue_seconds    integer,
  crusher_out_at   timestamptz,
  updated_at       timestamptz not null default now()
);

-- Raw, high-volume logs. These are the ONLY tables "Archive & Purge" deletes.
create table if not exists public.gps_pings (
  id          bigint generated always as identity primary key,
  vehicle_id  uuid not null references public.vehicles(id) on delete cascade,
  lat         double precision not null,
  lng         double precision not null,
  speed_kmh   numeric(6,2) not null default 0,
  accuracy_m  numeric(8,1),
  recorded_at timestamptz not null default now()
);
create index if not exists gps_pings_time_idx    on public.gps_pings(recorded_at);
create index if not exists gps_pings_vehicle_idx on public.gps_pings(vehicle_id);

create table if not exists public.anpr_scans (
  id         bigint generated always as identity primary key,
  plate      text not null,
  site_id    uuid references public.sites(id) on delete set null,
  camera_id  text,
  confidence numeric(5,4),
  result     text not null check (result in ('accepted', 'duplicate', 'unknown_vehicle')),
  scanned_at timestamptz not null default now()
);
create index if not exists anpr_scans_time_idx on public.anpr_scans(scanned_at);
create index if not exists anpr_scans_site_idx on public.anpr_scans(site_id);

-- Index of every file the ERP has written to Storage
create table if not exists public.documents (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('challan', 'bill', 'monthly-report', 'archive')),
  path       text not null unique,
  title      text not null,
  size_bytes bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists documents_kind_idx on public.documents(kind, created_at desc);

-- Photo fingerprints that teach the gate camera what each material looks like.
-- material null = the empty gate, so the background isn't mistaken for a load.
create table if not exists public.material_samples (
  id         uuid primary key default gen_random_uuid(),
  material   text references public.material_rates(material) on update cascade on delete cascade,
  features   jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists material_samples_idx on public.material_samples(material);

-- ------------------------------------------- upgrades to older installs ----
-- Materials are a list the Admin manages. Renaming one updates trucks and loads;
-- a material that has been used can be hidden but not deleted.
alter table public.material_rates add column if not exists kind text not null default 'supply' check (kind in ('supply', 'excavation'));
alter table public.material_rates add column if not exists active boolean not null default true;
alter table public.material_rates add column if not exists color smallint not null default 1 check (color between 1 and 8);
alter table public.material_rates drop constraint if exists material_rates_material_check;
alter table public.material_rates add constraint material_rates_material_check check (length(trim(material)) between 1 and 60);

do $$
begin
  if not exists (select 1 from public.material_rates) then
    insert into public.material_rates (material, rate_per_brass, gst_percent) values
      ('Plaster Sand', 6500, 5), ('Crush Sand', 4800, 5), ('Metal 60mm', 3600, 5), ('Murrum / Mud', 1200, 18);
  end if;
  if not exists (select 1 from public.material_rates where kind = 'excavation') then
    update public.material_rates set kind = 'excavation', color = 2 where material = 'Murrum / Mud';
    update public.material_rates set color = 4 where material = 'Plaster Sand';
    update public.material_rates set color = 3 where material = 'Metal 60mm';
  end if;
end $$;

alter table public.vehicles alter column default_material drop default;
alter table public.vehicles drop constraint if exists vehicles_default_material_check;
alter table public.vehicles drop constraint if exists vehicles_default_material_fkey;
alter table public.vehicles add constraint vehicles_default_material_fkey
  foreign key (default_material) references public.material_rates(material) on update cascade on delete restrict;
alter table public.material_loads drop constraint if exists material_loads_material_check;
alter table public.material_loads drop constraint if exists material_loads_material_fkey;
alter table public.material_loads add constraint material_loads_material_fkey
  foreign key (material) references public.material_rates(material) on update cascade on delete restrict;
create index if not exists material_loads_material_idx on public.material_loads(material);
alter table public.material_loads add column if not exists material_source text not null default 'default'
  check (material_source in ('default', 'camera', 'manual'));
alter table public.material_loads drop constraint if exists material_loads_source_check;
alter table public.material_loads add constraint material_loads_source_check
  check (source in ('anpr', 'simulator', 'gate-camera', 'auto-camera', 'seed'));

-- -------------------------------------------------------------- functions ----

-- Role of the signed-in user. SECURITY DEFINER so policies on profiles don't recurse.
create or replace function public.app_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;

-- Every auth user gets a profile. The role is read from app_metadata, which only
-- the service key can set. user_metadata is editable by the user, so it is
-- never trusted for the role.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r text := new.raw_app_meta_data ->> 'role';
begin
  insert into public.profiles (id, login_id, full_name, role)
  values (
    new.id,
    case when new.email like '%@lunar-erp.local' then upper(split_part(new.email, '@', 1))
         else coalesce(new.email, new.id::text) end,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when r in ('Admin', 'Site Manager', 'Operator') then r end
  )
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users created before this file was run
insert into public.profiles (id, login_id)
select id, case when email like '%@lunar-erp.local' then upper(split_part(email, '@', 1)) else coalesce(email, id::text) end
from auth.users on conflict do nothing;

-- Every new site gets one gate camera, three excavator views and a machine
create or replace function public.provision_site() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.camera_slots (site_id, camera_id, kind, label) values
    (new.id, new.code || '-GATE',  'gate',      'Main gate'),
    (new.id, new.code || '-EXC-1', 'excavator', 'Front view'),
    (new.id, new.code || '-EXC-2', 'excavator', 'Side view'),
    (new.id, new.code || '-EXC-3', 'excavator', 'Truck loading bay');
  insert into public.machines (site_id, name) values (new.id, 'Excavator 1');
  return new;
end $$;
drop trigger if exists on_site_created on public.sites;
create trigger on_site_created after insert on public.sites
  for each row execute function public.provision_site();

drop function if exists public.record_gate_scan(text, text, uuid, text, numeric, text, boolean, numeric, uuid);
-- One gate scan, atomically: resolve site + vehicle, enforce cooldown, log, create load.
create or replace function public.record_gate_scan(
  p_plate text, p_material text default null, p_site uuid default null, p_camera text default null,
  p_confidence numeric default null, p_source text default 'anpr', p_bypass boolean default false,
  p_brass numeric default null, p_user uuid default null, p_by_camera boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key  text := regexp_replace(upper(p_plate), '[^A-Z0-9]', '', 'g');
  v_site uuid := p_site;
  v_veh  public.vehicles;
  v_last timestamptz;
  v_load public.material_loads;
begin
  if v_site is null and p_camera is not null then
    select site_id into v_site from public.camera_slots where upper(camera_id) = upper(p_camera);
    if v_site is null then return jsonb_build_object('status', 'unknown_camera'); end if;
  end if;
  if v_site is null then
    select id into v_site from public.sites where status = 'Active' order by created_at, code limit 1;
  end if;
  if not exists (select 1 from public.sites where id = v_site and status = 'Active') then
    return jsonb_build_object('status', 'no_active_site');
  end if;

  -- Serialise scans of the same plate so two cameras can't both pass the cooldown
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
  select * into v_veh from public.vehicles where plate_key = v_key;

  if not p_bypass then
    select max(entry_at) into v_last from public.material_loads
      where regexp_replace(upper(plate), '[^A-Z0-9]', '', 'g') = v_key and entry_at > now() - interval '60 seconds';
    if v_last is not null then
      insert into public.anpr_scans (plate, site_id, camera_id, confidence, result)
        values (p_plate, v_site, p_camera, p_confidence, 'duplicate');
      return jsonb_build_object('status', 'duplicate',
        'retry_after', greatest(1, ceil(60 - extract(epoch from clock_timestamp() - v_last)))::int);
    end if;
  end if;

  -- A plate we don't know has no capacity. Don't invent a billable load from a
  -- possible OCR misread; a signed-in user can supply the quantity explicitly.
  if v_veh.id is null and p_brass is null then
    insert into public.anpr_scans (plate, site_id, camera_id, confidence, result)
      values (p_plate, v_site, p_camera, p_confidence, 'unknown_vehicle');
    return jsonb_build_object('status', 'unknown_vehicle');
  end if;

  insert into public.anpr_scans (plate, site_id, camera_id, confidence, result)
    values (coalesce(v_veh.plate, p_plate), v_site, p_camera, p_confidence, 'accepted');
  insert into public.material_loads (site_id, vehicle_id, plate, material, brass, source, camera_id, confidence, is_override, material_source, created_by)
  values (
    v_site, v_veh.id, coalesce(v_veh.plate, p_plate),
    coalesce(p_material, v_veh.default_material,
      (select material from public.material_rates where kind = 'supply' and active order by material limit 1)),
    coalesce(p_brass, v_veh.capacity_brass),
    p_source, p_camera, p_confidence,
    (p_material is not null and not p_by_camera and p_material is distinct from v_veh.default_material) or p_brass is not null,
    case when p_material is null then 'default' when p_by_camera then 'camera' else 'manual' end,
    p_user
  ) returning * into v_load;
  return jsonb_build_object('status', 'accepted', 'load', to_jsonb(v_load));
end $$;

-- Bill the given unbilled loads (all must belong to one site). Rates are frozen into lines.
create or replace function public.create_bill(p_site uuid, p_loads uuid[], p_exc uuid[] default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_bill uuid; v_client uuid; v_lines jsonb; v_sub numeric; v_gst numeric; n int; m int;
begin
  select client_id into v_client from public.sites where id = p_site;
  if v_client is null then raise exception 'This site has no client. Link a client to the site first.'; end if;
  p_loads := array(select distinct unnest(coalesce(p_loads, '{}')));
  p_exc   := array(select distinct unnest(coalesce(p_exc, '{}')));

  perform 1 from public.material_loads   where id = any(p_loads) order by id for update;
  perform 1 from public.excavation_loads where id = any(p_exc)   order by id for update;
  select count(*) into n from public.material_loads   where id = any(p_loads) and site_id = p_site and bill_id is null;
  select count(*) into m from public.excavation_loads where id = any(p_exc)   and site_id = p_site and bill_id is null;
  if n + m = 0 or n <> cardinality(p_loads) or m <> cardinality(p_exc) then
    raise exception 'There are no unbilled loads to bill, or some of them are already billed.';
  end if;

  with q as (
    select material, brass from public.material_loads where id = any(p_loads)
    union all
    select (select material from public.material_rates where kind = 'excavation' limit 1), brass
    from public.excavation_loads where id = any(p_exc)
  ), g as (
    select q.material, count(*) trips, sum(q.brass) qty, r.rate_per_brass rate, r.gst_percent gst,
           round(sum(q.brass) * r.rate_per_brass, 2) amount
    from q join public.material_rates r using (material)
    group by q.material, r.rate_per_brass, r.gst_percent
  )
  select jsonb_agg(jsonb_build_object('material', material, 'trips', trips, 'brass', qty, 'rate', rate, 'gst_percent', gst, 'amount', amount) order by material),
         sum(amount), sum(round(amount * gst / 100, 2))
    into v_lines, v_sub, v_gst from g;

  insert into public.bills (client_id, site_id, lines, subtotal, gst, total)
    values (v_client, p_site, v_lines, v_sub, v_gst, v_sub + v_gst) returning id into v_bill;
  update public.material_loads   set bill_id = v_bill where id = any(p_loads);
  update public.excavation_loads set bill_id = v_bill where id = any(p_exc);
  return v_bill;
end $$;

-- Change machine state, closing the running session. Runs with the caller's own RLS.
create or replace function public.set_machine_state(p_machine uuid, p_state text) returns void
language plpgsql security invoker set search_path = '' as $$
declare m public.machines; secs bigint;
begin
  select * into m from public.machines where id = p_machine for update;
  if m.id is null then raise exception 'Machine not found or not permitted'; end if;
  if m.state = p_state then return; end if;
  secs := greatest(0, extract(epoch from now() - m.state_since))::bigint;
  update public.machine_sessions set ended_at = now() where machine_id = p_machine and ended_at is null;
  update public.machines set
    working_seconds = working_seconds + case when m.state = 'Working' then secs else 0 end,
    idle_seconds    = idle_seconds    + case when m.state = 'Idle'    then secs else 0 end,
    state = p_state, state_since = now()
  where id = p_machine;
  if p_state <> 'Off' then
    insert into public.machine_sessions (machine_id, state) values (p_machine, p_state);
  end if;
end $$;

-- Store a GPS ping and maintain halt / crusher-queue timers
create or replace function public.record_ping(
  p_vehicle uuid, p_lat double precision, p_lng double precision, p_speed numeric, p_accuracy numeric default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_in_crusher boolean; s public.vehicle_status;
begin
  insert into public.gps_pings (vehicle_id, lat, lng, speed_kmh, accuracy_m)
    values (p_vehicle, p_lat, p_lng, p_speed, p_accuracy);
  -- within ~400 m of any active site's crusher
  select exists (
    select 1 from public.sites where status = 'Active' and crusher_lat is not null and crusher_lng is not null
      and 111.32 * sqrt(power(crusher_lat - p_lat, 2) + power((crusher_lng - p_lng) * cos(radians(p_lat)), 2)) < 0.4
  ) into v_in_crusher;

  select * into s from public.vehicle_status where vehicle_id = p_vehicle for update;
  insert into public.vehicle_status as vs (vehicle_id, lat, lng, speed_kmh, halted_since, queue_started_at, updated_at)
  values (p_vehicle, p_lat, p_lng, p_speed,
          case when p_speed < 2 then now() end, case when v_in_crusher then now() end, now())
  on conflict (vehicle_id) do update set
    lat = p_lat, lng = p_lng, speed_kmh = p_speed, updated_at = now(),
    -- a gap of 5+ minutes means the phone was offline: restart the halt clock
    halted_since = case when p_speed >= 2 then null
                        when vs.updated_at < now() - interval '5 minutes' then now()
                        else coalesce(vs.halted_since, now()) end,
    queue_started_at = case when v_in_crusher then coalesce(vs.queue_started_at, now()) end,
    queue_seconds = case when not v_in_crusher and vs.queue_started_at is not null
                         then extract(epoch from now() - vs.queue_started_at)::int else vs.queue_seconds end,
    crusher_out_at = case when not v_in_crusher and vs.queue_started_at is not null then now() else vs.crusher_out_at end;
end $$;

-- Everything the monthly report needs, aggregated in the database
create or replace function public.monthly_report(p_month date, p_site uuid default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with b as (
    select (date_trunc('month', p_month)::timestamp at time zone 'Asia/Kolkata') s,
           ((date_trunc('month', p_month) + interval '1 month')::timestamp at time zone 'Asia/Kolkata') e
  ), l as (
    select ml.*, si.distance_km, v.mileage_kmpl
    from public.material_loads ml join public.sites si on si.id = ml.site_id
    left join public.vehicles v on v.id = ml.vehicle_id, b
    where ml.entry_at >= b.s and ml.entry_at < b.e and (p_site is null or ml.site_id = p_site)
  ), x as (
    select el.* from public.excavation_loads el, b
    where el.exit_at >= b.s and el.exit_at < b.e and (p_site is null or el.site_id = p_site)
  ), ms as (
    select z.state, sum(extract(epoch from least(coalesce(z.ended_at, now()), b.e) - greatest(z.started_at, b.s))) secs
    from public.machine_sessions z join public.machines mc on mc.id = z.machine_id, b
    where z.started_at < b.e and coalesce(z.ended_at, now()) > b.s and (p_site is null or mc.site_id = p_site)
    group by z.state
  )
  select jsonb_build_object(
    'materials', coalesce((select jsonb_agg(t order by t.material) from (select material, sum(brass) brass, count(*) trips from l group by material) t), '[]'),
    -- fuel = round trip crusher <-> site at the vehicle's rated mileage
    'vehicles', coalesce((select jsonb_agg(t order by t.trips desc, t.plate) from (
        select plate, count(*) trips, sum(brass) brass, round(coalesce(sum(2 * distance_km / mileage_kmpl), 0), 1) fuel_l from l group by plate) t), '[]'),
    'excavated_brass', coalesce((select sum(brass) from x), 0),
    'excavated_trips', (select count(*) from x),
    'working_seconds', coalesce((select round(secs) from ms where state = 'Working'), 0),
    'idle_seconds',    coalesce((select round(secs) from ms where state = 'Idle'), 0)
  )
$$;

-- Raw log size before a cutoff (row counts + bytes)
create or replace function public.raw_log_stats(p_cutoff timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'gps_rows',  (select count(*) from public.gps_pings  where recorded_at < p_cutoff),
    'scan_rows', (select count(*) from public.anpr_scans where scanned_at  < p_cutoff),
    'bytes', coalesce((select sum(pg_column_size(g.*)) from public.gps_pings  g where recorded_at < p_cutoff), 0)
           + coalesce((select sum(pg_column_size(a.*)) from public.anpr_scans a where scanned_at  < p_cutoff), 0),
    'snapshot_files', (select count(*) from public.material_loads where snapshot_path is not null and entry_at < p_cutoff),
    'snapshot_bytes', coalesce((select sum((o.metadata ->> 'size')::bigint) from storage.objects o
        join public.material_loads ml on ml.snapshot_path = o.name
        where o.bucket_id = 'erp-files' and ml.entry_at < p_cutoff), 0)
  )
$$;

create or replace function public.export_raw_logs(p_table text, p_cutoff timestamptz, p_after bigint, p_limit int default 10000) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if p_table = 'gps_pings' then
    select coalesce(jsonb_agg(t order by t.id), '[]') into r from
      (select * from public.gps_pings where recorded_at < p_cutoff and id > p_after order by id limit p_limit) t;
  elsif p_table = 'anpr_scans' then
    select coalesce(jsonb_agg(t order by t.id), '[]') into r from
      (select * from public.anpr_scans where scanned_at < p_cutoff and id > p_after order by id limit p_limit) t;
  else raise exception 'Unknown log table'; end if;
  return r;
end $$;

create or replace function public.purge_raw_logs(p_cutoff timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g bigint; a bigint;
begin
  delete from public.gps_pings  where recorded_at < p_cutoff; get diagnostics g = row_count;
  delete from public.anpr_scans where scanned_at  < p_cutoff; get diagnostics a = row_count;
  return jsonb_build_object('gps_rows', g, 'scan_rows', a);
end $$;

-- ------------------------------------------------------------------ views ----

create or replace view public.site_progress with (security_invoker = true) as
select s.id site_id,
  coalesce(l.brass, 0) delivered_brass, coalesce(l.n, 0) load_count, coalesce(l.unbilled, 0) unbilled_loads,
  coalesce(x.brass, 0) excavated_brass, coalesce(x.n, 0) excavation_trips, coalesce(x.unbilled, 0) unbilled_excavation
from public.sites s
left join (select site_id, sum(brass) brass, count(*) n, count(*) filter (where bill_id is null) unbilled
           from public.material_loads group by site_id) l on l.site_id = s.id
left join (select site_id, sum(brass) brass, count(*) n, count(*) filter (where bill_id is null) unbilled
           from public.excavation_loads group by site_id) x on x.site_id = s.id;

create or replace view public.client_summary with (security_invoker = true) as
select c.id client_id,
  (select count(*) from public.sites s where s.client_id = c.id) site_count,
  coalesce(b.billed, 0) total_billed, coalesce(b.billed - b.paid, 0) balance,
  case when b.billed is null then 'No bills' when b.paid >= b.billed then 'Paid'
       when b.paid > 0 then 'Partial' else 'Pending' end payment_status
from public.clients c
left join (select client_id, sum(total) billed, sum(paid_amount) paid from public.bills group by client_id) b on b.client_id = c.id;

-- Material names without prices, for everyone with a role (Operators can't see rates)
create or replace view public.materials as
select material, kind, active, color from public.material_rates where (select public.app_role()) is not null;

-- --------------------------------------------------- row level security ----
-- Admin: everything. Site Manager: runs sites/loads/excavators, reads the rest.
-- Operator: only sees vehicles + sites (needed by /tracker and /gate-camera).
-- Gate loads, bills, pings and files are written only by the server (service key)
-- after it has checked the caller's role.

do $$
declare t text;
begin
  foreach t in array array['profiles','clients','sites','camera_slots','material_rates','vehicles','bills','material_loads',
    'machines','machine_sessions','excavation_loads','vehicle_status','gps_pings','anpr_scans','documents','material_samples'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all to authenticated using ((select public.app_role()) = ''Admin'') with check ((select public.app_role()) = ''Admin'')', t);
  end loop;
  foreach t in array array['clients','sites','camera_slots','material_rates','vehicles','bills','material_loads',
    'machines','machine_sessions','excavation_loads','vehicle_status','anpr_scans','documents'] loop
    execute format('drop policy if exists manager_read on public.%I', t);
    execute format('create policy manager_read on public.%I for select to authenticated using ((select public.app_role()) = ''Site Manager'')', t);
  end loop;
  foreach t in array array['sites','camera_slots','machines','machine_sessions','excavation_loads','material_samples'] loop
    execute format('drop policy if exists manager_write on public.%I', t);
    execute format('create policy manager_write on public.%I for all to authenticated using ((select public.app_role()) = ''Site Manager'') with check ((select public.app_role()) = ''Site Manager'')', t);
  end loop;
  foreach t in array array['sites','vehicles','material_samples'] loop
    execute format('drop policy if exists operator_read on public.%I', t);
    execute format('create policy operator_read on public.%I for select to authenticated using ((select public.app_role()) = ''Operator'')', t);
  end loop;
end $$;
drop policy if exists own_profile on public.profiles;
create policy own_profile on public.profiles for select to authenticated using (id = (select auth.uid()));

revoke all on public.site_progress, public.client_summary, public.materials from anon, authenticated;
grant select on public.site_progress, public.client_summary, public.materials to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

revoke execute on function
  public.record_gate_scan(text, text, uuid, text, numeric, text, boolean, numeric, uuid, boolean),
  public.create_bill(uuid, uuid[], uuid[]),
  public.record_ping(uuid, double precision, double precision, numeric, numeric),
  public.raw_log_stats(timestamptz), public.export_raw_logs(text, timestamptz, bigint, int), public.purge_raw_logs(timestamptz),
  public.handle_new_user(), public.provision_site(),
  public.app_role(), public.set_machine_state(uuid, text), public.monthly_report(date, uuid)
  from public, anon, authenticated;
grant execute on function
  public.record_gate_scan(text, text, uuid, text, numeric, text, boolean, numeric, uuid, boolean),
  public.create_bill(uuid, uuid[], uuid[]),
  public.record_ping(uuid, double precision, double precision, numeric, numeric),
  public.raw_log_stats(timestamptz), public.export_raw_logs(text, timestamptz, bigint, int), public.purge_raw_logs(timestamptz)
  to service_role;
grant execute on function public.app_role(), public.set_machine_state(uuid, text), public.monthly_report(date, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------- storage ----
-- Private bucket. The server hands out short-lived signed links after a role check,
-- so no storage policies are needed. Folders appear when the first file is saved:
--   challans/  bills/  monthly-reports/  snapshots/
insert into storage.buckets (id, name, public, file_size_limit)
values ('erp-files', 'erp-files', false, 20971520)
on conflict (id) do update set public = false;

-- ============================================================= demo seed ====
do $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  c1 uuid := '11111111-1111-4111-8111-111111111111';
  c2 uuid := '11111111-1111-4111-8111-111111111112';
  c3 uuid := '11111111-1111-4111-8111-111111111113';
  sa uuid := '22222222-2222-4222-8222-222222222221';
  sb uuid := '22222222-2222-4222-8222-222222222222';
  sc uuid := '22222222-2222-4222-8222-222222222223';
  b uuid; m uuid;
begin
  if exists (select 1 from public.clients) or exists (select 1 from public.sites) or exists (select 1 from public.vehicles) then return; end if;

  insert into public.clients (id, name, contact_person, phone, email, address) values
    (c1, 'Sahyadri Infra Projects Pvt Ltd', 'Rohan Deshmukh', '+91 90000 00001', 'accounts@sahyadri-infra.example', 'Baner Road, Baner, Pune 411045'),
    (c2, 'Deccan Habitat Developers LLP',   'Anjali Kulkarni', '+91 90000 00002', 'billing@deccan-habitat.example',  'Wakad, Pimpri-Chinchwad 411057'),
    (c3, 'Mula River Constructions',        'Imran Shaikh',    '+91 90000 00003', 'office@mula-river.example',       'Kharadi, Pune 411014');

  insert into public.sites (id, client_id, code, name, location, status, area_sqft, layer_thickness_in, target_brass,
      exc_length_m, exc_breadth_m, exc_depth_m, exc_target_date, lat, lng, crusher_name, crusher_lat, crusher_lng, route, distance_km, created_at) values
    (sa, c1, 'SITE-A', 'Pune Ring Road - Site A', 'Ring Road package, near Alandi, Pune', 'Active', 60000, 6, 300,
      40, 25, 3, today + 14, 18.6655, 73.9070, 'Wagholi Stone Crusher', 18.5808, 73.9787,
      '[[18.5808,73.9787],[18.5873,73.9702],[18.5962,73.9588],[18.6051,73.9465],[18.6112,73.9338],[18.6215,73.9262],[18.6338,73.9189],[18.6446,73.9121],[18.6558,73.9088],[18.6655,73.9070]]', 14.5, now() - interval '60 days'),
    (sb, c2, 'SITE-B', 'Hinjewadi Tower - Site B', 'Hinjewadi Phase 3, Pune', 'Active', 24000, 6, 120,
      30, 20, 4, today + 20, 18.5840, 73.6930, 'Moshi Stone Crusher', 18.6760, 73.8480,
      '[[18.6760,73.8480],[18.6630,73.8260],[18.6500,73.8010],[18.6330,73.7740],[18.6150,73.7530],[18.5990,73.7270],[18.5840,73.6930]]', 23.0, now() - interval '50 days'),
    (sc, c3, 'SITE-C', 'Kharadi Warehouse', 'Kharadi, Pune', 'Completed', 7500, 6, 37.5,
      0, 0, 0, null, 18.5510, 73.9410, 'Wagholi Stone Crusher', 18.5808, 73.9787, null, 6.5, now() - interval '90 days');

  update public.camera_slots set camera_id = 'GATE-A' where camera_id = 'SITE-A-GATE';
  update public.camera_slots set camera_id = 'GATE-B' where camera_id = 'SITE-B-GATE';

  insert into public.vehicles (plate, type, default_material, capacity_brass, mileage_kmpl, tank_litres, fuel_level_pct, puc_expiry, insurance_expiry, passing_expiry, created_at) values
    ('MH 12 CT 0705', 'Tipper (6 wheel)',  'Crush Sand',   3,   4.2, 160, 72, today + 5,   today + 210, today + 400, now() - interval '4 minutes'),
    ('MH 12 DE 4412', 'Hyva (10 wheel)',   'Metal 60mm',   4,   3.1, 300, 58, today + 95,  today + 6,   today + 320, now() - interval '3 minutes'),
    ('MH 14 XY 9081', 'Tipper (6 wheel)',  'Plaster Sand', 2.5, 4.8, 160, 41, today + 120, today + 180, today + 105, now() - interval '2 minutes'),
    ('MH 12 AB 3319', 'Tipper (6 wheel)',  'Crush Sand',   3,   4.4, 160, 86, today + 150, today + 240, today + 500, now() - interval '1 minute');

  -- 42 loads to Site A (132 brass), 10 to Site B, 12 to the completed site
  insert into public.material_loads (site_id, vehicle_id, plate, material, brass, entry_at, source, camera_id, confidence)
  select x.site, v.id, v.plate, v.default_material, v.capacity_brass,
         ((today - x.d) + x.t) at time zone 'Asia/Kolkata', 'seed', x.cam, 0.90 + (x.i % 9) * 0.01
  from (
    select sa site, i, 1 + (42 - i) / 2 d, case when i % 2 = 1 then time '09:20' else time '14:35' end + (i % 7) * interval '4 minutes' t, 'GATE-A' cam from generate_series(1, 42) i
    union all
    select sb, i, 1 + (10 - i), time '17:10' + (i % 5) * interval '6 minutes', 'GATE-B' from generate_series(1, 10) i
    union all
    select sc, i, 52 - i / 2, case when i % 2 = 1 then time '10:05' else time '15:25' end, 'SITE-C-GATE' from generate_series(1, 12) i
  ) x
  join (select *, row_number() over (order by created_at) rn from public.vehicles) v on v.rn = 1 + (x.i - 1) % 4
  order by 6;

  -- Excavators: 6 past working days of shifts, 18 trucks a day at Site A and 8 at Site B
  update public.machines set name = 'Tata Hitachi EX 200', operator = 'Ganesh Pawar', attachment = 'Bucket' where site_id = sa returning id into m;
  insert into public.machine_sessions (machine_id, state, started_at, ended_at)
  select m, s.st, ((today - d) + s.a) at time zone 'Asia/Kolkata', ((today - d) + s.b) at time zone 'Asia/Kolkata'
  from generate_series(1, 6) d, (values ('Working', time '08:30', time '11:00'), ('Idle', time '11:00', time '11:40'),
       ('Working', time '11:40', time '13:00'), ('Idle', time '14:00', time '14:25'), ('Working', time '14:25', time '16:55')) s(st, a, b);
  insert into public.excavation_loads (site_id, machine_id, plate, brass, exit_at)
  select sa, m, v.plate, v.capacity_brass, ((today - d) + time '08:45' + k * interval '26 minutes') at time zone 'Asia/Kolkata'
  from generate_series(1, 6) d, generate_series(0, 17) k
  join (select *, row_number() over (order by created_at) rn from public.vehicles) v on v.rn = 1 + k % 4;

  update public.machines set name = 'JCB 205 NXT', operator = 'Santosh Jadhav', attachment = 'Breaker' where site_id = sb returning id into m;
  insert into public.machine_sessions (machine_id, state, started_at, ended_at)
  select m, s.st, ((today - d) + s.a) at time zone 'Asia/Kolkata', ((today - d) + s.b) at time zone 'Asia/Kolkata'
  from generate_series(1, 4) d, (values ('Working', time '09:00', time '12:30'), ('Idle', time '12:30', time '13:45')) s(st, a, b);
  insert into public.excavation_loads (site_id, machine_id, plate, brass, exit_at)
  select sb, m, v.plate, v.capacity_brass, ((today - d) + time '09:15' + k * interval '24 minutes') at time zone 'Asia/Kolkata'
  from generate_series(1, 4) d, generate_series(0, 7) k
  join (select *, row_number() over (order by created_at) rn from public.vehicles) v on v.rn = 1 + k % 4;

  update public.machines mc set
    working_seconds = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = mc.id and z.state = 'Working'), 0),
    idle_seconds    = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = mc.id and z.state = 'Idle'), 0);

  -- Bills: one paid, one part-paid, one pending
  b := public.create_bill(sc, array(select id from public.material_loads where site_id = sc));
  update public.bills set paid_amount = total, bill_date = today - 44 where id = b;
  b := public.create_bill(sa, array(select id from public.material_loads where site_id = sa order by entry_at limit 24));
  update public.bills set paid_amount = 200000, bill_date = today - 9 where id = b;
  b := public.create_bill(sb, array(select id from public.material_loads where site_id = sb order by entry_at limit 6));
  update public.bills set bill_date = today - 4 where id = b;

  -- Raw telemetry so the monthly archive & purge has something to work on
  insert into public.anpr_scans (plate, site_id, camera_id, confidence, result, scanned_at)
  select plate, site_id, camera_id, confidence, 'accepted', entry_at from public.material_loads
  union all
  select plate, site_id, camera_id, confidence, 'duplicate', entry_at + interval '12 seconds' from public.material_loads where confidence > 0.94;
  insert into public.gps_pings (vehicle_id, lat, lng, speed_kmh, accuracy_m, recorded_at)
  select v.id, 18.5808 + (18.6655 - 18.5808) * (k % 100) / 99.0, 73.9787 + (73.9070 - 73.9787) * (k % 100) / 99.0,
         28 + (k * 7) % 19, 6 + k % 9, now() - interval '1 day' - k * interval '25 minutes'
  from public.vehicles v, generate_series(0, 1499) k;
end $$;

-- Make the new tables and functions visible to the API immediately
notify pgrst, 'reload schema';
