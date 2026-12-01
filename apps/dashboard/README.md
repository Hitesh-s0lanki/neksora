# neksora dashboard

Next.js frontend with Clerk-hosted authentication components and a server-side
proxy to the FastAPI management API. Start with `npm run dashboard:dev` from the
repository root, then open http://localhost:3001/app.

The public `/` route is the branded entry for the future marketing site.
The authenticated workspace lives at `/app`. The `/app` route tree and `/api`
are protected by Clerk middleware; the workspace layout also verifies the session.
Sign-in and sign-up return to `/app` unless a specific return URL was provided.
Signing out returns to the public home page. The installed app opens `/app`.

See [backend setup and API reference](../../services/backend/README.md) for Clerk
configuration, database migration, roles, project settings, key management, and tests.

## Interface and brand assets

The dashboard uses Tailwind CSS 4 and the shadcn/ui New York components in
`components/ui`. `components.json` configures the registry and `@/` aliases.
Use these shared components for controls and overlays. Add components from this
directory with `npx shadcn@latest add <component>`. The semantic design tokens live
in `app/globals.css`; the primary indigo is `#4F46E5`. Clerk uses its shadcn theme
with the same colors and logo. The workspace uses a neutral sidebar, white content
surfaces, readable system typography, and aligned project rows inspired by the
Clerk dashboard reference.

Brand assets are internal and have no client dashboard navigation. Assets live in [`public/brand`](public/brand), including horizontal and stacked
logos, monochrome and reversed variants, transparent PNGs, SVG marks, app icons
from 16 to 1024px, an ICO favicon, a social preview, and usage notes. SVG wordmarks
use Arial Bold with system fallbacks; the N mark is custom vector artwork.
Next.js loads the app icons and Open Graph image from the `app` directory.

To regenerate the kit, run `npm run brand:generate` in this workspace. This uses
Sharp and the system `zip` command. Set `NEXT_PUBLIC_APP_URL` to the deployed
dashboard origin so social preview URLs resolve correctly.

Run `npm run dashboard:check` and `npm run dashboard:build` from the repository
root to verify types and the production build. Authenticated project/member/key
operations require the configured Clerk application and FastAPI backend.

## Analytics and data operations

Open `/app` and select Analytics to inspect project totals, comparisons, timezone
buckets, breakdowns and sessions. More filters includes country, device and event
name. Live events shows recent processed metadata, with optional 15-second refresh,
project-scoped collection errors, and event-ID lookup to distinguish accepted
submissions from processed events. Receipt coverage is bounded to the latest batch
for 24 hours; a missing receipt does not prove rejection.
Install & verify generates a consent-pending SDK snippet using the public tracker
and collector settings. Data privacy supports durable export/deletion jobs and
protected export downloads; the worker must be running with shared private storage.

Members & access uses Clerk's OrganizationProfile for invitations, pending-invite
revocation, member removal, and admin/member roles. Apply migration
`008_clerk_organizations.sql`, enable Organizations in the matching Clerk instance
(use optional membership while workspaces are being linked), and configure
`BACKEND_CLERK_SECRET_KEY`. An existing workspace owner selects **Enable member
management** once to link the workspace and preserve existing members. Pending
legacy invitations are revoked during linking and must be sent again through Clerk.
Incoming Clerk invitations can be accepted in the app. The backend discovers the
accepted membership and checks live Clerk access on subsequent workspace requests.
Use **Refresh workspace access** after role changes to update dashboard controls.
`npm run dashboard:test` runs isolated browser regression coverage with fixture data;
real Clerk authentication and email delivery are outside that harness.

## Installation onboarding

Open Projects → Manage project → Install & verify, or Analytics → Install & verify.
Owners and admins can generate a public key directly for the selected project;
existing saved keys can also be pasted. Raw keys stay in the current UI session and
are never saved to browser storage. Save the snippet before navigating away.

Set `NEXT_PUBLIC_COLLECTOR_URL` to your browser-reachable ingestion endpoint,
including `/v1/batch`, and `NEXT_PUBLIC_TRACKER_URL` to the hosted tracking script.
These public settings are bundled at build time: restart development or rebuild
production after changing them. The collector URL can also be edited in onboarding
for the copied snippet; this does not change the running service configuration.
The localhost fallback is for local development and cannot collect live visitors.

Onboarding defaults to anonymous mode and waits for consent. Identified mode is
available when the project's identity policy allows it. Connect the consent calls
to your site's consent manager and reapply the saved preference on each load.
Install the snippet once in the HTML head, then browse an allowed origin and check
collection. Verification reports retained activity for the selected project and
environment; existing activity does not prove a new installation is working.
