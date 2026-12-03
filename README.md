# PulseGym: Gym Booking System

| | |
|---|---|
| **Lecture time** | Thursday, 8:00–11:00 |
| **Group** | 67, Business Experts |
| **Team** | 11 |
| **Project** | PulseGym – gym class booking system |
| **Live site** | https://gymbooking-bis.vercel.app |

### Team

| Student ID | GitHub | My contribution |
|---|---|---|
| 24B031962 | [@melomilk](https://github.com/melomilk) | Application and development: first MVP (pages, schema, booking rules), GitHub / Vercel / Supabase deployment, README |
| 24B032210 | [@nyashkaaaa](https://github.com/nyashkaaaa) | Systems analysis and requirements: no-show status and excuse, attendance report, member progress, club presence, notification bell, kk/ru translations, technical docs, AI_USAGE.md |
| 24B031058 | [@hiwoku](https://github.com/hiwoku) | Data and database: trainer sign-up, sign-up limit, points and rewards, waitlist, reviews, trainer class requests, membership freeze, QA fixes |
| 24B031100 | [@Arnurka9](https://github.com/Arnurka9) | Architecture and security: Receptionist role and permission checks, Vitest backend tests, membership renewal, CSV export with formula-injection protection |
| 24B032005 | [@saifollla](https://github.com/saifollla) | Testing, analytics and integration: 140 manual test cases in three rounds, bug fixes T1–T19, CLAUDE.md project rules |

### Demo components (end-term)

| Component | Status | Where in the code |
|---|---|---|
| 5+ functions | ✅ Works | Book, cancel, free-place notification, NFC / manual check-in, points and rewards, class requests, membership renewal and freeze, reviews: `supabase/schema.sql`, `supabase/migration_*.sql`, `src/lib/supabaseApi.ts` |
| Multi-language (kk / en / ru) | ✅ Works (class descriptions typed by admins stay in English) | `src/lib/i18n.ts` |
| Search | ✅ Works | `src/app/search/page.tsx`, `src/lib/supabaseApi.ts` |
| Admin panel | ✅ Works | `src/app/admin/page.tsx` |

Project documents: [aim and objectives](docs/aim-and-objectives.md) · [competitor analysis](docs/competitor-analysis.md) · [SWOT](docs/swot.md) · [use-case diagram](docs/diagrams/use-case.png) · [ER diagram](docs/diagrams/er-diagram.png) · [architecture](docs/diagrams/architecture.png) · [AI usage](AI_USAGE.md)

---

## What the system does
A web application for booking group fitness classes (Yoga, Pilates, HIIT, Spinning, Zumba) across several gym branches.
Members register with a phone number, browse the schedule and book a place. The system enforces class capacity and membership rules, and records attendance through an NFC check-in.

**Course:** Basics of Information Systems, KBTU, team project.

---

## Features

**Members**
- Register and log in with phone number and password
- Browse the schedule, filter by branch, class type and day, and see places left in real time
- Book a class. A booking is rejected if the class is full, already booked, already started, or the membership is suspended or expires before the class.
- When a booking is rejected, get up to 3 other times of the same class to book instead
- My Profile: name, membership status, expiry date, upcoming bookings and history
- Cancel for free until 3 hours before the class. Later cancellations need confirmation and forfeit the booking fee.
- Missing a class without cancelling marks the booking as No-show and forfeits the fee
- My progress: classes attended, missed and attendance rate
- Search trainers, branches and own bookings
- Interface in Kazakh, English and Russian. The choice is saved on the account.

**What makes PulseGym different**
- **Pulse points** only for real visits (NFC check-in or front desk), never for just booking: +10 per class, +20 for every 4 weeks in a row, +5 for a review, −5 for a no-show (given back if excused). Levels, 8 badges and a monthly leaderboard (first name + initial only).
- **Rewards for points**: a free visit, a late-cancel pass (used automatically), extra membership days (applied at once) and gym merch. Each exchange gets a code like `PG-7K3Q2A`; the front desk hands out the prize. The admin edits the catalog.
- **Tell me when a place is free**: on a full class, press "Notify me when a place frees up". When someone cancels (or the admin adds places), every subscriber gets a notification in the bell and books the place themselves; whoever books first gets it, nobody is booked automatically. Possible until the class starts; unsubscribe any time.
- **Going with a friend**: when booked for a class, invite a friend by phone number. One place is held for the friend for 2 hours (never past the start); they accept or decline in My Profile (a new person can sign up with that number first). If nobody answers, the place is released by itself and the subscribers of that class are notified. When both are checked in, each gets +15 Pulse points.
- **Trainer class requests**: a trainer proposes a class (type, room, date and time, capacity, a note); the end time follows from the class duration. The admin approves it and it appears in the schedule at once, or rejects it with a reason. The room and the trainer are checked for conflicts when the request is sent and again on approval.
- **Verified reviews**: only members who attended (status Attended) can rate a class, 1–5 stars, within 14 days. Trainers see reviews without names; the schedule shows each trainer's rating.
- **Right now in the club**: the front desk marks when a member arrives and leaves (tab "In the club"). The home page shows the club load per branch (low / medium / high, from the branch's comfortable capacity: under 40 %, under 75 %, 75 % and more) and the members who switched on **Public profile** in My Profile. Clicking a person opens their profile: visits, classes attended, favourite class. Private members are only counted; logged-out visitors see the load but no names. A visit without "left" ends by itself after 3 hours.

**Trainers**
- See their own upcoming classes with attendee names. They can't see other trainers' classes or members' contact details.

**Admins**
- Admin panel: create, edit and delete sessions, class types, trainers, branches and rooms
- Manage members: role (Member / Trainer / Admin), membership status and expiry
- Search all bookings
- NFC check-in: record a member's arrival and mark the booking as Attended
- Manual check-in when the NFC reader fails (after the class has started)
- Attendance report: booked, came and missed per finished class, with attendance rate

---

## Tech stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend framework | **Next.js 16** (App Router) | Pages, routing, build |
| UI library | **React 19** | Components and state |
| Language | **TypeScript** | Type safety across the app |
| Styling | Plain CSS | Layout, light/dark theme, mobile layout |
| Localization | Custom dictionary (`src/lib/i18n.ts`) | Kazakh / English / Russian |
| Database | **PostgreSQL** (hosted by Supabase) | All data and business rules |
| API | **PostgREST** (built into Supabase) | Generates a REST API from tables, views and functions |
| Authentication | **Supabase Auth** | Accounts, sessions, bcrypt password hashing |
| Database client | `@supabase/supabase-js` | Frontend → Supabase calls |
| Server code | Next.js API route (`/api/register`) | Creates accounts using the secret key, which stays on the server |
| Hosting | **Vercel** (app), **Supabase Cloud** (database + auth) | Deployment |

### Architecture

```mermaid
flowchart LR
    U[Browser<br/>Next.js + React] -->|supabase-js<br/>REST + JWT| API[Supabase API<br/>PostgREST]
    U -->|login / sessions| AUTH[Supabase Auth]
    U -->|register| R[Vercel serverless<br/>/api/register]
    R -->|service key| AUTH
    API --> DB[(PostgreSQL<br/>tables · views · functions · RLS)]
    AUTH --> DB
```

There is no separate backend server. The frontend talks to Supabase directly, and the backend logic lives in PostgreSQL:
- **Tables and constraints** keep the data valid (unique bookings, capacity limits, no overlapping sessions).
- **SQL functions** carry out the business actions (`book_session`, `cancel_booking`, `check_in_booking`). Each runs as one transaction.
- **Row Level Security (RLS)** and role checks decide who can read or change what. The rules apply even if someone calls the API directly, bypassing the website.

### How a booking works

1. The member clicks **Book**.
2. The browser calls the database function `book_session(session_id)` with the member's login token.
3. The function locks the session row, then checks login, session time, membership status and expiry, duplicate booking, and capacity.
4. It inserts the booking, or returns a rejection code such as `class_full`.
5. The frontend translates the code into the selected language. On `class_full` or `already_booked` it also offers up to 3 alternative sessions.

The row lock means two members can't take the last place at the same moment.

---

## Database

9 tables in PostgreSQL:

| Table | Stores | Key rules |
|---|---|---|
| `branches` | Gym locations | Unique front-desk phone |
| `rooms` | Rooms in a branch | Max capacity > 0; room name unique per branch |
| `trainers` | Trainer profiles | Contacts visible to admins only |
| `classes` | Class types (Yoga, Pilates…) | Unique name, duration in minutes |
| `class_sessions` | Scheduled classes | End after start; capacity ≤ room size; no overlapping sessions in the same room or for the same trainer |
| `members` | Accounts and memberships | Unique phone; role Member / Trainer / Admin; preferred language |
| `bookings` | Member ↔ session (bridge table) | `UNIQUE(member_id, session_id)`; status Confirmed / Cancelled / Attended / No-show |
| `readers` | NFC readers | Linked to a branch |
| `check_in_logs` | Arrivals | One check-in per booking |

Relationships: Branch 1:M Rooms, Branch 1:M Sessions, Class 1:M Sessions, Trainer 1:M Sessions, Member M:N Session (through Bookings), Booking 1:0..1 Check-in.

**Views** give each role the data it may see:

| View | Shows |
|---|---|
| `v_sessions` | Public schedule with places taken (no personal data) |
| `v_me` | The logged-in member's own record and membership status |
| `v_bookings` | Own bookings for members, all bookings for admins |
| `v_trainer_roster` | A trainer's own classes with attendee names |

**Membership status:** only `Active` / `Suspended` are stored. `Expired` is calculated from `membership_expiry`, so it can never go out of date.

---

## Security

- Passwords are stored by Supabase Auth as **bcrypt** hashes, never in plain text.
- Every table has **Row Level Security** turned on. Members can change data only through the booking functions. Catalog tables (sessions, trainers, branches…) can be changed only by admins.
- Admin and trainer pages redirect other roles to the main page, and the database blocks their data access as well.
- The Supabase **secret key** is used only in the server-side `/api/register` route and is never sent to the browser.
- Admins can't remove their own Admin role, so the system can't be left without an admin by accident.

---

## Project structure

```
src/
  app/
    page.tsx              Schedule and booking
    login/                Log in and registration
    profile/              My Profile, cancellations
    search/               Search
    trainer/              Trainer's classes
    admin/                Admin panel
    api/register/         Server-side registration
  components/             Header, dialogs, admin table editor, auth and language state
  lib/
    supabaseApi.ts        All calls to Supabase
    demoApi.ts            Same logic in the browser (demo mode, no database)
    i18n.ts               Kazakh / English / Russian texts
    types.ts, validate.ts, format.ts
seed/
  seed.sql                Demo data: branches, rooms, trainers, classes and 7 days of sessions
docs/
  aim-and-objectives.md, competitor-analysis.md, swot.md
  diagrams/               use-case.png, er-diagram.png, architecture.png
  API.md, ARCHITECTURE.md, DATABASE.md
supabase/
  schema.sql              Tables, constraints, views, functions, security rules
  migration_trainer_signup.sql  Trainer applications, certificate storage, approve / reject
  migration_signup_rate_limit.sql  Limit on new accounts per minute (default 150)
  migration_receptionist.sql  Receptionist role for a database made from an older schema.sql
  migration_booking_rules.sql  Staff can't book, no overlapping bookings, check-in opens 30 min before start
  migration_session_cancel.sql  Admin can cancel a class; a booked class can't be moved to another time or room
  migration_excuse_no_show.sql  Excuse a no-show for a valid reason (PDF medical note for illness), fee returned
  migration_application_edit.sql  Applicant can correct a trainer application while it is still under review
  migration_points_rewards.sql  Pulse points, rewards catalog, redemptions, late-cancel pass
  migration_waitlist.sql  Waitlist table and triggers (behaviour replaced by migration_free_place_notify.sql)
  migration_reviews.sql   Reviews of attended classes, trainer ratings (after points_rewards)
  migration_session_requests.sql  Trainers propose classes, the admin approves them into the schedule
  migration_club_presence.sql  Club visits (arrived / left), club load, public profiles
  migration_buddy_invite.sql  "Going with a friend": held places for invited friends, +15 bonus (after points_rewards and waitlist)
  migration_buddy_invite_rollback.sql  Undo of the above (restores the previous functions)
  migration_trainer_requests_fix.sql  Class requests: 6 hours ahead, overlapping requests allowed, rejected ones can be reviewed again
  migration_free_place_notify.sql  "Tell me when a place is free" instead of automatic booking from the waitlist
```

---

## Running locally

Requirements: Node.js 20 or newer.

```bash
git clone https://github.com/melomilk/gymbooking_bis.git
cd gymbooking_bis
npm ci
npm run dev        # http://localhost:3000
npm test           # automated tests (Vitest)
```

Without environment variables, the app runs in **demo mode**: data is kept in the browser and these demo accounts are available:
- Admin `+7 700 000 0001` / `admin123`
- Trainer `+7 700 000 0002` / `trainer123`
- Receptionist `+7 700 000 0003` / `reception123`
- Member `+7 700 000 0004` / `member123`

### Connecting Supabase

1. Create a Supabase project. In the **SQL Editor**, run `supabase/schema.sql`, then `seed/seed.sql`,
   then `supabase/migration_trainer_signup.sql`, `supabase/migration_signup_rate_limit.sql`
   and `supabase/migration_excuse_no_show.sql`, then `supabase/migration_points_rewards.sql`,
   `supabase/migration_waitlist.sql` and `supabase/migration_reviews.sql` (in this order), then
   `supabase/migration_session_requests.sql`, `supabase/migration_club_presence.sql`,
   `supabase/migration_membership_renewal.sql`, `supabase/migration_buddy_invite.sql`,
   `supabase/migration_admin_analytics.sql`, `supabase/migration_membership_freeze.sql`,
   `supabase/migration_trainer_requests_fix.sql` and `supabase/migration_free_place_notify.sql` (last).
2. Create `.env.local` (see `.env.example`):

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<publishable / anon key>
   SUPABASE_SERVICE_ROLE_KEY=<secret / service_role key>
   ```
3. Register in the app, then make yourself admin in the SQL Editor:

   ```sql
   update public.members set role = 'Admin' where phone_number = '+77011234567';
   ```
   After that, assign roles in **Admin panel → Members**.

### Trainer sign-up

On the registration page a person chooses **Member** or **Trainer**. A trainer also gives an email,
specialization, years of experience, an optional bio and 1–5 certificates (PDF/JPG/PNG, up to 5 MB each).

- The account is created as a normal **Member**; the certificates go to the private Storage bucket
  `trainer-certificates` and an application with status *Pending* is saved.
- The applicant can use the site as a client meanwhile and sees the status in **My Profile**.
- An admin opens **Admin panel → Trainer applications**, opens the certificates (5-minute links),
  and approves or rejects with a reason. Approve creates the trainer profile and switches the role to
  **Trainer**; after a rejection the person can apply again from the profile.
- A user can never make themselves a Trainer: the role only changes inside the admin-only
  `review_trainer_application` function.

### Sign-up limit and phone confirmation

- **Limit:** at most 150 new accounts per rolling minute for the whole site. Above that the form shows
  "try again in N s". Enforced by a trigger on `auth.users`, so it can't be bypassed by calling Supabase
  directly. Change it in the SQL Editor: `update public.signup_rate_limit set max_per_minute = 300;`
  (`enabled = false` turns it off). Without the migration, registration works as before, unlimited.
- **Phone confirmation (imitation):** after registering, `/verify` "sends" an SMS (a few seconds),
  accepts any 6 digits and continues to the usual page. No SMS is sent and nothing is stored;
  a real version would need an SMS provider (e.g. Supabase phone auth).

### Deploying

The project is deployed on **Vercel**, connected to this GitHub repository. Every push to `main` deploys automatically. The three environment variables above are set in Vercel → Settings → Environment Variables.

---

## Limitations (MVP)

- No online payments. A late cancellation is recorded as `fee_forfeited` for future billing.
- No SMS verification or password reset.
- NFC check-in is simulated from the admin panel; no hardware integration yet.
- Class descriptions and branch names are shown as entered and aren't translated.
- New members receive a 30-day membership by default.

---

## Team

Team 11, group 67 "Business Experts", KBTU. Members and contributions: see the table at the top of this file.
