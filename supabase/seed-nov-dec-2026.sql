-- LUNAR ERP : sample records for 1-30 November and 1-31 December 2026
-- First run supabase/schema.sql (or patch.sql). Then paste all of this file into Supabase > SQL Editor > Run.
--
-- It adds to your own company: Sites A, B and C with their clients, 4 trucks, gate challans (Crush Sand, Plaster Sand, Metal 60mm),
-- outgoing murrum challans (CH-EX-...), daily Poclain hours, November and December invoices, and payments by Cash, RTGS and Cheque.
-- Your own trips, hours, bills and payments are not changed. A second run changes nothing.
-- The Live Demo already contains the same records, so this file is only needed for a real account.

-- Sample records for 1 November to 31 December 2026: Sites A, B and C with gate challans, outgoing murrum challans,
-- daily excavator hours, monthly invoices and payments. Uses Sites A, B, C and trucks that already exist, and adds what is missing.
-- Everything is saved like normal entries, so it can be edited or deleted in the ERP. A second run changes nothing.
create or replace function public.seed_nov_dec_2026(p_company integer) returns text
language plpgsql security definer set search_path = '' as $$
declare
  ids uuid[] := '{}'; who uuid[] := '{}'; trips uuid[] := '{}'; shifts uuid[] := '{}'; made uuid[]; k integer; s uuid; c uuid; m uuid; b uuid; pit text; mon date; fin date; t numeric;
  client_names text[] := array['Sahyadri Infra Projects Pvt Ltd', 'Deccan Habitat Developers LLP', 'Mula River Constructions'];
  persons text[] := array['Rohan Deshmukh', 'Anjali Kulkarni', 'Imran Shaikh'];
  addresses text[] := array['Baner Road, Baner, Pune 411045', 'Wakad, Pimpri-Chinchwad 411057', 'Kharadi, Pune 411014'];
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if exists (select 1 from public.material_loads where company_id = p_company and camera_id = 'NOV-DEC-2026') then
    return 'The November and December 2026 records are already there. Nothing was changed.';
  end if;

  insert into public.material_rates (company_id, material, rate_per_brass, kind, color) values
    (p_company, 'Plaster Sand', 6500, 'supply', 4), (p_company, 'Crush Sand', 4800, 'supply', 1), (p_company, 'Metal 60mm', 3600, 'supply', 3)
    on conflict (company_id, material) do nothing;
  select material into pit from public.material_rates where company_id = p_company and kind = 'excavation' order by material limit 1;
  if pit is null then
    pit := 'Murrum / Mud';
    insert into public.material_rates (company_id, material, rate_per_brass, kind, color) values (p_company, pit, 1200, 'excavation', 2);
  end if;
  insert into public.vehicles (company_id, plate, default_material, capacity_brass, mileage_kmpl, tank_litres, fuel_level_pct, puc_expiry, insurance_expiry, passing_expiry, created_at) values
    (p_company, 'MH 12 CT 0705', 'Crush Sand',   3,   4.2, 160, 72, today + 5,   today + 210, today + 400, now() - interval '4 minutes'),
    (p_company, 'MH 12 DE 4412', 'Metal 60mm',   4,   3.1, 300, 58, today + 95,  today + 6,   today + 320, now() - interval '3 minutes'),
    (p_company, 'MH 14 XY 9081', 'Plaster Sand', 2.5, 4.8, 160, 41, today + 120, today + 180, today + 105, now() - interval '2 minutes'),
    (p_company, 'MH 12 AB 3319', 'Crush Sand',   3,   4.4, 160, 86, today + 150, today + 240, today + 500, now() - interval '1 minute')
    on conflict (company_id, plate_key) do nothing;

  for k in 1..3 loop
    select id, client_id into s, c from public.sites where company_id = p_company and (code = 'SITE-' || chr(64 + k) or name ~* ('\mSite ' || chr(64 + k) || '\M')) order by created_at limit 1;
    if c is null then
      select id into c from public.clients where company_id = p_company and name = client_names[k] limit 1;
      if c is null then
        insert into public.clients (company_id, name, contact_person, phone, email, address)
          values (p_company, client_names[k], persons[k], '+91 90000 0000' || k, 'accounts' || k || '@example.com', addresses[k]) returning id into c;
      end if;
    end if;
    if s is null then
      insert into public.sites (company_id, client_id, code, site_type, name, location, area_sqft, layer_thickness_in, target_brass,
          exc_length_m, exc_breadth_m, exc_depth_m, exc_target_date, lat, lng, distance_km, created_at)
        select p_company, c, 'SITE-' || chr(64 + k), v.kind, v.title, v.place, v.area, v.thick, v.target, v.l, v.w, v.h, v.due, v.la, v.ln, v.km, v.made from (values
          (1, 'Both', 'Pune Ring Road - Site A', 'Ring Road package, near Alandi, Pune', 60000, 6, 300, 40, 25, 3, date '2027-01-20', 18.6655, 73.9070, 14.5, timestamptz '2026-10-25 10:00+05:30'),
          (2, 'Both', 'Hinjewadi Tower - Site B', 'Hinjewadi Phase 3, Pune', 24000, 6, 120, 30, 20, 4, date '2027-01-31', 18.5840, 73.6930, 23.0, timestamptz '2026-10-26 10:00+05:30'),
          (3, 'Material Supply Only', 'Kharadi Warehouse - Site C', 'Kharadi, Pune', 15000, 6, 75, 0, 0, 0, null, 18.5510, 73.9410, 6.5, timestamptz '2026-10-27 10:00+05:30')
        ) v(n, kind, title, place, area, thick, target, l, w, h, due, la, ln, km, made) where v.n = k
        returning id into s;
    else
      update public.sites set client_id = c where id = s and client_id is null;
    end if;
    ids := ids || s; who := who || c; s := null; c := null;
  end loop;

  -- Gate challans from the 1st to the last day of both months: Site A 1 or 2 trucks a day, Site B every 2nd day, Site C every 3rd
  insert into public.material_loads (site_id, vehicle_id, plate, material, brass, entry_at, source, camera_id)
  select ids[x.site], v.id, v.plate, x.material, v.capacity_brass, (x.d + x.at) at time zone 'Asia/Kolkata', 'seed', 'NOV-DEC-2026'
  from (
    select 1 site, d::date d, time '08:10' + (extract(day from d)::int % 6) * interval '7 minutes' as at, extract(doy from d)::int i from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d
    union all
    select 1, d::date, time '14:25' + (extract(day from d)::int % 5) * interval '9 minutes', extract(doy from d)::int + 1 from generate_series(date '2026-11-02', date '2026-12-30', interval '2 days') d
    union all
    select 2, d::date, time '10:40' + (extract(day from d)::int % 7) * interval '6 minutes', extract(doy from d)::int / 2 from generate_series(date '2026-11-01', date '2026-12-31', interval '2 days') d
    union all
    select 3, d::date, time '16:05' + (extract(day from d)::int % 4) * interval '8 minutes', extract(doy from d)::int / 3 from generate_series(date '2026-11-01', date '2026-12-31', interval '3 days') d
  ) y(site, d, at, i)
  cross join lateral (select y.*, (array['Crush Sand', 'Metal 60mm', 'Plaster Sand', 'Crush Sand'])[1 + y.i % 4] material, (array['MH 12 CT 0705', 'MH 12 DE 4412', 'MH 14 XY 9081', 'MH 12 AB 3319'])[1 + y.i % 4] plate) x
  join public.vehicles v on v.company_id = p_company and v.plate_key = replace(x.plate, ' ', '')
  order by 6;

  -- Excavators: Site A with a 210 bucket at 2,200 per hour, Site B with a 210 breaker at 2,600 per hour
  for k in 1..2 loop
    select id into m from public.machines where site_id = ids[k] order by name limit 1;
    if m is null then insert into public.machines (site_id, name) values (ids[k], 'Excavator 1') returning id into m; end if;
    update public.machines set name = case k when 1 then 'Tata Hitachi EX 210' else 'JCB 215 LC' end, operator = case k when 1 then 'Ganesh Pawar' else 'Santosh Jadhav' end,
      attachment = case k when 1 then 'Bucket' else 'Breaker' end, poclain_size = '210', hourly_rate = case k when 1 then 2200 else 2600 end
    where id = m and name = 'Excavator 1' and operator = '';
    insert into public.machine_sessions (machine_id, state, started_at, ended_at)
    select m, z.state, (d::date + z.a) at time zone 'Asia/Kolkata', (d::date + z.b) at time zone 'Asia/Kolkata'
    from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d
    cross join lateral (select (extract(day from d)::int % 5) * interval '30 minutes' more) h
    cross join lateral (values ('Working', time '08:30', time '12:30' - (k - 1) * interval '1 hour'), ('Idle', time '12:30', time '13:10'), ('Working', time '14:00', time '16:00' + h.more)) z(state, a, b)
    where not exists (select 1 from public.machine_sessions o where o.machine_id = m and (o.started_at at time zone 'Asia/Kolkata')::date = d::date);
    with x as (insert into public.excavator_challans (site_id, machine_id, work_date, machine_name, operator, poclain_size, attachment, hourly_rate, hours_worked)
    select ids[k], m, d::date, q.name, q.operator, q.poclain_size, q.attachment, q.hourly_rate, 7 - k + (extract(day from d)::int % 5) * 0.5
    from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d, public.machines q where q.id = m
    order by d on conflict (machine_id, work_date) do nothing returning id) select array_agg(id) into made from x;
    shifts := shifts || made;
    -- Murrum going out: 3 trucks a day at Site A, 2 at Site B
    with x as (insert into public.excavation_loads (site_id, machine_id, plate, brass, exit_at)
    select ids[k], m, v.plate, v.capacity_brass, (d::date + time '09:20' + n * interval '2 hours 35 minutes' + (extract(day from d)::int % 6) * interval '5 minutes') at time zone 'Asia/Kolkata'
    from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d cross join generate_series(0, 3 - k) n
    join public.vehicles v on v.company_id = p_company and v.plate_key = (array['MH12CT0705', 'MH12DE4412', 'MH14XY9081', 'MH12AB3319'])[1 + (extract(doy from d)::int + n) % 4]
    order by 5 returning id) select array_agg(id) into made from x;
    trips := trips || made;
    update public.machines set
      working_seconds = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = m and z.state = 'Working' and ended_at is not null), 0),
      idle_seconds    = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = m and z.state = 'Idle' and ended_at is not null), 0)
    where id = m;
  end loop;

  -- One invoice per site and month, dated on its last day, then the money received
  foreach mon in array array[date '2026-11-01', date '2026-12-01'] loop
    fin := (mon + interval '1 month' - interval '1 day')::date;
    for k in 1..3 loop
      select public.save_invoice(p_company, null, ids[k], null, fin, mon, jsonb_agg(to_jsonb(r) - 'pos' - 'at' order by r.pos, r.description, r.at, r.challan_no), cs.cgst_percent, cs.sgst_percent) into b
      from public.company_settings cs, (
        select 1 pos, l.id load_id, null::uuid exc_id, null::uuid hour_id, 'BRASS' unit, l.material description, (l.entry_at at time zone 'Asia/Kolkata')::date "date", l.challan_no, l.brass quantity, r.rate_per_brass rate, l.entry_at as at
        from public.material_loads l join public.material_rates r on r.company_id = p_company and r.material = l.material where l.site_id = ids[k] and l.camera_id = 'NOV-DEC-2026' and l.bill_id is null
        union all
        select 2, null, e.id, null, 'BRASS', pit, (e.exit_at at time zone 'Asia/Kolkata')::date, e.challan_no, e.brass, r.rate_per_brass, e.exit_at
        from public.excavation_loads e join public.material_rates r on r.company_id = p_company and r.material = pit where e.site_id = ids[k] and e.id = any(trips)
        union all
        select 3, null, null, h.id, 'HRS', 'Poclain ' || h.poclain_size || ' (' || h.attachment || ')', h.work_date, h.challan_no, h.hours_worked, h.hourly_rate, h.work_date::timestamp at time zone 'Asia/Kolkata'
        from public.excavator_challans h where h.site_id = ids[k] and h.id = any(shifts)
      ) r where r.at >= mon::timestamp at time zone 'Asia/Kolkata' and r.at < (fin + 1)::timestamp at time zone 'Asia/Kolkata' and cs.id = p_company group by cs.cgst_percent, cs.sgst_percent;
      if b is null then continue; end if;
      select total into t from public.bills where id = b;
      insert into public.payments (client_id, invoice_id, amount, payment_date, mode, reference_number, bank_name, notes)
      select who[k], b, v.amount, v.paid_on, v.mode, v.ref, v.bank, v.notes from (values
        (1, date '2026-11-01', round(t * 0.4, -3), date '2026-12-05', 'RTGS',   'SBINR52026120500184', 'State Bank of India', 'First part for November'),
        (1, date '2026-11-01', round(t * 0.2, -3), date '2026-12-18', 'Cheque', '004512',              'HDFC Bank',           ''),
        (3, date '2026-11-01', 50000,              date '2026-12-03', 'Cash',   '',                    '',                    'Received at the office'),
        (3, date '2026-11-01', t - 50000,          date '2026-12-10', 'RTGS',   'HDFCR52026121000731', 'HDFC Bank',           'Full and final for November'),
        (2, date '2026-12-01', round(t * 0.5, -3), date '2026-12-31', 'Cheque', '118207',              'Bank of Maharashtra', '')
      ) v(site, month, amount, paid_on, mode, ref, bank, notes) where v.site = k and v.month = mon and v.amount > 0;
    end loop;
  end loop;
  return 'November and December 2026 records added for Sites A, B and C.';
end $$;
revoke execute on function public.seed_nov_dec_2026(integer) from public, anon, authenticated;
grant execute on function public.seed_nov_dec_2026(integer) to service_role;

do $$
declare
  v_login text := '';   -- your User ID, for example 'LUNAR-01'. Empty: the company that was created first
  v_company integer;
begin
  select p.company_id into v_company from public.profiles p join public.company_settings c on c.id = p.company_id
  where not c.is_demo and (v_login = '' or lower(p.login_id) = lower(trim(v_login))) order by p.company_id limit 1;
  if v_company is null then raise exception 'No account found. Create an account in the ERP first, then run this file again.'; end if;
  raise notice '%', public.seed_nov_dec_2026(v_company);
end $$;
