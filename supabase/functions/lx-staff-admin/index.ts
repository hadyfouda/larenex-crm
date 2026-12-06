// Larenex CRM: staff and company administration.
// * A company Admin creates users in their own company, changes role / manager / bricks,
//   disables access and resets passwords, only for staff of that same company.
// * A platform admin (public.lx_platform_admins) also creates new companies with their first Admin.
// The caller's JWT is verified first; the sign-in pool may be shared with other apps.
//
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// Optional: ALLOWED_ORIGINS (comma separated), ALLOWED_EMAIL_DOMAIN (e.g. "company.com").
import { createClient } from "npm:@supabase/supabase-js@2";

const ROLES = ["Admin", "Medical Rep", "District Manager", "Line Sales Manager", "Product Manager", "Business Unit"];
const MANAGER_ROLES = ["District Manager", "Line Sales Manager", "Admin"];

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ??
  "https://hadyfouda.github.io,https://localhost,http://localhost:5174,http://localhost:4173")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const EMAIL_DOMAIN = (Deno.env.get("ALLOWED_EMAIL_DOMAIN") ?? "").trim().toLowerCase();

function corsHeaders(origin: string): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
  if (ALLOWED_ORIGINS.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
function tempPassword(len = 12): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length]).join("");
}

const str = (v: unknown, max = 120): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
};
const strList = (v: unknown): string[] | null => {
  if (!Array.isArray(v) || v.length > 300) return null;
  const out: string[] = [];
  for (const x of v) {
    const s = str(x, 120);
    if (!s) return null;
    out.push(s);
  }
  return Array.from(new Set(out));
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  const headers = { ...corsHeaders(origin), "Content-Type": "application/json" };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1) Who is calling?
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: caller, error: callerErr } = await admin.auth.getUser(token);
    if (callerErr || !caller?.user) return reply({ error: "Not signed in" }, 401);

    const { data: me } = await admin
      .from("lx_staff")
      .select("user_id, role, active, company_id, lx_companies!inner(active)")
      .eq("user_id", caller.user.id)
      .maybeSingle();
    const { data: platformRow } = await admin.from("lx_platform_admins").select("user_id").eq("user_id", caller.user.id).maybeSingle();
    const isPlatformAdmin = !!platformRow;
    // deno-lint-ignore no-explicit-any
    const companyActive = !!(me as any)?.lx_companies?.active;
    const isCompanyAdmin = !!me && me.active && companyActive && me.role === "Admin";

    const body = await req.json().catch(() => ({}));
    const action = body?.action;

    // 2a) New company with its first Admin (platform admin only)
    if (action === "create_company") {
      if (!isPlatformAdmin) return reply({ error: "Only the platform admin can add companies" }, 403);
      const companyName = str(body.company_name);
      const email = str(body.email, 200)?.toLowerCase() ?? "";
      const displayName = str(body.display_name);
      if (!companyName) return reply({ error: "Company name is required" }, 400);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply({ error: "Enter a valid email for the company Admin" }, 400);
      if (!displayName) return reply({ error: "The Admin's name is required" }, 400);

      const { data: company, error: cErr } = await admin
        .from("lx_companies")
        .insert({ name: companyName, created_by: caller.user.id })
        .select("id")
        .single();
      if (cErr || !company) return reply({ error: cErr?.message ?? "Could not create the company" }, 500);

      const temp = tempPassword();
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: temp,
        email_confirm: true,
        user_metadata: { must_change_password: true, full_name: displayName },
      });
      if (error || !data?.user) {
        await admin.from("lx_companies").delete().eq("id", company.id);
        const exists = /already|registered|exists/i.test(error?.message ?? "");
        return reply({ error: exists ? "This email already has an account" : error?.message ?? "Could not create the account" }, exists ? 409 : 500);
      }
      const { error: insErr } = await admin.from("lx_staff").insert({
        user_id: data.user.id,
        company_id: company.id,
        email,
        display_name: displayName,
        role: "Admin",
        created_by: caller.user.id,
      });
      if (insErr) {
        await admin.auth.admin.deleteUser(data.user.id);
        await admin.from("lx_companies").delete().eq("id", company.id);
        return reply({ error: insErr.message }, 500);
      }
      return reply({ ok: true, company_id: company.id, user_id: data.user.id, temp_password: temp });
    }

    // 2b) Everything else: a company Admin, for their own company only.
    //     A platform admin with an open support session (lx_support_sessions, max 8 h) acts as Admin of that company.
    let supportCompany: string | null = null;
    if (isPlatformAdmin) {
      const { data: sup } = await admin
        .from("lx_support_sessions")
        .select("company_id")
        .eq("user_id", caller.user.id)
        .is("ended_at", null)
        .gt("started_at", new Date(Date.now() - 8 * 3600 * 1000).toISOString())
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      supportCompany = (sup as { company_id: string } | null)?.company_id ?? null;
    }
    if (!supportCompany && (!isCompanyAdmin || !me)) return reply({ error: "Only an Admin can manage staff accounts" }, 403);
    const companyId: string = supportCompany ?? me!.company_id;

    // the target must be staff of the caller's company
    const inMyCompany = async (userId: string): Promise<boolean> => {
      const { data } = await admin.from("lx_staff").select("company_id").eq("user_id", userId).maybeSingle();
      return !!data && data.company_id === companyId;
    };

    // a manager must be an active District Manager / Line Sales Manager / Admin
    const checkManager = async (managerId: unknown, userId?: string): Promise<string | null | false> => {
      if (managerId === null || managerId === "" || managerId === undefined) return null;
      if (typeof managerId !== "string" || !UUID.test(managerId) || managerId === userId) return false;
      const { data } = await admin.from("lx_staff").select("role, active, company_id").eq("user_id", managerId).maybeSingle();
      return data && data.active && data.company_id === companyId && MANAGER_ROLES.includes(data.role) ? managerId : false;
    };

    if (action === "create") {
      const email = str(body.email, 200)?.toLowerCase() ?? "";
      const displayName = str(body.display_name);
      const role = str(body.role);
      const bricks = body.bricks === undefined ? [] : strList(body.bricks);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply({ error: "Enter a valid email" }, 400);
      if (EMAIL_DOMAIN && !email.endsWith("@" + EMAIL_DOMAIN)) return reply({ error: `Email must end with @${EMAIL_DOMAIN}` }, 400);
      if (!displayName) return reply({ error: "Name is required" }, 400);
      if (!role || !ROLES.includes(role)) return reply({ error: "Invalid role" }, 400);
      if (!bricks) return reply({ error: "Invalid bricks list" }, 400);
      const managerId = await checkManager(body.manager_id);
      if (managerId === false) return reply({ error: "Choose an active manager" }, 400);

      const temp = tempPassword();
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: temp,
        email_confirm: true,
        user_metadata: { must_change_password: true, full_name: displayName },
      });
      if (error || !data?.user) {
        const exists = /already|registered|exists/i.test(error?.message ?? "");
        return reply({ error: exists ? "This email already has an account" : error?.message ?? "Could not create the account" }, exists ? 409 : 500);
      }
      const userId = data.user.id;

      const { error: insErr } = await admin.from("lx_staff").insert({
        user_id: userId,
        company_id: companyId,
        email,
        display_name: displayName,
        role,
        manager_id: managerId,
        line: body.line ? str(body.line) : null,
        district: body.district ? str(body.district) : null,
        bricks,
        created_by: caller.user.id,
      });
      if (insErr) {
        await admin.auth.admin.deleteUser(userId); // undo the half-created account
        return reply({ error: insErr.message }, 500);
      }
      return reply({ ok: true, user_id: userId, temp_password: temp });
    }

    if (action === "update") {
      const userId = str(body.user_id, 64);
      if (!userId || !UUID.test(userId)) return reply({ error: "user_id is required" }, 400);
      if (!(await inMyCompany(userId))) return reply({ error: "User not found" }, 404);
      const patch: Record<string, unknown> = {};
      if (body.display_name !== undefined) {
        const v = str(body.display_name);
        if (!v) return reply({ error: "Invalid name" }, 400);
        patch.display_name = v;
      }
      if (body.role !== undefined) {
        const v = str(body.role);
        if (!v || !ROLES.includes(v)) return reply({ error: "Invalid role" }, 400);
        patch.role = v;
      }
      if (body.manager_id !== undefined) {
        const m = await checkManager(body.manager_id, userId);
        if (m === false) return reply({ error: "Choose an active manager (not the person themselves)" }, 400);
        patch.manager_id = m;
      }
      if (body.line !== undefined) patch.line = body.line ? str(body.line) : null;
      if (body.district !== undefined) patch.district = body.district ? str(body.district) : null;
      if (body.bricks !== undefined) {
        const v = strList(body.bricks);
        if (!v) return reply({ error: "Invalid bricks list" }, 400);
        patch.bricks = v;
      }
      if (body.active !== undefined) patch.active = body.active === true;
      if (Object.keys(patch).length === 0) return reply({ error: "Nothing to update" }, 400);

      const { data, error } = await admin.from("lx_staff").update(patch).eq("user_id", userId).eq("company_id", companyId).select("user_id");
      if (error) return reply({ error: error.message }, error.message.includes("last active Admin") ? 409 : 500);
      if (!data || data.length === 0) return reply({ error: "User not found" }, 404);
      return reply({ ok: true });
    }

    if (action === "reset_password") {
      const userId = str(body.user_id, 64);
      if (!userId || !UUID.test(userId)) return reply({ error: "user_id is required" }, 400);
      // The sign-in pool may be shared with other apps: only this company's staff can be reset here.
      if (!(await inMyCompany(userId))) return reply({ error: "User not found" }, 404);
      const { data: target, error: getErr } = await admin.auth.admin.getUserById(userId);
      if (getErr || !target?.user) return reply({ error: "User not found" }, 404);
      const temp = tempPassword();
      const { error } = await admin.auth.admin.updateUserById(userId, {
        password: temp,
        user_metadata: { ...target.user.user_metadata, must_change_password: true },
      });
      if (error) return reply({ error: error.message }, 500);
      return reply({ ok: true, temp_password: temp });
    }

    return reply({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("lx-staff-admin error:", e);
    return reply({ error: "Unexpected error" }, 500);
  }
});
