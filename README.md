# Larenex CRM

Field force CRM for pharmaceutical companies: medical reps, managers and the hierarchy between them,
customers (doctors, pharmacies, hospitals), weekly plans, GPS visits with call reports, samples and field activities.

One installation serves many companies. Every row belongs to a company, and Row Level Security
keeps each company's staff, customers, plans and visits invisible to every other company.

Built with React 19, Vite, Tailwind, Supabase (Auth, Postgres with Row Level Security, Edge Functions) and Capacitor for Android.

## Companies

- The **platform admin** (the Larenex owner, listed in `lx_platform_admins`) sees a **Companies** screen:
  add a company with its first Admin (a temporary password is shown once), and disable or enable a company.
  The platform admin sees only the list and counts, never another company's data.
- A disabled company's staff can no longer sign in or read anything.
- Each company's Admin manages only their own company: users, hierarchy, bricks, products and the company name.

## Roles

| Role | What they do |
| --- | --- |
| Admin | Users and hierarchy, products, bricks, samples, company settings. Sees everything in their company. |
| Medical Rep | Customers in their bricks, weekly plan, GPS visits with call reports, samples in hand, activity requests. |
| District Manager | Approves reps' plans and activities, sees team visits and field days, can join double visits. |
| Line Sales Manager | Leads District Managers and their teams (everyone below them). |
| Product Manager | Company-wide visits and product / competitor feedback. Read-only. |
| Business Unit | Company-wide KPIs, plans and field days. Read-only. |

Each person has a manager (`lx_staff.manager_id`). A manager sees everyone below them, at any depth.
Reps have bricks; a manager works in the bricks of their whole team.

## Screens

- **Overview**: visits this month, coverage against each customer's monthly target, class A coverage, plan done this week, products discussed, team table.
- **Customers**: doctors / pharmacies / hospitals with class A/B/C and visits-per-month target, coverage this month, last visits, Excel export.
- **Weekly Plan**: the rep plans customers per day and sends it to their manager, who approves or returns it. Visits are matched to the plan (plan vs. actual).
- **Visits**: GPS check-in at the customer, then check-out with outcome, products discussed (ours and competitors), samples given, feedback and next step. The first visit with good GPS (±100 m or better) saves the customer's location; every later visit records its distance from it (only an Admin can clear a saved location). Flags: no GPS, more than 300 m from the saved location, not checked out, under 3 minutes.
- **Field Days**: per person per day, first check-in, last check-out, number of visits, time in visits, GPS flags.
- **Activities**: round tables, medical days, pharmacy days, conferences, lectures. Rep requests, manager approves, outcome is reported.
- **Samples**: Admin issues samples to reps; reps hand them out at the end of a visit; balance per rep and product.
- **Users & Hierarchy**, **Setup** (company name, products, bricks with Excel import).
- **Companies** (platform admin only).

## Set up

1. Create a new Supabase project for Larenex.
2. Run `supabase/migrations/20261206000000_larenex_init.sql` (Supabase SQL editor, or `supabase db push`).
3. Deploy the staff admin function: `supabase functions deploy lx-staff-admin`.
   Optional secrets: `ALLOWED_ORIGINS` (comma separated site URLs), `ALLOWED_EMAIL_DOMAIN` (e.g. `company.com`).
4. Create your own company and make yourself platform admin: add a user in Supabase Dashboard →
   Authentication → Users, then run:
   ```sql
   with c as (insert into public.lx_companies (name) values ('Your Company') returning id)
   insert into public.lx_staff (user_id, company_id, email, display_name, role)
   select u.id, c.id, u.email, 'Your Name', 'Admin' from auth.users u, c where u.email = 'you@company.com';
   insert into public.lx_platform_admins (user_id) select id from auth.users where email = 'you@company.com';
   ```
   Every other company is then added from the **Companies** screen.
5. Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
6. Run it:
   ```bash
   npm install
   npm run dev
   ```
7. Sign in, then in **Setup** add bricks and products, and in **Users & Hierarchy** add managers first, then reps.

## Android

```bash
npx cap add android   # first time only
npm run cap:sync
npm run cap:open      # build the APK from Android Studio
```

The app asks for location permission for GPS visits.

## Deploy (GitHub Pages)

`.github/workflows/deploy.yml` builds and publishes on every push to `main`
(if the folder is missing, copy `setup/github-pages-deploy.yml` to `.github/workflows/deploy.yml`).
Set repository variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, and choose **GitHub Actions** as the Pages source.

### Platform vs. company view

After signing in, the platform admin chooses **Larenex Platform** (Companies only) or their own demo company. The choice lasts for the browser session; the **Switch** button in the header brings the chooser back.

### Admin does field work

Setup has an **Admin does field work** switch (off by default, `lx_companies.admin_field_work`). When it is on, Admins also get My plan, Start visit and samples in hand, so a company can start before it has reps. When it is off, Admins only follow the team.

### Support access

From **Companies** the platform admin can **Open as support** any client company. For up to 8 hours (or until **Exit support**) they act as that company's Admin: `lx_company()` returns that company and `lx_role()` returns `Admin`. Field work (plans, visits, activity requests) is blocked in support mode. Every entry is logged in `lx_support_sessions` and shown to the company's Admins in Setup ("Larenex support access").

