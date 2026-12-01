import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { BookOpen, Code2, Server } from "lucide-react";
import { Brand } from "@/components/brand";
import { CodeBlock } from "@/components/docs/code-block";
import { Button } from "@/components/ui/button";
import { installationSnippet } from "@/lib/installation";

export const metadata: Metadata = {
  title: "Documentation",
  description: "Install Neksora and use the browser and Node.js SDKs to collect events, manage consent, and identify customers.",
};

const sections = [
  ["quick-start", "Quick start"],
  ["browser-installation", "Browser installation"],
  ["browser-package", "Browser package"],
  ["events", "Track events"],
  ["consent", "Consent & privacy"],
  ["identity", "Customer identity"],
  ["ecommerce", "Ecommerce"],
  ["node-sdk", "Node.js SDK"],
  ["reference", "Browser API reference"],
  ["troubleshooting", "Verify & troubleshoot"],
] as const;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-28 space-y-5 border-t pt-10">
      <h2 id={`${id}-title`} className="text-2xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-primary/20 bg-accent/40 p-4 text-sm leading-7">{children}</div>;
}

const browserMethods = [
  ["track(name, properties?)", "Record a custom event. Properties must be JSON-safe."],
  ["page(properties?)", "Record a page view for the current URL. Automatic page views are enabled by default."],
  ["ecommerce(name, properties)", "Validate and record a supported ecommerce event."],
  ["identify(userId, traits?)", "Associate a customer in identified mode. Call again after restoring authentication."],
  ["group(groupId, traits?)", "Associate an account in identified mode."],
  ["getSessionId() / getAnonymousId() / getUserId()", "Read existing in-memory IDs without allocating new ones. Wait until the script is loaded; await flush() after capture when using Web Locks."],
  ["setConsent(boolean) / optOut()", "Enable collection, or withdraw consent and clear pending events and identity."],
  ["reset()", "Discard unsent events, abort delivery, and clear visitor, customer, and group identity. Use on logout."],
  ["flush()", "Attempt a browser batch. Delivery failures are reported through diagnostics."],
  ["destroy()", "Stop the client, discard pending events, and remove listeners."],
  ["attachYouTube(player)", "Attach an existing YouTube API player. Package usage returns a detach function."],
];

