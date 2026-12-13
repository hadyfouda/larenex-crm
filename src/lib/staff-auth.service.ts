/**
 * Staff authentication (Supabase Auth) for Larenex CRM.
 *
 * - Sign-in uses email + password (Supabase Auth).
 * - Access exists ONLY if the person has an active row in public.lx_staff,
 *   which is created and edited by an Admin (via the lx-staff-admin Edge Function).
 * - Roles / bricks can never be chosen by the user themselves.
 */
import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { isStaffRole, type StaffRole } from "./permissions";

export interface StaffUser {
  id: string;
  email: string;
  displayName: string;
  role: StaffRole;
  line?: string;
  district?: string;
  managerId?: string;
  /** Own bricks for a rep; for a manager, the bricks of everyone in their team. */
  assignedBricks: string[];
  /** True for accounts created by an Admin with a temporary password. */
  mustChangePassword: boolean;
  /** The company this person works for (every row they see belongs to it). */
  companyId: string;
  /** Can add and disable companies (the Larenex owner). */
  isPlatformAdmin: boolean;
  /** The company of the person's own staff row (differs from companyId in support mode). */
  homeCompanyId: string;
  /** Set while the platform admin has a client company open as support (acting as its Admin). */
  support?: { companyId: string; companyName: string; startedAt: string };
}

export interface StaffRow {
  user_id: string;
  email: string;
  display_name: string;
  role: StaffRole;
  line: string | null;
  district: string | null;
  manager_id: string | null;
  bricks: string[];
  active: boolean;
  created_at: string;
}

type Listener = (user: StaffUser | null) => void;

export const MIN_PASSWORD_LENGTH = 8;

class StaffAuthService {
  private user: StaffUser | null = null;
  private listeners = new Set<Listener>();
  private readyPromise: Promise<void>;

  constructor() {
    this.readyPromise = this.init();
  }

  private async init(): Promise<void> {
    if (!supabase) return;
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        const profile = await this.loadProfile(data.session.user);
        if (profile) {
          this.user = profile;
        } else {
          // Signed in to Supabase but not registered in the program: no access
          await supabase.auth.signOut();
        }
      }
    } catch (err) {
      console.warn("[StaffAuth] session restore failed:", err);
    }

    supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        this.setUser(null);
      }
      // Never await supabase calls inside this callback (can deadlock the client)
      if (event === "USER_UPDATED") {
        setTimeout(() => void this.refresh(), 0);
      }
    });
  }

  private async loadProfile(authUser: User): Promise<StaffUser | null> {
    if (!supabase) return null;
    // the four reads are independent (read-only, keyed on the signed-in user), so they run together;
    // each result is used exactly as before, and a result that does not apply is ignored
    const [me, pa, sc, sb] = await Promise.all([
      // own row through an rpc: in support mode lx_staff only shows the supported company's staff
      supabase.rpc("lx_me"),
      supabase.rpc("lx_is_platform_admin"),
      supabase.rpc("lx_support_current"),
      supabase.rpc("lx_scope_bricks"),
    ]);
    const { data: rows, error } = me;
    const data = (Array.isArray(rows) ? rows[0] : rows) as
      | { display_name: string; role: string; line: string | null; district: string | null; bricks: string[]; active: boolean; manager_id: string | null; company_id: string }
      | undefined;
    if (error || !data || !data.active || !isStaffRole(data.role)) return null;
    const { data: platform } = pa;
    let support: StaffUser["support"];
    if (platform === true) {
      const { data: s } = sc;
      const row = Array.isArray(s) ? s[0] : null;
      if (row?.company_id) support = { companyId: row.company_id, companyName: row.company_name, startedAt: row.started_at };
    }
    const role: StaffRole = support ? "Admin" : data.role;
    let bricks: string[] = Array.isArray(data.bricks) ? data.bricks : [];
    if (role !== "Medical Rep") {
      // a manager works in the bricks of their whole team
      const { data: b } = sb;
      bricks = Array.isArray(b) ? (b as string[]) : bricks;
    }
    return {
      id: authUser.id,
      companyId: support?.companyId ?? data.company_id,
      homeCompanyId: data.company_id,
      support,
      isPlatformAdmin: platform === true,
      email: (authUser.email || "").toLowerCase(),
      displayName: data.display_name,
      role,
      line: data.line || undefined,
      district: data.district || undefined,
      managerId: support ? undefined : data.manager_id || undefined,
      assignedBricks: bricks,
      mustChangePassword: authUser.user_metadata?.must_change_password === true,
    };
  }

  private setUser(user: StaffUser | null) {
    this.user = user;
    this.listeners.forEach((l) => l(user));
  }

  /** Resolves once the stored session (if any) has been checked. */
  public whenReady(): Promise<void> {
    return this.readyPromise;
  }

  public getCurrentUser(): StaffUser | null {
    return this.user;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Re-reads role / scope from the database (after an Admin changed them). */
  public async refresh(): Promise<StaffUser | null> {
    if (!supabase) return this.user;
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      this.setUser(null);
      return null;
    }
    const profile = await this.loadProfile(data.user);
    if (!profile) {
      await supabase.auth.signOut();
      this.setUser(null);
      return null;
    }
    this.setUser(profile);
    return profile;
  }

  public async signIn(email: string, password: string): Promise<StaffUser> {
    if (!supabase) throw new Error("Larenex is not connected to its database yet. Please contact your Admin.");
    const clean = email.trim().toLowerCase();
    const { data, error } = await supabase.auth.signInWithPassword({ email: clean, password });
    if (error || !data.user) {
      throw new Error("Email or password is incorrect.");
    }
    const profile = await this.loadProfile(data.user);
    if (!profile) {
      await supabase.auth.signOut();
      throw new Error("Your account is not registered in Larenex CRM, or your account or company was deactivated. Please contact your Admin.");
    }
    this.setUser(profile);
    return profile;
  }

  public async changePassword(newPassword: string): Promise<void> {
    if (!supabase) throw new Error("The service is not available right now.");
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
    }
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
      data: { must_change_password: false },
    });
    if (error) throw new Error(error.message || "Could not change the password.");
    if (this.user) this.setUser({ ...this.user, mustChangePassword: false });
  }

  public async signOut(): Promise<void> {
    this.setUser(null);
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn("[StaffAuth] sign out warning:", err);
      }
    }
  }
}

export const staffAuthService = new StaffAuthService();
