# AI Usage

This file lists the AI tools our team used to build PulseGym, what we used them for, and what we checked or changed ourselves.
Members are listed by student ID and GitHub username.

## Tools we used

| Tool | Used by | Main use |
|---|---|---|
| Claude (Anthropic) | 24B031962, 24B032210, 24B031058, 24B032005 | First version of the code, SQL migrations, features, explanations of errors, translations, report drafts |
| Claude Sonnet 5.5 (browser) | 24B031100 | Vitest setup and starter backend tests |
| Gemini Argon (browser) | 24B031100 | Receptionist page and permission checks |
| Gemini Neon (Antigravity) | 24B031100 | Membership renewal modal, admin analytics, CSV export |

`CLAUDE.md` in the root of the repository holds the project rules we gave Claude (architecture, where business rules live, "keep it simple").

## What each member used AI for

### 24B031962 (melomilk) — application and development, deployment

| Task | What AI gave | What we checked or changed |
|---|---|---|
| Writing the code | Pages, database schema and business rules generated from our Task 09 design and practice 10 requirements | Gave AI both documents and asked it to correct the mistakes in the Task 09 design, not copy them; checked that every requirement was covered |
| Testing | Ran the rules on a test database and clicked through the site in a test browser | Tested the site myself, locally and then live, with real accounts made by teammates |
| Deployment | Steps for GitHub, Vercel and Supabase | Did every step myself; fixed own mistakes (a wrong GitHub link, a reset script that deleted the tables) |
| Bugs | Explanations of the errors shown to it | Found the 9 bugs on the live site myself, in our manual test table |
| Documentation | Drafts of the README and the first group report | Corrected the facts (team, roles, what is live) and decided what to keep |

What was rejected or changed:
- **SMS codes for phone verification**: AI suggested real SMS codes. Rejected because each SMS costs money; the team chose a simpler confirmation step.
- **Roles for existing users**: AI suggested giving Admin and Trainer roles to existing accounts. Refused, because those were teammates' real accounts; separate accounts were created instead.
- **Demo logins**: after the database was connected, the demo logins stopped working and AI did not mention it. We noticed it and set up real accounts.

### 24B032210 (nyashkaaaa) — system analysis and requirements

| Task | What AI gave | What we checked or changed |
|---|---|---|
| Excusing a no-show (SQL function, admin tab, PDF upload) | An explanation of how to structure the feature and draft code | Adapted the draft to our database and the requirements (four reasons, PDF only for Illness, comment for Other, admins only, No-show bookings only); checked every rule with backend tests |
| Notification bell (`src/lib/notifications.ts`) | Explanation of the logic and draft code | Adapted it to the planned notifications; checked with unit tests TC-49…TC-52 |
| Translations kk / en / ru | Kazakh and Russian versions of new interface texts | Read the Russian and Kazakh texts on the site to make sure they are correct and clear |

### 24B031058 (hiwoku) — database

| Task | What AI gave | What we checked or changed |
|---|---|---|
| Trainer sign-up and phone confirmation | SQL migration (table, submit and review functions, certificate storage) and the sign-up form | Gave the rules (admin approval, no changes to existing tables); ran the migration in Supabase and tested sign-up and approval on the site |
| Uniqueness features: Pulse points, waitlist, reviews | A list of feature ideas, then migrations, pages and backend tests | Chose which ideas to build; checked the rules (points only for real visits, reviews only after attending); tests pass |
| Fixing the tester's Fail / Blocked cases | Fixes for class requests, the waitlist and the check-in button | Decided to replace automatic booking from the waitlist with notifications; ran the tests and rechecked the fixes on the live site |

### 24B031100 (Arnurka9) — security, permissions and testing

| Task | What AI gave | What we checked or changed |
|---|---|---|
| Receptionist role and access checks (Gemini Argon) | Draft `/receptionist` page, `isStaff` / `is_staff()` helpers and the SQL migration | Made sure only Admins and Receptionists can open the page, matched the design, tested in the browser. Later automated tests showed some backend security checks were missing, and they were fixed |
| Backend tests with Vitest (Claude Sonnet 5.5) | `vitest.config.ts`, `tests/setup.ts` and templates for the first 20 backend tests | Ran `npm test`, found why TC-20 failed, fixed the Receptionist role bug, recorded results in `TEST_REPORT.md` |
| Membership renewal and admin CSV export (Gemini Neon) | Initial code for the renewal modal, analytics view and CSV export helper | Checked the blocks for staff and suspended accounts; made CSV cells escape `=`, `+`, `-`, `@` (formula injection); verified with TC-37, TC-38, TC-48 |

### 24B032005 (saifollla) — testing, analytics and integration

| Task | What AI gave | What we checked or changed |
|---|---|---|
| Test reports | Help writing the reports | The 140 test cases (preconditions, steps, expected results) were run and verified by hand across three rounds |
| Fixing bugs found in testing | Help fixing the bugs | Every round-1 bug was retested and confirmed fixed |

## How we checked AI output as a team

- **Business rules in the database.** Booking, cancellation and check-in rules live in SQL functions and Row Level Security (`supabase/schema.sql`), so we checked them against our requirements, not only the interface.
- **Automated tests.** Backend tests in `tests/backend/` (Vitest); results are in `TEST_REPORT.md`.
- **Manual tests on the live site.** 140 test cases in three rounds, with real accounts for every role.
- **No secrets.** We checked that AI-generated code does not contain keys; the service-role key is used only in server routes and comes from environment variables (`.env.example`).

## What we learned

AI code can pass its own tests and still fail in the real setup. For example, the code was correct but the live database did not match it until the SQL files were run in the right order. That is why we always tested on the live site and compared AI code with our own rules before pushing.
