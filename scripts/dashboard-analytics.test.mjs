import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const root = fileURLToPath(new URL("../", import.meta.url));
// Isolated component harness. Uses test data and never authenticates as a real user.
test(
  "analytics reports, filters, events, setup, privacy and narrow layout",
  { timeout: 120000 },
  async (t) => {
    const scratch = await mkdtemp(join(tmpdir(), "neksora-dashboard-"));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    const output = join(scratch, "bundle.js");
    await build({
      stdin: {
        contents: `import React from 'react';
import {createRoot} from 'react-dom/client';
import {AnalyticsWorkspace, AnalyticsNavigation} from './apps/dashboard/components/dashboard/analytics';
import {Dashboard} from './apps/dashboard/components/dashboard';
import {ProjectCard} from './apps/dashboard/components/dashboard/project-card';
const params = new URLSearchParams(location.search);
const project = {id:'project-test',name:'Test website',environment:'test',allowed_origins:['https://example.com'],enabled:true,allow_identified:false,events_per_minute:6000};
function AnalyticsFixture() {
  const [view, setView] = React.useState('reports');
  return <><nav aria-label='Workspace navigation'><AnalyticsNavigation view={view} onChange={setView} canWrite/></nav><AnalyticsWorkspace projects={[project]} projectId={project.id} view={view} base='projects' canWrite isOwner onCreateProject={()=>{}}/></>;
}
createRoot(document.getElementById('root')).render(params.has('shell') ? <Dashboard/> : params.has('project')
  ? <ProjectCard project={project} base='projects' canWrite busy={false} run={async action=>{await action();return true;}} onUpdate={()=>{}} />
  : <AnalyticsFixture/>);`,
        resolveDir: root,
        loader: "tsx",
      },
      plugins: [{
        name: "clerk-fixture",
        setup(build) {
          build.onResolve({ filter: /^@clerk\/nextjs$/ }, () => ({ path: "clerk-fixture", namespace: "fixture" }));
          build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link-fixture", namespace: "fixture" }));
          build.onLoad({ filter: /^link-fixture$/, namespace: "fixture" }, () => ({ contents: "import React from 'react'; export default function Link({href, children, ...props}) { return React.createElement('a', {href, ...props}, children); }", loader: "js", resolveDir: root }));
          build.onLoad({ filter: /^clerk-fixture$/, namespace: "fixture" }, () => ({ contents: "export const UserButton = () => null;", loader: "js" }));
        },
      }],
      bundle: true,
      outfile: output,
      jsx: "automatic",
      platform: "browser",
      alias: { "@": resolve(root, "apps/dashboard") },
      define: {
        "process.env.NODE_ENV": '"development"',
        "process.env.NEXT_PUBLIC_TRACKER_URL":
          '"https://example.com/tracker.js"',
        "process.env.NEXT_PUBLIC_COLLECTOR_URL":
          '"https://collector.example.com/v1/batch"',
      },
    });
    // Compile current source: stale or missing .next CSS can hide layout failures.
    const cssPath = join(root, "apps/dashboard/app/globals.css");
    const { css } = await postcss([tailwind({ base: join(root, "apps/dashboard") })])
      .process(await readFile(cssPath, "utf8"), { from: cssPath });
    const bundle = await readFile(output);
    const server = createServer(async (req, res) => {
      if (req.url === "/brand/logo-dark.svg") {
        res.setHeader("Content-Type", "image/svg+xml");
        res.end(await readFile(join(root, "apps/dashboard/public/brand/logo-dark.svg")));
      } else if (req.url === "/bundle.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(bundle);
      } else if (req.url === "/style.css") {
        res.setHeader("Content-Type", "text/css");
        res.end(css);
      } else {
        res.setHeader("Content-Type", "text/html");
        res.end(
          `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body>${req.url.includes("shell=1") ? '<div class="app-ui">' : '<main style="padding:16px;max-width:1200px;margin:auto">'}<div id="root"></div>${req.url.includes("shell=1") ? '</div>' : '</main>'}<script src="/bundle.js"></script></body></html>`,
        );
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.SDK_BROWSER_CHANNEL
        ? { channel: process.env.SDK_BROWSER_CHANNEL }
        : {}),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const requests = [];
    const mutations = [];
    let failKeyCreation = true;
    let paginateEvents = false;
    let failEventPage = false;
    let holdEventPage = false;
    let releaseEventPage;
    let marketingSettings = { enabled: true, timezone: "Asia/Kolkata", conversion_events: ["purchase"] };
    let failMarketing = false;

    await page.route("**/api/backend/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      requests.push(url);
      if (url.pathname.endsWith("/recommendations/settings")) {
        if (request.method() === "PUT") marketingSettings = request.postDataJSON();
        return route.fulfill({ json: marketingSettings });
      }
      if (url.pathname.endsWith("/recommendations")) {
        if (failMarketing) return route.fulfill({ status: 503, json: { detail: "Recommendation store unavailable" } });
        const kind = url.searchParams.get("kind") || "daily";
        const reports = url.pathname.includes("project-second") ? [] : [{
          id: `marketing-${kind}`, kind,
          period_start: kind === "daily" ? "2026-11-01T18:30:00Z" : "2026-10-31T18:30:00Z",
          period_end: kind === "monthly" ? "2026-11-30T18:30:00Z" : kind === "weekly" ? "2026-11-07T18:30:00Z" : "2026-11-02T18:30:00Z",
          timezone: "Asia/Kolkata", status: kind === "monthly" ? "insufficient_data" : "complete",
          payload: {
            reason: kind === "monthly" ? "At least 30 sessions are needed for marketing recommendations." : null,
            evidence: { current: { sessions: kind === "monthly" ? 12 : 100, events: 200 }, conversion_event_names: ["purchase"],
              collected_at: "2026-11-03T00:30:00Z", definitions: { conversion_rate: "Converted sessions / sessions" },
              limitations: ["Only processed records are included."], truncated: false },
            suggestions: kind === "monthly" ? [] : [{ finding_id: "finding-1", title: "Test the campaign message and destination",
              observation: "A tagged campaign group recorded 10 converted sessions out of 100 (10.0%).",
              steps: ["Review the audience and landing page.", "Test one creative change."],
              evidence: { source: "google", medium: "cpc", campaign: "<img src=x onerror=alert(1)>", content: "hero", sessions: 100, converted_sessions: 10 } }],
          },
        }];
        return route.fulfill({ json: { reports } });
      }
      if (request.method() === "POST" && url.pathname.endsWith("/keys")) {
        if (url.pathname.includes("/project-created/")) {
          await new Promise(resolve => setTimeout(resolve, 150));
        }
        if (failKeyCreation) {
          failKeyCreation = false;
          return route.fulfill({
            status: 503,
            json: { detail: "Key service unavailable" },
          });
        }
        mutations.push(request.postDataJSON());
        return route.fulfill({
          status: 201,
          json: {
            id: "installation-key",
            key: "pk_installation_fixture",
            name: "Website installation",
            revoked_at: null,
          },
        });
      }
      if (request.method() === "POST") {
        if (url.pathname.endsWith("/projects")) {
          const body = request.postDataJSON();
          mutations.push(body);
          return route.fulfill({ status: 201, json: { id: "project-created", ...body } });
        }
        mutations.push(request.postDataJSON());
        return route.fulfill({
          status: 202,
          json: { id: "job-test", state: "pending" },
        });
      }
      const directoryUser = {
        person_id: 'user:account-A', user_id: 'account-A', customer_id: '11111111-1111-8111-8111-111111111111',
        first_seen_at: '2026-11-28 12:00:00', last_seen_at: '2026-11-29 12:00:00',
        events: 35, pageviews: 12, sessions: 3, country_code: 'IN', device_type: 'desktop', browser: 'Chrome',
      };
      if (url.pathname.endsWith('/users/detail')) return route.fulfill({json: {
        user: directoryUser,
        profile: {email: 'directory@example.com', last_seen_at: directoryUser.last_seen_at},
        latest_identify: {event: {event_id: 'identify-fixture', timestamp: '2026-11-28T12:00:00Z', type: 'identify', name: 'identify'}, properties: {plan: 'premium'}, system_properties: {'$user_id': 'account-A'}},
        events: [{event: {event_id: 'event-fixture', timestamp: '2026-11-29T12:00:00Z', type: 'track', name: 'checkout'}, system_properties: {'$browser': 'Chrome', '$device_type': 'desktop'}, properties: {currency: 'INR', value: 99}}],
      }});
      if (url.pathname.endsWith('/users')) {
        const query = url.searchParams.get('search') || '';
        const users = query === 'missing' ? [] : query ? [directoryUser] : [directoryUser, {...directoryUser, person_id: 'visitor:22222222-2222-4222-8222-222222222222', user_id: '', customer_id: null}];
        return route.fulfill({json: {data: users, total: users.length}});
      }
      if (paginateEvents && url.pathname.endsWith("/events")) {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit") ?? 50);
        if (offset > 0 && holdEventPage) {
          holdEventPage = false;
          await new Promise(resolve => { releaseEventPage = resolve; });
        }
        if (offset > 0 && failEventPage) {
          failEventPage = false;
          return route.fulfill({ status: 503, json: { detail: "Event page unavailable" } });
        }
        let eventRows = Array.from({ length: 53 }, (_, index) => ({
          event_id: `00000000-0000-4000-8000-${String(1000 + index).padStart(12, '0')}`,
          name: index === 0 ? 'signup' : `checkout_${index + 1}`,
          type: index % 5 === 0 ? 'page' : 'track',
          timestamp: new Date(Date.now() - index * 1000).toISOString(),
          url: 'https://shop.example/checkout', properties: { plan: 'pro', value: 99 + index, currency: 'INR' },
        }));
        if (url.searchParams.get('event_name')) eventRows = eventRows.filter(event => event.name === url.searchParams.get('event_name'));
        return route.fulfill({ json: { data: eventRows.slice(offset, offset + limit) } });
      }
      let data;
      if (url.pathname.endsWith("/projects")) data = [
        { id: "project-test", name: "Test website", environment: "test", allowed_origins: [], enabled: true, allow_identified: false, allow_user_email: false, events_per_minute: 6000 },
        { id: "project-second", name: "Second website", environment: "production", allowed_origins: [], enabled: true, allow_identified: false, allow_user_email: false, events_per_minute: 6000 },
      ];
      else if (url.pathname.endsWith("/keys")) data = [];
      else if (url.pathname.endsWith("/realtime"))
        data = {
          start: new Date(Date.now() - 1800000).toISOString(), end: new Date().toISOString(),
          totals: { unique_users: 2, events: 6, sessions: 2, events_without_identity: 1, events_without_location: 0 },
          minutes: Array.from({ length: 31 }, (_, index) => ({ minute: (Math.floor(Date.now() / 60000) - 30 + index) * 60, unique_users: index === 30 ? 2 : 0, events: index === 30 ? 6 : 0 })),
          geography: [{ country_code: "IN", region: "MH", city: "Mumbai", unique_users: 2 }],
          campaigns: [{ source: "google", medium: "cpc", campaign: "launch", term: "analytics", content: "hero", unique_users: 2 }],
        };
      else if (url.pathname.endsWith("/overview"))
        data = {
          current: {
            events: 150,
            pageviews: 40,
            unique_users: 5,
            sessions: 20,
            bounce_rate: 0.2,
            engagement_time_msec: 10000,
          },
          previous: {
            events: 100,
            pageviews: 20,
            unique_users: 4,
            sessions: 10,
            bounce_rate: 0.3,
            engagement_time_msec: 9000,
          },
          timezone: "UTC",
        };
      else if (url.pathname.endsWith("/trends"))
        data = {
          data: [
            { bucket: "2026-11-28 00:00:00", pageviews: 5, events: 10 },
            { bucket: "2026-11-29 00:00:00", pageviews: 20, events: 30 },
          ],
        };
      else if (url.pathname.endsWith("/status"))
        data = {
          collection_verified: true,
          processed_events: 150,
          last_event_at: new Date().toISOString(),
          checked_at: new Date().toISOString(),
          active_sessions: 3,
          events_last_5_minutes: 8,
          event_state: url.searchParams.has("event_id")
            ? (url.searchParams.get("event_id").endsWith("0002") ? "processed" : "accepted")
            : undefined,
          collector: {
            accepted_events: 150,
            last_accepted_at: new Date().toISOString(),
          },
        };
      else if (url.pathname.includes("/analytics/events/"))
        data = { event: { name: "signup", customer_id: "11111111-1111-8111-8111-111111111111" },
          system_properties: { "$session_id": "22222222-2222-4222-8222-222222222222", "$customer_id": "11111111-1111-8111-8111-111111111111" }, properties: { plan: "pro", method: "google", value: 99, currency: "INR", metadata: { email: "[REDACTED]" } } };
      else if (url.pathname.includes("/analytics/people/"))
        data = { email: "synthetic@example.com", email_semantics: "current_profile_email" };
      else if (url.pathname.endsWith("/events"))
        data = {
          data: [
            {
              event_id: "00000000-0000-4000-8000-000000000002",
              name: "signup",
              url: "https://shop.example/checkout",
              properties: { plan: "pro", method: "google", value: 99, currency: "INR", metadata: { email: "[REDACTED]" } },
              type: "track",
              timestamp: new Date().toISOString(),
              country_code: "IN",
            },
          ],
        };
      else if (url.pathname.endsWith("/devices"))
        data = {
          data: [
            {
              device_type: "mobile",
              browser: "Chrome",
              events: 20,
              pageviews: 5,
            },
          ],
        };
      else if (url.pathname.endsWith("/jobs")) data = [];
      else
        data = {
          data: [{ url: "https://example.com/", events: 40, pageviews: 40 }],
        };
      if (url.searchParams.get("country") === "ZZ")
        return route.fulfill({
          status: 503,
          json: { detail: "Analytics database unavailable" },
        });
      if (url.pathname.endsWith("/projects") && new URL(page.url()).searchParams.has("long")) {
        data[0].name = "Customer analytics for " + "international-storefront".repeat(4);
        data[0].allowed_origins = ["https://" + "storefront".repeat(8) + ".example.com"];
      }
      await route.fulfill({ json: data });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?shell=1`);
    await page.getByRole("heading", { name: "Pageviews over time" }).waitFor({ timeout: 10000 }).catch(async (error) => { throw new Error(`${error.message}\n${errors.join("\n")}\n${await page.locator("body").innerText()}`); });
    assert.equal(await page.locator("#main-content h1").count(), 0, "Analytics heading belongs in the app bar");
    assert.equal(await page.locator("#main-content [role=tablist]").count(), 0, "Analytics uses sidebar navigation");
    assert(await page.locator("#main-content [role=combobox]").evaluateAll(elements => elements.every(element => element.closest("[data-marketing-recommendations]"))), "Main content dropdowns belong to recommendation filters; project selector stays in the app bar");
    const marketing = page.locator("[data-marketing-recommendations]");
    assert((await marketing.locator(":scope > summary").boundingBox()).height <= 48, "Recommendation dropdown stays a compact single line");
    await marketing.locator(":scope > summary").click();
    await marketing.getByRole("heading", { name: "Test the campaign message and destination" }).waitFor();
    assert.match(await marketing.innerText(), /10 converted sessions out of 100/);
    await marketing.getByText("Supporting data", { exact: true }).click();
    await marketing.getByText("<img src=x onerror=alert(1)>", { exact: true }).waitFor();
    assert.equal(await marketing.locator("img").count(), 0, "UTM labels render as text");
    await marketing.getByLabel("Report type", { exact: true }).click();
    await page.getByRole("option", { name: "Monthly", exact: true }).click();
    await marketing.getByText("At least 30 sessions are needed for marketing recommendations.", { exact: true }).waitFor();
    assert.equal(await marketing.getByRole("heading", { name: "Test the campaign message and destination" }).count(), 0);
    await marketing.getByLabel("Report type", { exact: true }).click();
    await page.getByRole("option", { name: "Weekly", exact: true }).click();
    await marketing.getByRole("heading", { name: "Test the campaign message and destination" }).waitFor();
    await marketing.getByText("Recommendation settings", { exact: true }).click();
    await marketing.getByLabel("Conversion event names", { exact: true }).fill("signup, purchase");
    const settingsSaved = page.waitForResponse(response => response.url().endsWith("/recommendations/settings") && response.request().method() === "PUT");
    await marketing.getByRole("button", { name: "Save recommendation settings" }).click();
    await settingsSaved;
    assert.deepEqual(marketingSettings.conversion_events, ["signup", "purchase"]);
    failMarketing = true;
    await marketing.getByRole("button", { name: "Refresh reports" }).click();
    await marketing.getByRole("alert").filter({ hasText: "Recommendation store unavailable" }).waitFor();
    failMarketing = false;
    await marketing.getByRole("button", { name: "Refresh reports" }).click();
    await marketing.getByRole("heading", { name: "Test the campaign message and destination" }).waitFor();
    await page.setViewportSize({ width: 360, height: 800 });
    assert(await marketing.evaluate(element => element.scrollWidth <= element.clientWidth), "Recommendations fit narrow screens");
    assert((await marketing.locator(":scope > summary").boundingBox()).height <= 48, "Recommendation dropdown stays one line on mobile");
    if (process.env.DASHBOARD_SCREENSHOT_DIR) {
      await mkdir(process.env.DASHBOARD_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, "marketing-mobile.png"), fullPage: true, animations: "disabled" });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    if (process.env.DASHBOARD_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, "marketing-desktop.png"), fullPage: true, animations: "disabled" });
    await marketing.locator(":scope > summary").click();
    assert((await page.getByRole("form", { name: "Report filters" }).boundingBox()).height <= 40, "Desktop filters should fit a compact row");
    await page.getByRole("cell", { name: "Mumbai", exact: true }).waitFor();
    await page.waitForRequest(req => new URL(req.url()).pathname.endsWith("/realtime"), { timeout: 20000 });
    const chart = page.getByRole("img", { name: /^Pageviews over time/ });
    await chart.focus();
    await page.keyboard.press("ArrowLeft");
    assert.match(await page.locator("[data-chart-detail]").innerText(), /pageviews/);
    assert((await chart.locator("text").count()) >= 8, "Chart includes value and date axes");
    await page.getByLabel("Chart metric", { exact: true }).selectOption("events");
    await page.getByRole("heading", { name: "Events over time" }).waitFor();
    await page.getByLabel("Chart metric", { exact: true }).selectOption("pageviews");
    const switcher = page.locator("header").getByRole("button", { name: "Project", exact: true });
    assert.equal(await switcher.evaluate((el) => el.getBoundingClientRect().height), 36);
    assert(await switcher.evaluate((el) => Boolean(el.compareDocumentPosition(document.querySelector('[aria-label="Breadcrumb"]')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    await switcher.click();
    await page.getByRole("menuitemradio", { name: "Second website · production" }).click();
    await page.getByRole("heading", { name: "Pageviews over time" }).waitFor();
    assert(requests.some((url) => url.pathname.includes("/projects/project-second/analytics/overview") && url.searchParams.get("environment") === "production"));
    const sidebar = page.locator("aside");
    assert.equal(await sidebar.getByRole("button", { name: "Projects", exact: true }).count(), 0);
    await switcher.click();
    await page.getByRole("menuitem", { name: "Manage projects", exact: true }).click();
    await page.getByRole("heading", { name: "All projects", exact: true }).waitFor();
    await sidebar.getByRole("button", { name: "Analytics", exact: true }).click();
    await page.getByRole("heading", { name: "Pageviews over time" }).waitFor();

    assert.equal(await sidebar.getByRole("button", { name: "Brand kit", exact: true }).count(), 0);
    assert.equal(await sidebar.getByRole("button", { name: "Analytics", exact: true }).getAttribute("aria-current"), null);
    assert.equal(await sidebar.locator('[aria-current="page"]').count(), 1);
    assert.equal(await sidebar.getByRole("button", { name: /Members/ }).count(), 0, "Members & access section is gone; projects are owned by the signed-in user");
    await switcher.click();
    await page.getByRole("menuitem", { name: "Create project", exact: true }).click();
    const projectDialog = page.getByRole("dialog", { name: "Create a project" });
    await projectDialog.waitFor();
    await page.getByLabel("Project name", { exact: true }).fill("Project draft");
    await page.keyboard.press("Escape");
    await projectDialog.waitFor({ state: "hidden" });

    assert.equal(await sidebar.getByRole("combobox").count(), 0, "Workspace switcher should not appear in sidebar");
    assert.equal((await sidebar.boundingBox()).width, 216, "Sidebar should use compact width");
    assert((await sidebar.getByRole("button", { name: "Analytics", exact: true }).boundingBox()).height <= 36);
    assert((await sidebar.getByRole("button", { name: "Reports", exact: true }).boundingBox()).height <= 34);

    await sidebar.getByRole("button", { name: "Users", exact: true }).click();
    await page.getByRole("heading", { name: "2 unique users", exact: true }).waitFor();
    assert.equal(await page.getByText("directory@example.com", {exact: true}).count(), 0);
    if (process.env.DASHBOARD_SCREENSHOT_DIR) {
      await mkdir(process.env.DASHBOARD_SCREENSHOT_DIR, {recursive: true});
      await page.screenshot({path: join(process.env.DASHBOARD_SCREENSHOT_DIR, 'users-desktop.png'), fullPage: true, animations: "disabled"});
    }
    await page.getByRole("button", {name: "View user account-A", exact: true}).click();
    const userDialog = page.getByRole("dialog", {name: "User details"});
    await userDialog.getByRole("heading", {name: "Saved profile parameters"}).waitFor();
    await userDialog.getByText("premium", {exact: true}).waitFor();
    await userDialog.getByText("directory@example.com", {exact: true}).waitFor();
    await userDialog.getByText("Chrome", {exact: true}).first().waitFor();
    await page.setViewportSize({width: 320, height: 900});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'User details fit mobile');
    if (process.env.DASHBOARD_SCREENSHOT_DIR) {
      await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
      await page.screenshot({path: join(process.env.DASHBOARD_SCREENSHOT_DIR, 'users-detail-mobile.png'), fullPage: true, animations: "disabled"});
    }
    await page.keyboard.press('Escape');
    await page.setViewportSize({width: 1280, height: 900});
    await page.getByLabel('Search users', {exact: true}).fill('account-A');
    await page.getByRole('button', {name: 'Search', exact: true}).click();
    await page.getByRole('heading', {name: '1 matching user', exact: true}).waitFor();
    assert(requests.some(url => url.pathname.endsWith('/users') && url.searchParams.get('search') === 'account-A' && url.searchParams.get('environment') === 'production'));
    await page.getByLabel('Search users', {exact: true}).fill('missing');
    await page.getByRole('button', {name: 'Search', exact: true}).click();
    await page.getByRole('heading', {name: 'No matching users', exact: true}).waitFor();
    await sidebar.getByRole("button", { name: "Live events", exact: true }).click();
    await page.getByRole("heading", { name: "Recent processed events" }).waitFor();
    await sidebar.getByRole("button", { name: "Reports", exact: true }).click();
    await page.getByRole("heading", { name: "Pageviews over time" }).waitFor();
    for (const width of [1440, 1024, 768, 640, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Dashboard fits ${width}px`);
      assert.equal(await switcher.evaluate((el) => el.getBoundingClientRect().height), 36);
    }
    if (process.env.DASHBOARD_SCREENSHOT_DIR) {
      await mkdir(process.env.DASHBOARD_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, "analytics-mobile.png"), fullPage: true, animations: "disabled" });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, "analytics-desktop.png"), fullPage: true, animations: "disabled" });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => { document.documentElement.dir = "rtl"; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "Dashboard fits RTL");
    await page.evaluate(() => { document.documentElement.dir = "ltr"; document.body.style.zoom = "2"; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "Dashboard fits 200% zoom: " + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("*")].filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(-12).map(el => ({tag: el.tagName, cls: el.getAttribute("class"), width: el.getBoundingClientRect().width})))));
    await page.evaluate(() => { document.body.style.zoom = ""; });
    await page.setViewportSize({ width: 320, height: 900 });
    assert.equal(await page.getByRole("navigation", { name: "Mobile workspace navigation", exact: true }).getByRole("button", { name: "Brand kit", exact: true }).count(), 0);
    await page.getByRole("navigation", { name: "Mobile workspace navigation", exact: true }).getByRole("button", { name: "Live events", exact: true }).click();
    await page.getByRole("heading", { name: "Recent processed events" }).waitFor();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole("heading", { name: "Pageviews over time" }).waitFor();
    assert.equal(
      (await page.getByText("40", { exact: true }).count()) > 0,
      true,
    );
    await page.getByLabel("Breakdown", { exact: true }).selectOption("devices");
    await page.getByRole("cell", { name: "mobile", exact: true }).waitFor();
    if (
      await page.locator("summary").filter({ hasText: "More filters" }).count()
    )
      await page.locator("summary").filter({ hasText: "More filters" }).click();
    await page.getByLabel("Country code", { exact: true }).fill("in");
    await page.getByLabel("Event name", { exact: true }).fill("signup");
    await page.getByLabel("UTM source", { exact: true }).fill("google");
    await page.getByLabel("UTM medium", { exact: true }).fill("cpc");
    await page.getByLabel("UTM campaign", { exact: true }).fill("launch");
    assert.equal(await page.getByRole("button", { name: "Apply filters" }).count(), 0);
    await page.locator("summary").filter({ hasText: "More filters" }).click();
    await page.getByRole("cell", { name: "mobile", exact: true }).waitFor();
    assert(
      requests.some(
        (url) =>
          url.pathname.endsWith("/devices") &&
          url.searchParams.get("country") === "IN" &&
          url.searchParams.get("event_name") === "signup",
      ),
    );
    await page.getByRole("heading", { name: "Active users in last 30 minutes", exact: true }).waitFor();
    await page.getByLabel("Realtime breakdown", { exact: true }).selectOption("campaigns");
    await page.getByRole("cell", { name: "launch", exact: true }).waitFor();
    assert(requests.some(url => url.pathname.endsWith("/realtime") && url.searchParams.get("campaign") === "launch" && url.searchParams.get("medium") === "cpc" && url.searchParams.get("source") === "google"));
    await page.locator("summary").filter({ hasText: "More filters" }).click();
    await page.getByLabel("Country code", { exact: true }).fill("ZZ");
    await page
      .getByRole("alert")
      .getByText("Analytics database unavailable", { exact: false })
      .first().waitFor();
    await page.getByRole("button", { name: "Live events", exact: true }).click();
    const eventRow = page.getByRole("article", { name: "signup event", exact: true });
    await eventRow.getByRole("button", { name: "signup", exact: true }).waitFor();
    await eventRow.getByText("pro", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Check an event ID", { exact: true }).isVisible(), false);
    assert.equal(await page.getByLabel("Customer UUID", { exact: true }).count(), 0);
    assert.equal(await page.getByText("00000000-0000-4000-8000-000000000002", { exact: true }).isVisible(), false);
    await eventRow.getByRole("button", { name: "signup", exact: true }).click();
    const eventDetail = page.getByRole("region", { name: "signup details", exact: true });
    await eventDetail.getByRole("heading", { name: "Event parameters", exact: true }).waitFor();
    await eventDetail.getByText("google", { exact: true }).waitFor();
    assert.equal(await eventDetail.getByText("22222222-2222-4222-8222-222222222222", { exact: true }).isVisible(), false);
    assert.equal(await page.getByText("synthetic@example.com", { exact: false }).count(), 0);
    await eventDetail.locator("summary").filter({ hasText: "Technical details" }).click();
    await eventDetail.getByText("22222222-2222-4222-8222-222222222222", { exact: true }).waitFor();
    await eventDetail.getByRole("button", { name: "Load current profile email", exact: true }).click();
    await eventDetail.getByText("Current profile email: synthetic@example.com", { exact: false }).waitFor();
    const customerRequest = page.waitForRequest(req => new URL(req.url()).searchParams.get('customer_id') === '11111111-1111-8111-8111-111111111111');
    await eventDetail.getByRole("button", { name: "View customer events", exact: true }).click();
    await customerRequest;
    const filterButton = page.getByRole("button", { name: /^Filters/ });
    await filterButton.click();
    const filterDialog = page.getByRole("dialog", { name: "Filter events", exact: true });
    assert.equal(await filterDialog.getByLabel("Customer UUID").inputValue(), '11111111-1111-8111-8111-111111111111');
    await filterDialog.getByLabel("Event name", { exact: true }).fill("signup");
    const eventFilterRequest = page.waitForRequest(req => new URL(req.url()).searchParams.get('event_name') === 'signup' && new URL(req.url()).pathname.endsWith('/events'));
    await filterDialog.getByRole("button", { name: "Apply filters", exact: true }).click();
    await eventFilterRequest;
    assert.equal(await filterDialog.isVisible(), false);
    await page.setViewportSize({ width: 320, height: 900 });
    await filterButton.click();
    const filterBox = await filterDialog.boundingBox();
    assert(filterBox.x >= 0 && filterBox.x + filterBox.width <= 321, 'Event filter popover fits narrow screens');
    await filterDialog.getByLabel("Event name", { exact: true }).press("Escape");
    assert.equal(await filterDialog.isVisible(), false);
    await filterButton.focus();
    await filterButton.press("Enter");
    await filterDialog.getByRole("button", { name: "Clear filters", exact: true }).click();
    await eventRow.getByRole("button", { name: "signup", exact: true }).click();
    await eventDetail.getByRole("heading", { name: "Event parameters", exact: true }).waitFor();
    for (const width of [320, 640, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Event parameters fit ${width}px`);
    }
    await page.evaluate(() => { document.documentElement.dir = "rtl"; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "Event parameters fit RTL");
    await page.evaluate(() => { document.documentElement.dir = "ltr"; });
    // Native zoom halves the CSS viewport and doubles DPR. CSS body zoom alone
    // does not model viewport zoom for fixed-position portal placement.
    const zoomSession = await page.context().newCDPSession(page);
    await zoomSession.send("Emulation.setDeviceMetricsOverride", { width: 720, height: 450, deviceScaleFactor: 2, mobile: false });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "Event parameters fit 200% zoom viewport");
    await filterButton.click();
    await filterDialog.getByLabel("Event name", { exact: true }).waitFor();
    const zoomFilter = await filterDialog.boundingBox();
    assert(zoomFilter.x >= 0 && zoomFilter.x + zoomFilter.width <= 721, "Filters fit 200% zoom viewport: " + JSON.stringify(zoomFilter));
    await filterDialog.getByLabel("Event name", { exact: true }).press("Escape");
    await zoomSession.send("Emulation.clearDeviceMetricsOverride");
    await zoomSession.detach();
    // Restore Playwright's viewport after the lower-level zoom emulation.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.setViewportSize({ width: 1440, height: 900 });
    if (process.env.DASHBOARD_SCREENSHOT_DIR) {
      await mkdir(process.env.DASHBOARD_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, "event-parameters-desktop.png"), fullPage: true, animations: "disabled" });
      await page.setViewportSize({ width: 375, height: 900 });
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, "event-parameters-mobile.png"), fullPage: true, animations: "disabled" });
      await filterButton.click();
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, "event-filters-mobile.png"), fullPage: true, animations: "disabled" });
      await filterDialog.getByLabel("Event name", { exact: true }).press("Escape");
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    // Real server pagination semantics: a lookahead row, a fixed time window,
    // last-page boundaries, retries and retained content during slow requests.
    paginateEvents = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const eventPagination = page.getByRole('navigation', { name: 'Event pagination', exact: true });
    await eventPagination.getByText('Showing 1–25', { exact: true }).waitFor();
    assert.equal(await page.locator('article[aria-label$=" event"]').count(), 25);
    assert.equal(await eventPagination.getByRole('button', { name: 'Previous page', exact: true }).isDisabled(), true);
    const initialPageRequest = requests.filter(url => url.pathname.endsWith('/events')).at(-1);
    assert.equal(initialPageRequest.searchParams.get('limit'), '26');
    const pageSnapshot = initialPageRequest.searchParams.get('end');
    failEventPage = true;
    await eventPagination.getByRole('button', { name: 'Next page', exact: true }).click();
    await page.getByRole('alert').getByText('Event page unavailable', { exact: false }).waitFor();
    await eventPagination.getByRole('button', { name: 'Next page', exact: true }).waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('article', { name: 'signup event', exact: true }).isVisible(), true);
    holdEventPage = true;
    const nextPageRequest = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/events') && new URL(request.url()).searchParams.get('offset') === '25');
    await eventPagination.getByRole('button', { name: 'Next page', exact: true }).click();
    const nextRequest = await nextPageRequest;
    await page.getByText('Updating events…', { exact: true }).waitFor();
    assert.equal(await page.getByRole('article', { name: 'signup event', exact: true }).isVisible(), true);
    assert.equal(await eventPagination.getByRole('button', { name: 'Next page', exact: true }).isDisabled(), true);
    assert.equal(new URL(nextRequest.url()).searchParams.get('end'), pageSnapshot);
    assert.equal(new URL(nextRequest.url()).searchParams.get('start'), initialPageRequest.searchParams.get('start'));
    releaseEventPage();
    await eventPagination.getByText('Showing 26–50', { exact: true }).waitFor();
    await page.getByRole('article', { name: 'checkout_26 event', exact: true }).waitFor();
    await eventPagination.getByRole('button', { name: 'Next page', exact: true }).click();
    await eventPagination.getByText('Showing 51–53', { exact: true }).waitFor();
    assert.equal(await eventPagination.getByRole('button', { name: 'Next page', exact: true }).isDisabled(), true);
    assert.equal(await page.locator('article[aria-label$=" event"]').count(), 3);
    await page.clock.install();
    await page.getByRole('switch', { name: 'Auto-refresh events', exact: true }).click();
    await page.getByText('Auto-refresh paused on older pages', { exact: true }).waitFor();
    const pagedRequests = requests.filter(url => url.pathname.endsWith('/events')).length;
    await page.clock.fastForward(16000);
    assert.equal(requests.filter(url => url.pathname.endsWith('/events')).length, pagedRequests, 'Auto-refresh cannot jump to the first page');
    await page.getByRole('switch', { name: 'Auto-refresh events', exact: true }).click();
    if (process.env.DASHBOARD_SCREENSHOT_DIR) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, 'event-pagination-desktop.png'), fullPage: true, animations: "disabled" });
      await page.setViewportSize({ width: 375, height: 900 });
      await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, 'event-pagination-mobile.png'), fullPage: true, animations: "disabled" });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const aRow = page.getByRole('article', { name: 'checkout_51 event', exact: true });
    await aRow.getByRole('button', { name: 'checkout_51', exact: true }).click();
    const reducedRegion = page.getByRole('region', { name: 'checkout_51 details', exact: true });
    assert.equal(await reducedRegion.evaluate(element => getComputedStyle(element).transitionProperty), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await eventPagination.getByLabel('Rows per page', { exact: true }).selectOption('50');
    await eventPagination.getByText('Showing 1–50', { exact: true }).waitFor();
    assert.equal(await eventPagination.getByText('Page 1', { exact: true }).isVisible(), true);
    assert.equal(await page.locator('article[aria-label$=" event"]').count(), 50);
    await eventPagination.getByLabel('Rows per page', { exact: true }).selectOption('10');
    await eventPagination.getByText('Showing 1–10', { exact: true }).waitFor();
    await eventPagination.getByRole('button', { name: 'Next page', exact: true }).click();
    await eventPagination.getByText('Showing 11–20', { exact: true }).waitFor();
    await page.getByRole('button', { name: /^Filters/ }).click();
    await filterDialog.getByLabel('Event name', { exact: true }).fill('signup');
    await filterDialog.getByRole('button', { name: 'Apply filters', exact: true }).click();
    await eventPagination.getByText('Showing 1–1', { exact: true }).waitFor();
    assert.equal(await eventPagination.getByRole('button', { name: 'Next page', exact: true }).isDisabled(), true);
    assert.equal(requests.filter(url => url.pathname.endsWith('/events')).at(-1).searchParams.get('offset'), '0');
    await page.getByRole('button', { name: 'Remove event filter', exact: true }).click();
    await eventPagination.getByText('Showing 1–10', { exact: true }).waitFor();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator("summary").filter({ hasText: "Collection diagnostics" }).click();
    await page.getByLabel("Check an event ID", { exact: true }).fill("00000000-0000-4000-8000-000000000001");
    await page.getByRole("button", { name: "Check event", exact: true }).click();
    await page.getByRole("status").getByText("Accepted: waiting for processing.", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Install & verify", exact: true })
      .click();
    assert.equal(
      await page
        .getByRole("button", { name: "Copy snippet", exact: true })
        .isEnabled(),
      false,
    );
    await page
      .getByRole("button", { name: "Generate installation key", exact: true })
      .click();
    await page
      .getByRole("alert")
      .getByText("Key service unavailable", { exact: false })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Copy snippet", exact: true })
        .isEnabled(),
      false,
    );
    await page
      .getByRole("button", { name: "Generate installation key", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector('input[placeholder="pk_…"]')?.value ===
        "pk_installation_fixture",
    );
    assert(mutations.some((body) => body.name === "Website installation"));
    assert(
      requests.some(
        (url) =>
          url.pathname ===
          "/api/backend/projects/project-test/keys",
      ),
    );
    assert(
      (await page.locator("pre code").first().textContent()).includes(
        'data-project-key="pk_installation_fixture"',
      ),
    );
    await page
      .getByLabel("Collection key", { exact: true })
      .fill("pk_test_fixture");
    const snippet = await page.locator("pre code").first().textContent();
    assert(snippet.includes('data-project-key="pk_test_fixture"'));
    assert(snippet.includes('data-consent="pending"'));
    assert(snippet.includes("https://collector.example.com/v1/batch"));
    assert(snippet.includes('data-mode="anonymous"'));
    await page.getByLabel("Collect UTM campaign parameters", { exact: true }).check();
    const campaignSnippet = await page.locator("pre code").first().textContent();
    assert(campaignSnippet.includes('data-collect-campaigns="true"'));
    await page.getByLabel("Collect UTM campaign parameters", { exact: true }).uncheck();
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await page
      .getByRole("button", { name: "Copy snippet", exact: true })
      .click();
    await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      snippet,
    );
    await page
      .getByLabel("Collector URL", { exact: true })
      .fill("javascript:alert(1)");
    assert.equal(
      await page
        .getByRole("button", { name: "Copy snippet", exact: true })
        .isEnabled(),
      false,
    );
    await page
      .getByLabel("Collector URL", { exact: true })
      .fill("http://localhost:8080/v1/batch");
    await page
      .getByText("This collector is local to each visitor’s device.", {
        exact: false,
      })
      .waitFor();
    await page
      .getByLabel("Collector URL", { exact: true })
      .fill("https://collector.example.com/v1/batch");
    await page.getByLabel("Start collection", { exact: true }).click();
    await page
      .getByRole("option", { name: "Immediately", exact: true })
      .click();
    assert(
      (await page.locator("pre code").first().textContent()).includes(
        'data-consent="granted"',
      ),
    );
    await page.getByLabel("Start collection", { exact: true }).click();
    await page
      .getByRole("option", { name: "Wait for consent", exact: true })
      .click();
    await page.setViewportSize({ width: 320, height: 900 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      "Installation must fit a narrow viewport: " +
        JSON.stringify(
          await page.evaluate(() =>
            [...document.querySelectorAll("*")]
              .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
              .map((el) => ({
                tag: el.tagName,
                cls: el.className,
                width: el.getBoundingClientRect().width,
                text: el.textContent?.slice(0, 60),
              }))
              .slice(0, 20),
          ),
        ),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page
      .getByRole("button", { name: "Check collection", exact: true })
      .click();
    await page
      .getByRole("status")
      .getByText("Collection verified.", { exact: false })
      .waitFor();
    await page.getByRole("button", { name: "Data privacy", exact: true }).click();
    await page
      .getByLabel("Subject ID", { exact: true })
      .fill("application-user-test");
    await page
      .getByRole("button", { name: "Request export", exact: true })
      .click();
    await page.waitForFunction(() => document.querySelector("button") !== null);
    assert(
      mutations.some(
        (body) =>
          body.kind === "export" &&
          body.subject_kind === "user" &&
          body.subject_value === "application-user-test",
      ),
    );
    await page.getByLabel("Operation", { exact: true }).selectOption("delete");
    await page
      .getByRole("button", { name: "Request deletion", exact: true })
      .click();
    await page.getByRole("alertdialog").waitFor();
    assert.equal(mutations.filter((body) => body.kind === "delete").length, 0);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.setViewportSize({ width: 320, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(
      overflow,
      false,
      "Page should not overflow horizontally at 320px",
    );
    await page.screenshot({
      path: join(scratch, "analytics-mobile.png"),
      fullPage: true, animations: "disabled",
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole("heading", { name: "Pageviews over time" }).waitFor();
    await page.getByRole("button", { name: "Data privacy", exact: true }).click();
    await page.getByLabel("Operation", { exact: true }).selectOption("delete");
    assert.equal(
      await page
        .getByLabel("Subject", { exact: true })
        .locator('option[value="project"]')
        .count(),
      1,
      "Every signed-in user owns their projects and can delete an entire project",
    );
    await page.goto(`http://127.0.0.1:${server.address().port}/?project=1`);
    await page
      .getByRole("button", { name: "Manage project", exact: false })
      .click();
    await page
      .getByRole("tab", { name: "Install & verify", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Generate installation key", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector('input[placeholder="pk_…"]')?.value ===
        "pk_installation_fixture",
    );
    assert(
      (await page.locator("pre code").first().textContent()).includes(
        'data-project-key="pk_installation_fixture"',
      ),
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      "Project installation dialog fits mobile",
    );
    await page
      .getByRole("tab", { name: "Collection keys", exact: true })
      .click();
    await page.getByText("Copy this key now", { exact: true }).waitFor();
    await page
      .getByRole("tab", { name: "Install & verify", exact: true })
      .click();
    assert.equal(
      await page.getByLabel("Collection key", { exact: true }).inputValue(),
      "pk_installation_fixture",
    );
    await page.goto(`http://127.0.0.1:${server.address().port}/?shell=1`);
    await page.getByRole("heading", { name: "Pageviews over time" }).waitFor();
    await page.getByRole("button", { name: "Install & verify", exact: true }).click();
    await page.getByLabel("Collection key", { exact: true }).waitFor();
    await page.locator("header").getByRole("button", { name: "Project", exact: true }).click();
    await page.getByRole("menuitem", { name: "Create project", exact: true }).click();
    await page.getByLabel("Project name", { exact: true }).fill("New installation");
    await page.getByLabel("Allowed origins", { exact: true }).fill("https://new.example.com/");
    await page.getByRole("dialog", { name: "Create a project" }).getByRole("button", { name: "Create project", exact: true }).click();
    await page.getByRole("heading", { name: "Connect New installation", exact: true }).waitFor();
    assert.equal(await page.getByLabel("Collection key", { exact: true }).inputValue(), "pk_installation_fixture");
    assert(mutations.some(body => body.name === "New installation" && body.allowed_origins[0] === "https://new.example.com"));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy agent prompt", exact: true }).click();
    const setupPrompt = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(setupPrompt, /pk_installation_fixture/);
    assert.match(setupPrompt, /https:\/\/new\.example\.com/);
    assert.match(setupPrompt, /setConsent/);
    // Responsive fixtures require the first project's recommendation data.
    await page.evaluate(() => localStorage.setItem("neksora:selected-project", "project-test"));
    const layoutFailures = [];
    async function checkLayout(label) {
      await page.locator('[data-slot="skeleton"]:visible').first().waitFor({ state: "hidden" });
      await page.evaluate(() => document.getAnimations().filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).forEach(animation => animation.finish()));
      const result = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
        return {
          viewport: innerWidth,
          page: document.documentElement.scrollWidth,
          overlappingTabs: [...document.querySelectorAll('[role="tablist"]')].some(list => {
            const bounds = list.getBoundingClientRect();
            return bounds.width > 0 && [...list.querySelectorAll('[role="tab"]')].some(tab => {
              const rect = tab.getBoundingClientRect();
              return rect.bottom > bounds.bottom + 1 || rect.right > bounds.right + 1;
            });
          }),
          dialog: dialog ? { width: dialog.clientWidth, content: dialog.scrollWidth,
            top: dialog.getBoundingClientRect().top, bottom: dialog.getBoundingClientRect().bottom } : null,
        };
      });
      if (result.overlappingTabs || result.page > result.viewport + 1 || (result.dialog &&
          (result.dialog.content > result.dialog.width + 1 || result.dialog.top < -1 || result.dialog.bottom > page.viewportSize().height + 1))) {
        layoutFailures.push({ label, ...result });
      }
      if (process.env.DASHBOARD_SCREENSHOT_DIR && page.viewportSize().width === 390) {
        await page.screenshot({ path: join(process.env.DASHBOARD_SCREENSHOT_DIR, `responsive-${label.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true, animations: "disabled" });
      }
    }
    for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1024, 768], [1440, 900], [568, 320]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`http://127.0.0.1:${server.address().port}/?shell=1&long=1`);
      await page.getByRole("heading", { name: "Pageviews over time" }).waitFor();
      const nav = page.getByRole("navigation", { name: width < 1024 ? "Mobile workspace navigation" : "Workspace navigation", exact: true });
      await checkLayout(`${width}-reports`);
      await page.locator("summary").filter({ hasText: "More filters" }).click();
      await checkLayout(`${width}-report-filters`);
      await page.locator("summary").filter({ hasText: "More filters" }).click();
      await page.locator('[data-marketing-recommendations] > summary').click();
      await page.getByRole("heading", { name: "Test the campaign message and destination" }).waitFor();
      await page.getByText("Recommendation settings", { exact: true }).click();
      await checkLayout(`${width}-recommendations`);
      for (const [view, heading] of [["Live events", "Recent processed events"], ["Users", "2 unique users"], ["Install & verify", "Install on your website"], ["Data privacy", "Exports & deletion"]]) {
        await nav.getByRole("button", { name: view, exact: true }).click();
        if (view === "Install & verify") await page.getByLabel("Collection key", { exact: true }).waitFor();
        else await page.getByRole("heading", { name: heading, exact: true }).waitFor();
        await checkLayout(`${width}-${view}`);
        if (view === "Users") {
          await page.getByRole("button", { name: "View user account-A", exact: true }).click();
          await page.getByRole("heading", { name: "Saved profile parameters" }).waitFor();
          await checkLayout(`${width}-user-details`);
          await page.keyboard.press("Escape");
        }
        if (view === "Data privacy") {
          await page.getByLabel("Operation", { exact: true }).selectOption("delete");
          await page.getByLabel("Subject ID", { exact: true }).fill("fixture-user");
          await page.getByRole("button", { name: "Request deletion", exact: true }).click();
          await page.getByRole("alertdialog").waitFor();
          await checkLayout(`${width}-deletion-confirmation`);
          await page.getByRole("button", { name: "Cancel", exact: true }).click();
        }
      }
      const projectMenu = page.locator("header").getByRole("button", { name: "Project", exact: true });
      await projectMenu.click();
      await checkLayout(`${width}-project-menu`);
      await page.getByRole("menuitem", { name: "Create project", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await checkLayout(`${width}-create-project-menu`);
      await page.keyboard.press("Escape");
      await projectMenu.click();
      await page.getByRole("menuitem", { name: "Manage projects", exact: true }).click();
      await page.getByRole("heading", { name: "All projects", exact: true }).waitFor();
      await checkLayout(`${width}-projects`);
      await page.getByRole("button", { name: "Create project", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await checkLayout(`${width}-create-project`);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Manage project", exact: false }).first().click();
      for (const tab of ["Settings", "Collection keys", "Install & verify"]) {
        await page.getByRole("tab", { name: tab, exact: true }).click();
        await checkLayout(`${width}-project-${tab}`);
      }
      await page.keyboard.press("Escape");
    }
    assert.deepEqual(layoutFailures, [], "All workspace views and dialogs fit mobile, tablet, desktop, and short landscape screens");
    assert.deepEqual(errors, []);
  },
);

test("installation snippets validate URLs and escape HTML attributes", async () => {
  const result = await build({
    entryPoints: [join(root, "apps/dashboard/lib/installation.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
  });
  const { installationSnippet } = await import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
  );
  const options = {
    key: "pk_test_fixture",
    collector:
      'https://collector.example.com/v1/batch?q=" onerror="alert(1)&a=b',
    tracker: "https://example.com/tracker.js",
    consent: "pending",
    mode: "anonymous",
  };
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM(installationSnippet(options));
  const scripts = dom.window.document.querySelectorAll("script");
  assert.equal(scripts.length, 2);
  assert.equal(scripts[1].dataset.endpoint, options.collector);
  assert.equal(scripts[1].hasAttribute("onerror"), false);
  assert.equal(scripts[1].dataset.consent, "pending");
  assert.equal(scripts[1].dataset.projectKey, options.key);
  dom.window.close();
  for (const collector of [
    "javascript:alert(1)",
    "http://public.example.com/v1/batch",
    "https://user:password@example.com/v1/batch",
    "not a URL",
  ]) {
    assert.throws(() => installationSnippet({ ...options, collector }));
  }
  assert.throws(() => installationSnippet({ ...options, key: "sk_secret" }));
});
