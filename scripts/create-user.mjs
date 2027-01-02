// npm run create-user -- <USER-ID or email> ["Full name"]
// Asks for the password so it does not end up in your shell history.
// Running it again for an existing ID resets that login's password and name.
import { createClient } from "@supabase/supabase-js";
import { createInterface } from "node:readline/promises";

const [id, ...rest] = process.argv.slice(2);
const role = "Admin"; // every login has full access
const name = rest.filter((w) => w !== role).join(" "); // older instructions had "Admin" before the name
if (!id) {
  console.error(`Usage: npm run create-user -- LUNAR-01 "Your Name"`);
  process.exit(1);
}
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) {
  console.error("Fill in NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local first.");
  process.exit(1);
}
let password = process.env.NEW_USER_PASSWORD;
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question(`Password for ${id} (8+ characters): `);
  rl.close();
}
if (password.length < 8) {
  console.error("The password must be at least 8 characters.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });
const email = (id.includes("@") ? id : `${id}@lunar-erp.local`).toLowerCase();
const loginId = id.includes("@") ? email : id.toUpperCase();
const attrs = { password, email_confirm: true, app_metadata: { role }, ...(name && { user_metadata: { full_name: name } }) };

const { data: existing, error: lookup } = await db.from("profiles").select("id, company_id").eq("login_id", loginId).maybeSingle();
if (lookup) {
  console.error(`Could not read profiles: ${lookup.message}\n${/api key|jwt/i.test(lookup.message) ? "Check SUPABASE_SERVICE_ROLE_KEY in .env.local: copy the service_role (secret) key from Project Settings > API." : "Have you run supabase/schema.sql in the SQL Editor?"}`);
  process.exit(1);
}
const { data, error } = existing
  ? await db.auth.admin.updateUserById(existing.id, attrs)
  : await db.auth.admin.createUser({ email, ...attrs });
if (error) {
  console.error("Failed:", error.message);
  process.exit(1);
}
const { error: pErr } = await db.from("profiles").update({ role, company_id: existing?.company_id ?? 1, ...(name && { full_name: name }) }).eq("id", data.user.id);
if (pErr) {
  console.error("User saved, but it has no access yet:", pErr.message);
  process.exit(1);
}
console.log(`${existing ? "Updated" : "Created"} "${loginId}". Sign in at /login with this ID.`);
