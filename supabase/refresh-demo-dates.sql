-- Optional. The seeded expiry dates are relative to the day schema.sql was run.
-- Run this on the morning of a demo to put the four demo trucks back to:
--   PUC in 5 days (critical), insurance in 6 days (critical), passing in 3.5 months (warning), OK
update public.vehicles set puc_expiry = current_date + 5,   insurance_expiry = current_date + 210, passing_expiry = current_date + 400 where plate_key = 'MH12CT0705';
update public.vehicles set puc_expiry = current_date + 95,  insurance_expiry = current_date + 6,   passing_expiry = current_date + 320 where plate_key = 'MH12DE4412';
update public.vehicles set puc_expiry = current_date + 120, insurance_expiry = current_date + 180, passing_expiry = current_date + 105 where plate_key = 'MH14XY9081';
update public.vehicles set puc_expiry = current_date + 150, insurance_expiry = current_date + 240, passing_expiry = current_date + 500 where plate_key = 'MH12AB3319';
