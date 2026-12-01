import { context, sanitize } from './privacy.js';
import { SessionManager } from './session.js';
import { EngagementTracker } from './engagement.js';
import { Measurement } from './measurement.js';
import { validateEcommerce } from './ecommerce.js';
import { subscribeNavigation } from './navigation.js';
import type { AnalyticsEvent, BatchPayload, Diagnostic, Properties, SDKOptions, EventContext, EcommerceEventName, EcommerceProperties, YouTubePlayer } from './types.js';
export type * from './types.js';

const MAX_BATCH_BYTES = 48_000;
type Pending = { event: AnalyticsEvent; attempts: number };

function positive(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function validateOptions(options: SDKOptions): void {
  for (const key of ['autoPageviews', 'sessionTracking', 'engagementTracking', 'collectCampaigns', 'collectTimezone',
    'collectPageTitle', 'collectDeviceInfo', 'collectUserEmail', 'hashRouting', 'trackQueryChanges'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') throw new Error(`${key} must be boolean`);
  }
  for (const key of ['excludePaths', 'redactKeys', 'propertyAllowlist'] as const) {
    if (options[key] !== undefined && (!Array.isArray(options[key]) || options[key]!.some((value) => typeof value !== 'string'))) throw new Error(`${key} must be a string array`);
  }
  const enhanced = options.enhancedMeasurement;
  if (enhanced === undefined || enhanced === false) return;
  if (!enhanced || typeof enhanced !== 'object' || Array.isArray(enhanced)) throw new Error('enhancedMeasurement must be false or an options object');
  for (const key of ['outboundClicks', 'downloads', 'forms', 'video'] as const) {
    if (enhanced[key] !== undefined && typeof enhanced[key] !== 'boolean') throw new Error(`${key} must be boolean`);
  }
  if (enhanced.scroll !== undefined && typeof enhanced.scroll !== 'boolean' && !Array.isArray(enhanced.scroll)) throw new Error('scroll must be boolean or a threshold array');
  if (Array.isArray(enhanced.scroll) && enhanced.scroll.some((n) => !Number.isFinite(n) || n <= 0 || n > 100)) throw new Error('Scroll thresholds must be within 1–100');
  if (enhanced.siteSearch !== undefined && typeof enhanced.siteSearch !== 'boolean') {
    const search = enhanced.siteSearch;
    if (!search || typeof search !== 'object' || Array.isArray(search) ||
        (search.parameters !== undefined && (!Array.isArray(search.parameters) || search.parameters.some((name) => typeof name !== 'string' || !name)))) throw new Error('Invalid siteSearch parameters');
  }
}

export class AnalyticsClient {
  private readonly options: SDKOptions;
  private readonly win: Window;
  private readonly storageKey: string;
  private readonly batchSize: number;
  private readonly interval: number;
  private readonly queueLimit: number;
  private readonly maxRetries: number;
  private readonly timeout: number;
  private queue: Pending[] = [];
  private consent: boolean;
  private destroyed = false;
  private anonymousId?: string;
  private persistentIdentity = false;
  private persistentAccount = false;
  private userId?: string;
  private groupId?: string;
  private generation = 0;
  private timer?: number;
  private retryAt = 0;
  private inFlight?: Promise<void>;
  private controller?: AbortController;
  private lastPage = '';
  private pageContext?: EventContext;
  private newVisitor = false;
  private sessions: SessionManager;
  private measurement?: Measurement;
  private engagement?: EngagementTracker;
  private syncing = false;
  private captures = 0;
  private pendingCapture: Promise<unknown> = Promise.resolve();
  private readonly cleanup: (() => void)[] = [];

  constructor(options: SDKOptions, browser?: Window) {
    if (!browser && typeof window === 'undefined') throw new Error('Initialize analytics in the browser only');
    this.win = browser ?? window;
    validateOptions(options);
    if (!options.projectKey?.trim()) throw new Error('projectKey is required');
    const endpoint = new URL(options.endpoint);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if ((endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:')) || endpoint.username || endpoint.password || endpoint.hash) {
      throw new Error('endpoint must use HTTPS (HTTP is allowed on localhost) without credentials or a fragment');
    }
    if (options.mode && !['anonymous', 'identified'].includes(options.mode)) throw new Error('Invalid privacy mode');
    if (options.consent !== undefined && options.consent !== 'pending' && typeof options.consent !== 'boolean') throw new Error('consent must be a boolean or pending');
    this.options = { ...options, endpoint: endpoint.href, mode: options.mode ?? 'anonymous',
      propertyAllowlist: options.propertyAllowlist && [...options.propertyAllowlist],
      redactKeys: options.redactKeys && [...options.redactKeys] };
    this.batchSize = positive(options.batchSize, 20, 'batchSize');
    this.interval = positive(options.flushIntervalMs, 5000, 'flushIntervalMs');
    this.queueLimit = positive(options.maxQueueSize, 500, 'maxQueueSize');
    this.timeout = positive(options.requestTimeoutMs, 10_000, 'requestTimeoutMs');
    this.maxRetries = options.maxRetries ?? 5;
    if (!Number.isSafeInteger(this.maxRetries) || this.maxRetries < 0 || this.maxRetries > 20) throw new Error('maxRetries must be an integer between 0 and 20');
    this.storageKey = `neksora:${encodeURIComponent(endpoint.origin)}:${encodeURIComponent(options.projectKey)}:visitor`;
    this.sessions = new SessionManager(this.win, this.storageKey + ':session',
      positive(options.sessionTimeoutMs, 30 * 60_000, 'sessionTimeoutMs'), () => this.diagnostic('storage_unavailable'));
    const engagementInterval = positive(options.engagementIntervalMs, 10_000, 'engagementIntervalMs');
    const idleTimeout = positive(options.engagementIdleTimeoutMs, 60_000, 'engagementIdleTimeoutMs');
    const enhanced = this.options.enhancedMeasurement;
    this.consent = options.consent === undefined || options.consent === true;
    if (options.consent === false) this.setConsent(false);
    else if (this.privacySignalBlocked()) this.removeIdentity();
    if (enhanced !== false) {
      this.measurement = new Measurement(this.win, enhanced ?? {}, () => this.allowed(),
        (name, props) => this.enqueue('track', name, props, true),
        () => this.sessions.active()?.id ?? 'page');
      this.cleanup.push(() => this.measurement?.destroy());
    }
    if (options.engagementTracking !== false) {
      this.engagement = new EngagementTracker(this.win, () => this.allowed(),
        (milliseconds) => this.recordEngagement(milliseconds), engagementInterval, idleTimeout);
      this.cleanup.push(() => this.engagement?.destroy());
    }
    this.cleanup.push(subscribeNavigation(this.win, () => this.navigation()));
    this.navigation();
    const online = () => { void this.flush(); };
    const leave = () => { if (this.captures) void this.pendingCapture.then(() => this.deliver(true)); else void this.deliver(true); };
    const hidden = () => { if (this.win.document.visibilityState === 'hidden') leave(); };
    const pagehide = leave;
    const storage = (event: StorageEvent) => {
      if (event.key !== null && ![this.storageKey, this.storageKey + ':consent', this.storageKey + ':account'].includes(event.key)) return;
      this.synchronizeIdentity();
    };
    this.win.addEventListener('online', online);
    this.win.addEventListener('pagehide', pagehide);
    this.win.addEventListener('storage', storage);
    this.win.document.addEventListener('visibilitychange', hidden);
    this.cleanup.push(() => {
      this.win.removeEventListener('online', online);
      this.win.removeEventListener('pagehide', pagehide);
      this.win.removeEventListener('storage', storage);
      this.win.document.removeEventListener('visibilitychange', hidden);
    });
  }

  /** Read only: getters never allocate identity or start a session. */
  getSessionId(): string | undefined { return this.allowed() ? this.sessions.active()?.id : undefined; }
  getAnonymousId(): string | undefined { return this.allowed() && this.options.mode === 'identified' ? this.anonymousId : undefined; }
  getUserId(): string | undefined { return this.allowed() && this.options.mode === 'identified' ? this.userId : undefined; }

  track(name: string, properties: Properties = {}): void { this.enqueue('track', name, properties); }
  page(properties: Properties = {}): void {
    this.enqueue('page', '$pageview', properties);
    this.measurement?.search();
  }

  ecommerce(name: EcommerceEventName, properties: EcommerceProperties): void {
    if (!this.allowed()) return;
    this.enqueue('track', name, validateEcommerce(name, properties));
  }

  /** Attach an existing, host-owned YouTube IFrame API player after consent. */
  attachYouTube(player: YouTubePlayer): () => void {
    if (!this.allowed() || !this.measurement) return () => {};
    return this.measurement.attachYouTube(player);
  }

  identify(userId: string, traits: Properties = {}): void {
    if (!this.allowed() || this.options.mode !== 'identified') return;
    this.validateID(userId);
    if (!traits || typeof traits !== 'object' || Array.isArray(traits) || Object.getPrototypeOf(traits) !== Object.prototype) throw new Error('Properties must be a plain JSON object');
    // Validate before changing account state or clearing pending events.
    sanitize(traits, this.options, true);
    let previous = this.userId;
    try { previous ??= this.win.localStorage.getItem(this.storageKey + ':account') ?? undefined; } catch { /* Memory fallback. */ }
    if (previous && previous !== userId) this.reset();
    // Initialize the visitor before writing its account binding.
    this.identity();
    try { this.win.localStorage.setItem(this.storageKey + ':account', userId); this.persistentAccount = true; } catch { this.persistentAccount = false; }
    this.userId = userId;
    this.enqueue('identify', '$identify', traits);
  }

  group(groupId: string, traits: Properties = {}): void {
    if (!this.allowed() || this.options.mode !== 'identified') return;
    this.validateID(groupId);
    this.groupId = groupId;
    this.enqueue('group', '$group', traits);
  }

  /** Purge pending events and identity, for example when a customer logs out. */
  reset(): void {
    if (this.destroyed) return;
    this.clear();
    this.removeIdentity();
    this.lastPage = '';
    this.pageContext = undefined;
    this.measurement?.reset();
    this.engagement?.reset();
  }

  setConsent(granted: boolean): void {
    if (typeof granted !== 'boolean') throw new Error('consent must be a boolean');
    if (this.destroyed) return;
    this.consent = granted;
    if (this.options.mode === 'identified') {
      try {
        if (granted) this.win.localStorage.removeItem(this.storageKey + ':consent');
        else this.win.localStorage.setItem(this.storageKey + ':consent', 'denied');
      } catch { this.diagnostic('storage_unavailable'); }
    }
    if (!granted) {
      this.clear();
      this.removeIdentity();
      this.lastPage = '';
      this.pageContext = undefined;
      this.measurement?.reset();
      this.engagement?.reset();
    } else {
      this.engagement?.reset();
      this.navigation();
    }
  }

  optOut(): void { this.setConsent(false); }

  /** Attempt a single bounded batch; remaining events are scheduled automatically. */
  flush(): Promise<void> {
    const send = () => { this.engagement?.capture(); return this.deliver(false); };
    return this.captures ? this.pendingCapture.then(send) : send();
  }

  /** Stop listeners/timers and discard pending events. Call flush first if needed. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clear();
    for (const stop of this.cleanup.splice(0)) stop();
  }

  private validateID(value: string): void {
    if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/.test(value) || new TextEncoder().encode(value).length > 256) throw new Error('ID must be a non-empty string of at most 256 UTF-8 bytes');
  }

  private privacySignalBlocked(): boolean {
    const nav = this.win.navigator as Navigator & { globalPrivacyControl?: boolean };
    return nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
  }

  private synchronizeIdentity(): void {
    if (this.options.mode !== 'identified' || !this.consent || this.destroyed) return;
    try {
      const denied = this.win.localStorage.getItem(this.storageKey + ':consent') === 'denied';
      const visitor = this.win.localStorage.getItem(this.storageKey);
      const account = this.win.localStorage.getItem(this.storageKey + ':account');
      if (denied || (this.persistentIdentity && this.anonymousId && visitor !== this.anonymousId) || (this.persistentAccount && this.userId && account !== this.userId)) {
        if (denied) this.consent = false;
        this.clear();
        this.anonymousId = this.userId = this.groupId = undefined;
        this.persistentIdentity = this.persistentAccount = false;
        this.newVisitor = false;
        this.lastPage = '';
        this.pageContext = undefined;
        this.sessions.clear(false);
        this.measurement?.reset();
        this.engagement?.reset();
      }
    } catch { /* Identity remains memory-only when storage is unavailable. */ }
  }

  private privacyAllowed(): boolean {
    if (!this.consent || this.destroyed) return false;
    this.synchronizeIdentity();
    return !this.destroyed && this.consent && !this.privacySignalBlocked();
  }

  private allowed(): boolean {
    const path = this.win.location.pathname;
    if (this.options.excludePaths?.some((rule) => path === rule || (rule.endsWith('/') && path.startsWith(rule)))) return false;
    return this.privacyAllowed();
  }

  private diagnostic(code: Diagnostic['code'], count = 1, status?: number): void {
    if (count < 1) return;
    try { this.options.onDiagnostic?.({ code, count, ...(status === undefined ? {} : { status }) }); } catch { /* Host callbacks cannot interrupt collection. */ }
  }

  private navigation(): void {
    if (!this.allowed()) {
      this.engagement?.reset();
      this.lastPage = '';
      this.pageContext = undefined;
      this.measurement?.reset();
      return;
    }
    const changed = this.updatePage();
    if (changed && this.options.autoPageviews !== false) this.enqueue('page', '$pageview', {});
    if (changed) this.measurement?.pageChanged();
    else this.measurement?.search();
  }

  private updatePage(): boolean {
    if (this.syncing) return false;
    const url = new URL(this.win.location.href);
    const key = url.origin + url.pathname + (this.options.trackQueryChanges ? url.search : '') +
      (this.options.hashRouting ? url.hash.split('?')[0] : '');
    if (key === this.lastPage) {
      const referrer = this.pageContext?.page.referrer;
      this.pageContext = context(this.win, this.options, referrer);
      if (referrer) this.pageContext.page.referrer = referrer;
      return false;
    }
    this.syncing = true;
    try {
      this.engagement?.capture();
      const previous = this.pageContext?.page.url;
      this.pageContext = context(this.win, this.options, previous);
      // Retain a sanitized virtual referrer for hash routes as well.
      if (previous) this.pageContext.page.referrer = previous;
      this.lastPage = key;
      this.engagement?.reset();
      return true;
    } finally { this.syncing = false; }
  }

  private recordEngagement(milliseconds: number): void {
    if (!this.allowed() || !this.pageContext) return;
    const session = this.sessions.active();
    if (this.options.sessionTracking !== false && !session) return;
    const visitorType = this.sessions.visitorType();
    const page = { ...this.pageContext, ...(session ? { session } : {}), ...(visitorType ? { visitor_type: visitorType } : {}) };
    this.record('track', 'user_engagement', { engagement_time_msec: Math.round(milliseconds) }, page, true);
  }

  private identity(): string {
    if (this.anonymousId) return this.anonymousId;
    try {
      const saved = this.win.localStorage.getItem(this.storageKey);
      if (saved && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(saved)) this.anonymousId = saved;
    } catch { this.diagnostic('storage_unavailable'); }
    if (!this.anonymousId) { this.anonymousId = this.win.crypto.randomUUID(); this.newVisitor = true; }
    try { this.win.localStorage.setItem(this.storageKey, this.anonymousId); this.persistentIdentity = true; }
    catch { this.persistentIdentity = false; this.diagnostic('storage_unavailable'); }
    return this.anonymousId;
  }

  private removeIdentity(): void {
    this.anonymousId = this.userId = this.groupId = undefined;
    this.persistentIdentity = this.persistentAccount = false;
    this.newVisitor = false;
    this.sessions.clear(this.options.mode === 'identified');
    if (this.options.mode !== 'identified') return;
    try { this.win.localStorage.removeItem(this.storageKey); this.win.localStorage.removeItem(this.storageKey + ':account'); }
    catch { this.diagnostic('storage_unavailable'); }
  }

  private enqueue(type: AnalyticsEvent['type'], name: string, properties: Properties, builtIn = false): void {
    if (!this.allowed()) return;
    if (typeof name !== 'string' || !name.trim() || new TextEncoder().encode(name).length > 200) throw new Error('Event name must contain 1–200 UTF-8 bytes');
    if (!properties || typeof properties !== 'object' || Array.isArray(properties) || Object.getPrototypeOf(properties) !== Object.prototype) {
      throw new Error('Properties must be a plain JSON object');
    }
    const cleanProperties = sanitize(properties, builtIn ? { ...this.options, propertyAllowlist: undefined } : this.options, type === 'identify');
    this.updatePage();
    const page = JSON.parse(JSON.stringify(this.pageContext ?? context(this.win, this.options))) as EventContext;
    const identity = { userId: this.userId, groupId: this.groupId };
    const generation = this.generation;
    const capture = () => {
      if (!this.allowed() || generation !== this.generation) return;
      this.captureEvent(type, name, cleanProperties, page, builtIn, identity);
    };
    const locks = this.win.navigator.locks;
    if (this.options.mode === 'identified' && locks) {
      if (this.captures + this.queue.length >= this.queueLimit) { this.diagnostic('dropped'); return; }
      this.captures++;
      const next = this.pendingCapture.then(() => locks.request(this.storageKey, () => {
        if (generation === this.generation) capture();
      }));
      this.pendingCapture = next.catch(() => this.diagnostic('dropped')).finally(() => { this.captures--; });
    } else capture();
  }

  private captureEvent(type: AnalyticsEvent['type'], name: string, properties: Properties, page: EventContext, builtIn: boolean, identity: { userId?: string; groupId?: string }): void {
    const generation = this.generation;
    const eventContext: EventContext = { ...page };
    const visitor = this.options.mode === 'identified' ? this.identity() : undefined;
    if (this.options.sessionTracking !== false) {
      const session = this.sessions.touch(page, visitor, this.newVisitor);
      this.newVisitor = false;
      eventContext.session = session.context;
      if (session.visitorType) eventContext.visitor_type = session.visitorType;
      if (session.firstVisit) this.record('track', 'first_visit', {}, eventContext, true, identity, generation);
      if (session.started) this.record('track', 'session_start', {}, eventContext, true, identity, generation);
    }
    this.record(type, name, properties, eventContext, builtIn, identity, generation);
  }

  private record(type: AnalyticsEvent['type'], name: string, properties: Properties, eventContext: EventContext, builtIn: boolean, identity: { userId?: string; groupId?: string } = { userId: this.userId, groupId: this.groupId }, generation = this.generation): void {
    if (!this.allowed() || generation !== this.generation) return;
    if (this.queue.length >= this.queueLimit) { this.diagnostic('dropped'); return; }
    const event: AnalyticsEvent = {
      schema_version: 1,
      event_id: this.win.crypto.randomUUID(), timestamp: new Date().toISOString(),
      type, name, mode: this.options.mode!, consent: { analytics: true },
      properties,
      context: eventContext,
    };
    if (this.options.mode === 'identified') {
      event.anonymous_id = this.identity();
      if (identity.userId) event.user_id = identity.userId;
      if (identity.groupId) event.group_id = identity.groupId;
    }
    // Snapshot before enqueue; later navigation/session updates cannot mutate queued events.
    const snapshot = JSON.parse(JSON.stringify(event)) as AnalyticsEvent;
    if (this.bytes(this.payload([snapshot])) > MAX_BATCH_BYTES) { this.diagnostic('dropped'); return; }
    this.queue.push({ event: snapshot, attempts: 0 });
    if (this.queue.length >= this.batchSize) void this.deliver(false);
    else this.schedule();
  }

  private payload(events: AnalyticsEvent[]): string {
    const payload: BatchPayload = {
      project_key: this.options.projectKey, sent_at: new Date().toISOString(),
      sdk: { name: '@neksora/sdk-web', version: '0.2.0' }, events,
    };
    return JSON.stringify(payload);
  }

  private bytes(body: string): number { return new TextEncoder().encode(body).byteLength; }

  private clear(): void {
    this.generation++;
    this.queue = [];
    this.retryAt = 0;
    this.controller?.abort();
    if (this.timer !== undefined) this.win.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    if (this.timer !== undefined || !this.queue.length || !this.allowed()) return;
    const delay = Math.max(this.interval, this.retryAt - Date.now());
    this.timer = this.win.setTimeout(() => {
      this.timer = undefined;
      // Delivery must not create new engagement events. Engagement has its own
      // timer; calling flush here can otherwise keep rescheduling itself.
      void this.deliver(false);
    }, Math.min(delay, 2_147_483_647));
  }

  private deliver(keepalive: boolean): Promise<void> {
    if (!this.allowed()) { this.clear(); if (this.privacySignalBlocked()) this.removeIdentity(); return Promise.resolve(); }
    if (this.inFlight) return this.inFlight;
    if (!this.queue.length) return Promise.resolve();
    if (this.win.navigator.onLine === false || Date.now() < this.retryAt) {
      this.schedule();
      return Promise.resolve();
    }
    if (this.timer !== undefined) this.win.clearTimeout(this.timer);
    this.timer = undefined;
    const batch: Pending[] = [];
    while (this.queue.length && batch.length < this.batchSize) {
      const next = this.queue[0]!;
      if (this.bytes(this.payload([...batch.map((item) => item.event), next.event])) > MAX_BATCH_BYTES) break;
      batch.push(this.queue.shift()!);
    }
    if (!batch.length) { this.queue.shift(); this.diagnostic('dropped'); this.schedule(); return Promise.resolve(); }
    const generation = this.generation;
    this.controller = new AbortController();
    const controller = this.controller;
    this.inFlight = this.send(batch, generation, controller, keepalive).finally(() => {
      this.inFlight = undefined;
      if (this.controller === controller) this.controller = undefined;
      this.schedule();
    });
    return this.inFlight;
  }

  private async send(batch: Pending[], generation: number, controller: AbortController, keepalive: boolean): Promise<void> {
    const timeout = this.win.setTimeout(() => controller.abort(), this.timeout);
    let status: number | undefined;
    let retryAfter = 0;
    let retry = true;
    try {
      const response = await this.win.fetch(this.options.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: this.payload(batch.map((item) => item.event)),
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        signal: controller.signal, keepalive,
      });
      if (generation !== this.generation) return;
      status = response.status;
      if (response.ok) { this.retryAt = 0; this.diagnostic('sent', batch.length, status); return; }
      retry = status === 408 || status === 429 || status >= 500;
      const header = response.headers.get('Retry-After');
      if (header) {
        const seconds = Number(header);
        retryAfter = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
        if (!Number.isFinite(retryAfter)) retryAfter = 0;
      }
    } catch { /* Network and timeout failures are retried with the same event IDs. */ }
    finally { this.win.clearTimeout(timeout); }
    if (generation !== this.generation || !this.allowed()) return;
    const remaining = retry ? batch.filter((item) => ++item.attempts <= this.maxRetries) : [];
    this.diagnostic('dropped', batch.length - remaining.length, status);
    if (!remaining.length) return;
    const room = Math.max(0, this.queueLimit - this.queue.length);
    const accepted = remaining.slice(0, room);
    if (accepted.length < remaining.length) this.diagnostic('dropped', remaining.length - accepted.length, status);
    this.queue.unshift(...accepted);
    const backoff = Math.min(60_000, 1000 * 2 ** (remaining[0]!.attempts - 1)) * (0.8 + Math.random() * 0.4);
    this.retryAt = Date.now() + Math.max(backoff, Math.max(0, retryAfter));
    this.diagnostic('retry', accepted.length, status);
  }
}

export function createAnalytics(options: SDKOptions): AnalyticsClient {
  return new AnalyticsClient(options);
}
