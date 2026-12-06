import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Toaster, toast } from "sonner";
import {
  BarChart3,
  Briefcase,
  LifeBuoy,
  CalendarDays,
  LogOut,
  MapPin,
  Building2,
  Megaphone,
  Menu,
  Package,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Stethoscope,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import logo from "@/assets/larenex-logo.png";
import { isSupabaseConfigured } from "@/lib/supabase";
import { staffAuthService, type StaffUser } from "@/lib/staff-auth.service";
import { can, type Capability } from "@/lib/permissions";
import { customerService, setupService } from "@/lib/crm.service";
import type { Brick, Customer, Product, StaffLite } from "@/lib/crm.types";
import { CorporateLoginScreen, ForcePasswordChangeScreen } from "@/components/auth/CorporateLoginScreen";
import { AppSidebar, type SidebarItem } from "@/components/crm/AppSidebar";
import { OverviewTab } from "@/components/crm/OverviewTab";
import { CustomersTab } from "@/components/crm/CustomersTab";
import { WeeklyPlanTab } from "@/components/crm/WeeklyPlanTab";
import { VisitsTab } from "@/components/crm/VisitsTab";
import { AttendanceTab } from "@/components/crm/AttendanceTab";
import { SamplesTab } from "@/components/crm/SamplesTab";
import { ActivitiesTab } from "@/components/crm/ActivitiesTab";
import { AdminUsersTab } from "@/components/crm/AdminUsersTab";
import { SetupTab } from "@/components/crm/SetupTab";
import { CompaniesTab } from "@/components/crm/CompaniesTab";
import { VisitWidget } from "@/components/crm/VisitWidget";

type TabId = "overview" | "customers" | "plan" | "visits" | "attendance" | "activities" | "samples" | "users" | "setup" | "companies";

interface TabDef {
  id: TabId;
  cap: Capability;
  group: string;
  icon: SidebarItem["icon"];
  label: (u: StaffUser) => string;
  hint: (u: StaffUser) => string;
  /** only for the platform admin (the Larenex owner) */
  platform?: true;
}

const TABS: TabDef[] = [
  { id: "overview", cap: "view_overview", group: "Dashboard", icon: BarChart3, label: () => "Overview", hint: () => "Visits, coverage, plan done" },
  { id: "customers", cap: "view_customers", group: "Field work", icon: Users, label: () => "Customers", hint: () => "Doctors, pharmacies, hospitals" },
  {
    id: "plan",
    cap: "view_weekly_plans",
    group: "Field work",
    icon: CalendarDays,
    label: (u) => (u.role === "Medical Rep" ? "My Weekly Plan" : "Weekly Plans"),
    hint: (u) => (u.role === "Medical Rep" ? "Who you will visit this week" : "Approve and follow reps' plans"),
  },
  { id: "visits", cap: "view_visits", group: "Field work", icon: Stethoscope, label: () => "Visits", hint: () => "Call reports with GPS" },
  { id: "activities", cap: "view_activities", group: "Field work", icon: Megaphone, label: () => "Activities", hint: () => "Round tables, medical days…" },
  { id: "samples", cap: "view_samples", group: "Field work", icon: Package, label: (u) => (u.role === "Medical Rep" ? "My Samples" : "Samples"), hint: () => "Samples in hand" },
  { id: "attendance", cap: "view_attendance", group: "Team", icon: MapPin, label: () => "Field Days", hint: () => "First in, last out, GPS flags" },
  { id: "users", cap: "manage_staff", group: "Administration", icon: ShieldCheck, label: () => "Users & Hierarchy", hint: () => "Accounts, managers, bricks" },
  { id: "setup", cap: "manage_setup", group: "Administration", icon: Settings2, label: () => "Setup", hint: () => "Company, products, bricks" },
  { id: "companies", cap: "manage_staff", platform: true, group: "Larenex", icon: Building2, label: () => "Companies", hint: () => "Companies using Larenex" },
];

/** Capabilities an Admin has only when the company turns on "Admin does field work". */
const FIELD_CAPS: Capability[] = ["make_visits", "write_weekly_plan", "hold_samples"];

const SIDEBAR_KEY = "larenex.sidebarHidden";
const SPACE_KEY = "larenex.space";
const TAB_KEY = "larenex.activeTab";

export function App() {
  const [user, setUser] = useState<StaffUser | null>(staffAuthService.getCurrentUser());
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void staffAuthService.whenReady().then(() => {
      if (!alive) return;
      setUser(staffAuthService.getCurrentUser());
      setAuthReady(true);
    });
    const off = staffAuthService.subscribe(setUser);
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (!isSupabaseConfigured) return <NotConfigured />;
  if (!authReady) return <div className="min-h-screen flex items-center justify-center text-xs text-muted-foreground">Loading…</div>;

  if (!user) {
    return (
      <>
        <CorporateLoginScreen onSuccess={setUser} />
        <Toaster position="bottom-right" richColors />
      </>
    );
  }
  if (user.mustChangePassword) {
    return (
      <>
        <ForcePasswordChangeScreen user={user} onDone={() => setUser(staffAuthService.getCurrentUser())} onSignOut={() => void staffAuthService.signOut()} />
        <Toaster position="bottom-right" richColors />
      </>
    );
  }
  // remount on company change (support mode) so every screen reloads that company's data
  return <Workspace key={user.companyId} user={user} />;
}

function Workspace({ user }: { user: StaffUser }) {
  const role = user.role;
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [bricks, setBricks] = useState<Brick[]>([]);
  const [staff, setStaff] = useState<StaffLite[]>([]);
  const [companyName, setCompanyName] = useState("Larenex CRM");
  const [adminFieldWork, setAdminFieldWork] = useState(false);
  // the platform admin (Larenex owner) switches between the platform (Companies) and their own company
  const [space, setSpaceState] = useState<"platform" | "company">(() => {
    try {
      return localStorage.getItem(SPACE_KEY) === "company" ? "company" : "platform";
    } catch {
      return "platform";
    }
  });
  const inPlatform = user.isPlatformAdmin && space === "platform";
  const setSpace = (s: "platform" | "company") => {
    setSpaceState(s);
    try {
      localStorage.setItem(SPACE_KEY, s);
    } catch {
      /* ignore */
    }
  };
  const canDo = useCallback(
    (cap: Capability) =>
      can(role, cap) && !(user.support && FIELD_CAPS.includes(cap)) && (role !== "Admin" || adminFieldWork || !FIELD_CAPS.includes(cap)),
    [role, adminFieldWork, user.support],
  );
  const [loading, setLoading] = useState(true);
  const [visitTick, setVisitTick] = useState(0);
  const [navOpen, setNavOpen] = useState(false);
  const [sideHidden, setSideHidden] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });

  const tabs = useMemo(() => TABS.filter((t) => (inPlatform ? !!t.platform : !t.platform && canDo(t.cap))), [inPlatform, canDo]);
  const [tab, setTab] = useState<TabId>(() => {
    try {
      // deep link: ?tab=visits
      return ((new URLSearchParams(window.location.search).get("tab") || localStorage.getItem(TAB_KEY)) as TabId) || "overview";
    } catch {
      return "overview";
    }
  });
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, p, b, s, co] = await Promise.all([
        customerService.list(),
        setupService.products(),
        setupService.bricks(),
        setupService.staff(),
        setupService.company(user.companyId),
      ]);
      setCustomers(c);
      setProducts(p);
      setBricks(b);
      setStaff(s);
      if (co) {
        setCompanyName(co.name);
        setAdminFieldWork(co.admin_field_work);
      }
    } catch (e: any) {
      toast.error(e?.message || "Could not load data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // platform admin: open a company (support mode for a client company, plain view for their own)
  const openCompany = async (companyId: string) => {
    if (companyId === user.homeCompanyId) {
      if (user.support) await setupService.supportExit();
    } else {
      await setupService.supportEnter(companyId);
    }
    try {
      localStorage.setItem(SPACE_KEY, "company");
      localStorage.setItem(TAB_KEY, "overview");
    } catch {
      /* ignore */
    }
    if (companyId === user.homeCompanyId && !user.support) setSpace("company");
    else await staffAuthService.refresh();
  };
  const exitSupport = async () => {
    try {
      await setupService.supportExit();
      try {
        localStorage.setItem(SPACE_KEY, "platform");
      } catch {
        /* ignore */
      }
      await staffAuthService.refresh();
    } catch (e: any) {
      toast.error(e?.message || "Could not leave support mode");
    }
  };

  const selectTab = (id: string) => {
    setTab(id as TabId);
    try {
      localStorage.setItem(TAB_KEY, id);
    } catch {
      /* ignore */
    }
  };

  const toggleNav = () => {
    if (window.matchMedia("(min-width: 768px)").matches) {
      setSideHidden((v) => {
        try {
          localStorage.setItem(SIDEBAR_KEY, v ? "0" : "1");
        } catch {
          /* ignore */
        }
        return !v;
      });
    } else setNavOpen(true);
  };

  // bricks the person may add customers / plan in: a rep's own; a manager's team; Admin: all
  const workBricks = role === "Admin" ? bricks.map((b) => b.name) : user.assignedBricks;
  const navItems: SidebarItem[] = tabs.map((t) => ({
    id: t.id,
    label: t.label(user),
    hint: t.hint(user),
    icon: t.icon,
    group: t.group,
    count: t.id === "customers" ? customers.filter((c) => c.active).length : undefined,
  }));
  const active = navItems.find((i) => i.id === activeTab);
  const initials = user.displayName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans" dir="ltr">
      <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur-md px-3 sm:px-6 py-2" style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={toggleNav}
              className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-card hover:bg-muted cursor-pointer"
              aria-label="Open or close the menu"
            >
              <Menu className="size-5" />
            </button>
            <img src={logo} alt="Larenex CRM" className="h-9 sm:h-10 w-auto object-contain" />
            {user.isPlatformAdmin ? (
              <div className="flex shrink-0 rounded-lg border p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setSpace("platform")}
                  className={`flex items-center gap-1 rounded-md px-2 py-1.5 cursor-pointer ${inPlatform ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                  title="Larenex platform: companies"
                >
                  <Building2 className="size-3.5" />
                  <span className="hidden sm:inline">Platform</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSpace("company")}
                  className={`flex items-center gap-1 rounded-md px-2 py-1.5 cursor-pointer ${!inPlatform ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                  title={companyName}
                >
                  <Briefcase className="size-3.5" />
                  <span className="hidden sm:inline max-w-36 truncate">{companyName && companyName !== "Larenex CRM" ? companyName : "My company"}</span>
                </button>
              </div>
            ) : (
              companyName &&
              companyName !== "Larenex CRM" && <div className="hidden sm:block border-l pl-3 text-xs font-bold text-muted-foreground truncate">{companyName}</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!inPlatform && canDo("make_visits") && (
              <VisitWidget
                userId={user.id}
                isRep={canDo("write_weekly_plan")}
                customers={customers}
                products={products}
                staff={staff}
                managerId={user.managerId}
                onChanged={() => setVisitTick((t) => t + 1)}
              />
            )}
            <div className="flex items-center gap-1.5 bg-muted/40 pl-2 pr-1 py-0.5 rounded-full border">
              <div className="size-6 rounded-full bg-primary text-primary-foreground font-black text-[10px] flex items-center justify-center">{initials}</div>
              <div className="hidden lg:block text-left">
                <span className="font-bold block text-[11px] leading-tight">{user.displayName}</span>
                <span className="text-[9px] text-muted-foreground block">{role}</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void staffAuthService.signOut()}
                className="size-7 p-0 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                title="Sign out"
              >
                <LogOut className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </header>

      {user.support && (
        <div className="sticky z-20 flex flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:px-6" style={{ top: 57 }}>
          <LifeBuoy className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <b>Support mode: {user.support.companyName}.</b> You are acting as this company&apos;s Admin. This entry is logged and its Admins can see it. Field work is off.
          </span>
          <Button size="sm" variant="outline" className="h-7 border-amber-400 bg-white text-xs font-bold" onClick={() => void exitSupport()}>
            Exit support
          </Button>
        </div>
      )}
      <div className="flex flex-1 w-full min-w-0">
        <AppSidebar items={navItems} activeId={activeTab} onSelect={selectTab} mobileOpen={navOpen} onMobileClose={() => setNavOpen(false)} hidden={sideHidden} />
        <main className="flex-1 min-w-0 max-w-7xl w-full mx-auto p-3.5 sm:p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2 border-b pb-2">
            <div className="min-w-0">
              {active?.group && <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{active.group}</div>}
              <h2 className="text-base sm:text-lg font-black tracking-tight leading-tight">{active?.label ?? ""}</h2>
            </div>
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="text-xs font-semibold gap-1.5 h-8">
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          </div>

          {!activeTab && <div className="py-16 text-center text-sm text-muted-foreground">Your role has no screens yet. Contact your Admin.</div>}
          {activeTab === "overview" && <OverviewTab key={visitTick} customers={customers} products={products} staff={staff} />}
          {activeTab === "customers" && (
            <CustomersTab customers={customers} products={products} bricks={workBricks} canEdit={can(role, "edit_customers")} canResetLocation={role === "Admin"} onGoSetup={() => selectTab("setup")} onChanged={() => void load()} />
          )}
          {activeTab === "plan" && <WeeklyPlanTab key={`${visitTick}-${adminFieldWork}`} role={role} userId={user.id} customers={customers} bricks={workBricks} canWrite={canDo("write_weekly_plan")} />}
          {activeTab === "visits" && <VisitsTab customers={customers} products={products} staff={staff} refreshKey={visitTick} />}
          {activeTab === "attendance" && <AttendanceTab customers={customers} staff={staff} />}
          {activeTab === "activities" && (
            <ActivitiesTab
              userId={user.id}
              userName={user.displayName}
              canRequest={canDo("request_activities") && !user.support}
              canApprove={can(role, "approve_activities")}
              bricks={workBricks}
              customers={customers}
              products={products}
              isAdmin={role === "Admin"}
              onGoSetup={() => selectTab("setup")}
            />
          )}
          {activeTab === "samples" && <SamplesTab userId={user.id} canManage={can(role, "manage_samples")} products={products} staff={staff} customers={customers} adminFieldWork={adminFieldWork} />}
          {activeTab === "users" && <AdminUsersTab currentUserId={user.id} bricks={bricks} />}
          {activeTab === "companies" && <CompaniesTab currentCompanyId={user.homeCompanyId} supportCompanyId={user.support?.companyId} onOpen={openCompany} />}
          {activeTab === "setup" && <SetupTab companyId={user.companyId} bricks={bricks} products={products} companyName={companyName} adminFieldWork={adminFieldWork} onChanged={() => void load()} />}
        </main>
      </div>
      <Toaster position="bottom-right" richColors />
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md space-y-4 rounded-2xl border bg-card p-6 text-center shadow-sm">
        <img src={logo} alt="Larenex CRM" className="mx-auto h-20 w-auto" />
        <h1 className="text-lg font-black">Connect Larenex to its database</h1>
        <p className="text-xs text-muted-foreground">
          Create a Supabase project, run the migration in <code>supabase/migrations</code>, then copy <code>.env.example</code> to <code>.env.local</code> and set{" "}
          <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>. See README.md.
        </p>
      </div>
    </div>
  );
}