export default function DocsPage() {
  return (
    <div className="min-h-dvh bg-background">
      <a href="#documentation" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-background focus:p-3">Skip to documentation</a>
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur">
        <nav aria-label="Main navigation" className="mx-auto flex min-h-20 max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <div className="flex flex-wrap items-center gap-5"><Brand /><span className="border-l pl-5 text-sm font-medium text-muted-foreground">Documentation</span></div>
          <Button asChild variant="outline"><Link href="/app">Open workspace</Link></Button>
        </nav>
      </header>
      <div className="mx-auto grid max-w-7xl gap-8 px-5 py-8 sm:px-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-14 lg:py-12">
        <aside className="min-w-0">
          <nav aria-label="Documentation sections" className="lg:sticky lg:top-28">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><BookOpen className="size-4" />Developer guide</p>
            <ul className="flex gap-1 overflow-x-auto pb-3 lg:flex-col lg:overflow-visible">
              {sections.map(([id, label]) => <li key={id} className="shrink-0"><a href={`#${id}`} className="block rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground">{label}</a></li>)}
            </ul>
            <p className="mt-5 hidden border-t pt-5 text-sm leading-6 text-muted-foreground lg:block">Start with the browser snippet for a website, or use the Node.js SDK for backend events.</p>
          </nav>
        </aside>
        <main id="documentation" className="min-w-0 max-w-4xl space-y-12 pb-12 text-base leading-8">
          <div>
            <p className="mb-3 text-sm font-medium text-primary">INSTALLATION & SDK USAGE</p>
            <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">Start collecting events.</h1>
            <p className="mt-5 max-w-2xl text-lg leading-8 text-muted-foreground">Connect your website or backend to Neksora. Install the SDK, send your first event, and check that it reaches your project.</p>
            <div className="mt-7 grid gap-3 sm:grid-cols-2">
              <a href="#browser-installation" className="rounded-xl border p-5 hover:border-primary"><Code2 className="mb-3 size-5 text-primary" /><span className="block font-semibold">Browser SDK</span><span className="text-sm text-muted-foreground">Page views, interactions, and customer identity.</span></a>
              <a href="#node-sdk" className="rounded-xl border p-5 hover:border-primary"><Server className="mb-3 size-5 text-primary" /><span className="block font-semibold">Node.js SDK</span><span className="text-sm text-muted-foreground">Events from your application backend.</span></a>
            </div>
          </div>

          <Section id="quick-start" title="Quick start">
            <ol className="list-decimal space-y-3 pl-6">
              <li>Open your workspace and create or select a project in the correct environment.</li>
              <li>Add your website’s exact allowed origin in project settings, including the scheme and port, such as <code>https://shop.example.com</code>.</li>
              <li>Open <strong>Install & verify</strong> to generate a public <code>pk_</code> collection key and a snippet configured for your project. Save the key; its raw value is shown only when created.</li>
              <li>Install the snippet, connect your consent manager, and visit an allowed page. Use <strong>Check collection</strong> and <strong>Live events</strong> to inspect delivery.</li>
            </ol>
            <Note>The tracking script URL serves JavaScript. The collector URL receives events and must include <code>/v1/batch</code>. Use your deployment’s URLs; the example.com addresses below are placeholders.</Note>
          </Section>

          <Section id="browser-installation" title="Install the browser script">
            <p>Add this to your HTML <code>&lt;head&gt;</code> once per page. Replace the public key, script URL, and collector URL with the values from Install & verify.</p>
            <CodeBlock label="HTML · browser installation" code={installationSnippet({ key: "pk_your_public_project_key", tracker: "https://cdn.example.com/tracker.js", collector: "https://events.example.com/v1/batch", mode: "anonymous", consent: "pending" })} />
            <p>The queue accepts calls before the script finishes loading. This example waits for consent; connect the callbacks in <a className="text-primary underline underline-offset-4" href="#consent">Consent & privacy</a> to start collecting. Events attempted while collection is paused are discarded.</p>
            <p>For a single-page app, load the snippet once in the root layout. Initial page views and History API navigation are tracked automatically. Avoid adding a manual page call for the same navigation.</p>
            <Note>Use HTTPS in production. HTTP is supported only on localhost or loopback for development. If you host the script yourself, build the repository with <code>npm run build</code> and serve <code>packages/sdk-web/dist/tracker.js</code> from your static host.</Note>
          </Section>

          <Section id="browser-package" title="Use the browser package">
            <p>The browser package is currently a local workspace package and has not been published to npm. In a repository workspace app, declare <code>"@neksora/sdk-web": "*"</code> in dependencies, install from the repository root, then build the SDK:</p>
            <CodeBlock label="Shell · build browser package" code={'npm install\nnpm run build --workspace @neksora/sdk-web'} />
            <p>Initialize on the client, such as in a React effect. Keep one client per application and call <code>destroy()</code> on teardown. Choose either the script or package installation for a page.</p>
            <CodeBlock label="TypeScript · browser client" code={`import { createAnalytics } from '@neksora/sdk-web';

const analytics = createAnalytics({
  projectKey: 'pk_your_public_project_key',
  endpoint: 'https://events.example.com/v1/batch',
  mode: 'anonymous',
  consent: 'pending',
  collectCampaigns: false,
  excludePaths: ['/account/private/'],
  onDiagnostic: ({ code, count, status }) => {
    console.info('Neksora delivery', { code, count, status });
  },
});

// Call when your consent manager grants analytics permission.
analytics.setConsent(true);
analytics.track('product_viewed', { product_id: 'sku-123' });
await analytics.flush();

// On application teardown:
analytics.destroy();`} />
            <p>The package is ESM-only. Browser initialization requires a secure context and modern browser APIs including <code>fetch</code>, <code>AbortController</code>, <code>TextEncoder</code>, and <code>crypto.randomUUID</code>.</p>
          </Section>

          <Section id="events" title="Track custom events">
            <p>Call <code>track</code> when an action completes. Use stable event names and JSON-safe properties: strings, numbers, booleans, null, arrays, and objects.</p>
            <CodeBlock label="JavaScript · custom events" code={`window.neksora('track', 'product_viewed', {
  product_id: 'sku-123',
  category: 'accessories',
  price: 49,
  currency: 'USD',
});

window.neksora('track', 'signup_completed', {
  plan: 'starter',
  source: 'pricing',
});

// Optional: record a manual page view when automatic page views are off.
window.neksora('page', { section: 'catalog' });`} />
            <p>Package usage is equivalent: <code>analytics.track(name, properties)</code>. Page views, sessions, engagement, 90% scroll depth, outbound links, and downloads are enabled by default. Forms, site search, video, page titles, device details, and UTM campaigns require configuration.</p>
            <CodeBlock label="TypeScript · optional browser measurement" code={`// Add these options to createAnalytics(), or a queued 'init' command.
const measurementOptions = {
  collectCampaigns: true,
  collectPageTitle: true,
  collectDeviceInfo: true,
  enhancedMeasurement: {
    scroll: [25, 50, 75, 90],
    outboundClicks: true,
    downloads: true,
    forms: true,
    siteSearch: { parameters: ['q', 'search'] },
    video: true,
  },
};`} />
            <p>For advanced script configuration, queue <code>window.neksora('init', options)</code> before the async script loads, with your key, endpoint, consent, and measurement options. A queued init takes precedence over the script’s data attributes.</p>
          </Section>

          <Section id="consent" title="Consent & privacy">
            <p>Start with <code>data-consent="pending"</code> or package option <code>consent: 'pending'</code> while your consent manager resolves the visitor’s choice. Reapply the saved choice on every page load; the SDK does not persist consent preferences.</p>
            <CodeBlock label="JavaScript · consent callbacks" code={`// When analytics permission is granted:
window.neksora('setConsent', true);

// When permission is denied or withdrawn:
window.neksora('setConsent', false);`} />
            <p>Omitting consent enables collection by default. DNT and Global Privacy Control still block collection. Withdrawal clears unsent events and stored identity and aborts in-flight delivery; events already received by the server require a separate deletion workflow.</p>
            <p>Anonymous mode uses no persistent visitor identifier or browser storage. Identified mode stores visitor and session data when collection is enabled. Anonymous mode does not make arbitrary event names or properties safe to contain personal data.</p>
            <p>Common sensitive property keys are redacted recursively. URLs omit queries, fragments, and credentials, but paths and custom values still need review. Use <code>redactKeys</code>, <code>propertyAllowlist</code>, and <code>excludePaths</code> to restrict collection. Add <code>data-neksora-ignore</code> or <code>data-neksora-sensitive</code> to exclude DOM subtrees from link, form, and media collectors.</p>
          </Section>

          <Section id="identity" title="Identify customers and accounts">
            <p>Enable identified collection in project settings and set <code>data-mode="identified"</code> or <code>mode: 'identified'</code>. Use the same immutable application user ID on every device, and identify again after restoring your application’s authenticated session.</p>
            <CodeBlock label="JavaScript · customer identity" code={`// After your application authenticates the customer:
window.neksora('identify', 'customer-123', { plan: 'growth' });
window.neksora('group', 'company-456', { plan: 'business' });

// Subsequent browser events use this identity.
window.neksora('track', 'report_created', { format: 'csv' });

// On logout, before another person uses the app:
window.neksora('reset');`} />
            <p><code>identify</code> and <code>group</code> do nothing in anonymous mode. Reset deliberately discards pending events to avoid carrying one user’s activity into another account.</p>
            <Note>Profile email is redacted by default. Collecting it requires the project’s separate <strong>Allow profile email</strong> permission and SDK option <code>collectUserEmail: true</code> (or <code>data-collect-user-email="true"</code>). Send it only as an identify trait; <code>email: null</code> removes the profile value. Email in ordinary event properties remains redacted.</Note>
          </Section>

          <Section id="ecommerce" title="Record ecommerce events">
            <p>Use the ecommerce helper for validated shopping events, including <code>view_item</code>, <code>add_to_cart</code>, <code>begin_checkout</code>, <code>purchase</code>, and <code>refund</code>.</p>
            <CodeBlock label="JavaScript · purchase event" code={`window.neksora('ecommerce', 'purchase', {
  transaction_id: 'order-123',
  currency: 'USD',
  value: 49,
  items: [
    { item_id: 'sku-123', item_name: 'Travel bag', price: 49, quantity: 1 },
  ],
});`} />
            <p>Purchase and refund events require a transaction ID. Items need an ID or name; quantities must be positive integers and monetary values finite and nonnegative. Include an uppercase three-letter currency whenever you supply value. Repeated calls create distinct events, so reconcile transactions by your business transaction ID.</p>
          </Section>

          <Section id="node-sdk" title="Send events from Node.js">
            <p>Use Node.js 22 or later. The Node SDK supports ESM, CommonJS, and TypeScript. It is not yet published to npm; workspace consumers can declare <code>"@neksora/sdk-node": "*"</code>. To generate a verified archive for another application, run these commands from the repository root:</p>
            <CodeBlock label="Shell · build and pack Node SDK" code={`npm install
npm run build --workspace @neksora/sdk-node
npm run sdk-node:check

# In your consuming application, install the generated archive:
npm install /absolute/path/to/neksora/dist/releases/npm/neksora-sdk-node-0.1.0.tgz`} />
            <p>A deployment administrator must issue a server credential scoped to your project and environment. On an initialized deployment with migrations applied and the updated worker and ingestion service running:</p>
            <CodeBlock label="Shell · create server credential" code={String.raw`go -C services/ingestion run ./cmd/admin --action server-key-create \
  --project PROJECT_UUID --environment test --name 'Application backend' \
  --expires-in 2160h`} />
            <Note>Save the returned <code>write_key</code> in your backend environment as <code>NEKSORA_SERVER_WRITE_KEY</code>. Keep it out of browser bundles and <code>NEXT_PUBLIC_*</code> variables. Server events use <code>/v1/server/batch</code>; browser public keys and the browser endpoint are separate.</Note>
            <CodeBlock label="TypeScript · server events" code={`import { createAnalytics } from '@neksora/sdk-node';

const writeKey = process.env.NEKSORA_SERVER_WRITE_KEY;
if (!writeKey) throw new Error('Missing NEKSORA_SERVER_WRITE_KEY');

const analytics = createAnalytics({
  writeKey,
  endpoint: 'https://events.example.com/v1/server/batch',
});

analytics.identify({ userId: 'customer-123', traits: { plan: 'growth' } });
analytics.track({
  userId: 'customer-123',
  event: 'payment_confirmed',
  properties: { transaction_id: 'order-123', value: 49, currency: 'USD' },
});

// Await delivery before a serverless invocation ends.
const result = await analytics.flush();
console.info('Delivery counts', result.accepted, result.suppressed);

// During application shutdown, after producers have stopped:
await analytics.shutdown();`} />
            <p>Pass identity on every server event; <code>identify()</code> emits an event without changing shared client state. Enable identified collection on the project to send identities. For an event without identity, pass <code>mode: 'anonymous'</code> and omit user, visitor, and group IDs. Pass <code>consent: false</code> to discard an individual call.</p>
            <p>The server SDK does not infer visitor device, page, session, timezone, or IP from the backend machine. Pass verified visitor context explicitly. To connect browser history, pass the browser’s UUID as <code>anonymousId</code> alongside the authenticated <code>userId</code>.</p>
            <p><code>flush()</code> drains the events queued at invocation and returns accepted and suppressed counts. Delivery failures reject with <code>DeliveryError</code> and retain unsent events. Inspect <code>code</code>, <code>status</code>, <code>retryAfterMs</code>, and <code>pending</code> before retrying. <code>shutdown()</code> seals the client and drains it; do not call it after every request on a shared client.</p>
            <p>Queues are in memory. For business-critical events, persist an event UUID and payload with the business transaction in an application outbox. Pass that UUID as <code>eventId</code> and reuse it with the same payload on retry.</p>
          </Section>

          <Section id="reference" title="Browser API reference">
            <p>Use <code>analytics.method(...args)</code> with the package, or <code>window.neksora('method', ...args)</code> with the script. Calls needing a return value must wait until the script has loaded.</p>
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-left text-sm leading-7">
                <caption className="sr-only">Browser SDK methods and behavior</caption>
                <thead className="bg-muted"><tr><th scope="col" className="px-4 py-3 font-semibold">Method</th><th scope="col" className="px-4 py-3 font-semibold">Behavior</th></tr></thead>
                <tbody>{browserMethods.map(([method, description]) => <tr key={method} className="border-t"><th scope="row" className="min-w-48 px-4 py-3 align-top font-normal"><code>{method}</code></th><td className="min-w-64 px-4 py-3 align-top text-muted-foreground">{description}</td></tr>)}</tbody>
              </table>
            </div>
            <p>Browser defaults: batches of 20 events, a 5-second flush interval, and a 500-event pending queue. Temporary network failures retry while the page stays open; delivery is best effort and pending events do not survive a reload.</p>
          </Section>

          <Section id="troubleshooting" title="Verify & troubleshoot">
            <ol className="list-decimal space-y-3 pl-6">
              <li>Visit the installed website on an allowed origin, grant analytics consent, and trigger a distinctive test event.</li>
              <li>In your browser’s Network panel, confirm the script loads and a POST reaches the configured <code>/v1/batch</code> URL. Default batching can take about five seconds.</li>
              <li>Open the project’s <strong>Install & verify</strong> screen and click <strong>Check collection</strong>. Inspect <strong>Live events</strong> for the event name and timestamp.</li>
            </ol>
            <div className="space-y-5">
              <div><h3 className="font-semibold">No network request</h3><p className="text-muted-foreground">Check consent, DNT/GPC, excluded paths, blocked scripts, and your content security policy. Allow the script host in script-src and the collector origin in connect-src. A localhost collector works only on the visitor’s own device.</p></div>
              <div><h3 className="font-semibold">Collector rejects events</h3><p className="text-muted-foreground">Check the key’s project and environment, key expiry or revocation, exact allowed origin, project enabled state, and identity permissions. For browser collection across origins, the collector must allow POST and OPTIONS with the Content-Type header.</p></div>
              <div><h3 className="font-semibold">Events accepted but not visible</h3><p className="text-muted-foreground">Acceptance and processing are separate steps. Confirm the worker is running, wait for processing, and check again. Collection verification includes earlier retained events; match your test event’s timestamp in Live events.</p></div>
              <div><h3 className="font-semibold">Duplicate page views or missing identity</h3><p className="text-muted-foreground">Install one client and avoid manual page calls alongside automatic page views. Identity needs identified mode, project permission, and a new identify call after authentication is restored.</p></div>
            </div>
          </Section>
          <footer className="border-t pt-6 text-sm text-muted-foreground">Need a project-specific snippet? <Link href="/app" className="font-medium text-primary underline underline-offset-4">Open Install & verify in your workspace</Link>.</footer>
        </main>
      </div>
    </div>
  );
}
