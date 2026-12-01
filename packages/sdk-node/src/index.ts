import { setTimeout as delay } from 'node:timers/promises';
import { bytes, event } from './validation.js';
import type { Diagnostic, FlushResult, GroupEvent, IdentifyEvent, SDKOptions, TrackEvent, WireEvent } from './types.js';
export type * from './types.js';

export class DeliveryError extends Error {
  constructor(public readonly code: string, public readonly status?: number, public readonly retryAfterMs?: number) {
    super(`Neksora delivery failed: ${code}${status === undefined ? '' : ` (HTTP ${status})`}`); this.name = 'DeliveryError';
  }
}
const payload = (events: WireEvent[]): string => JSON.stringify({ sent_at: new Date().toISOString(), sdk: { name: '@neksora/sdk-node', version: '0.1.0' }, events });
function integer(value: number | undefined, fallback: number, min: number, max: number, label: string): number {
  const number = value ?? fallback;
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new TypeError(`Invalid ${label}`);
  return number;
}
export class AnalyticsClient {
  #options: SDKOptions;
  #endpoint: string;
  #queue: { sequence: number; event: WireEvent }[] = [];
  #sequence = 0;
  #serial: Promise<void> = Promise.resolve();
  #timer?: ReturnType<typeof setTimeout>;
  #automatic?: Promise<FlushResult>;
  #shutdown?: Promise<FlushResult>;
  #closing = false;
  #closed = false;
  #notBefore = 0;
  readonly #batchSize: number;
  readonly #queueLimit: number;
  readonly #batchBytes: number;
  readonly #interval: number;
  readonly #requestTimeout: number;
  readonly #retries: number;
  readonly #retryBase: number;
  readonly #flushTimeout: number;

  constructor(options: SDKOptions) {
    if (options.collectUserEmail !== undefined && typeof options.collectUserEmail !== 'boolean') throw new TypeError('collectUserEmail must be boolean');
    if (!options || typeof options.writeKey !== 'string' || !/^sk_[\da-f]{64}$/.test(options.writeKey)) throw new TypeError('A server write key is required');
    let endpoint: URL;
    try { endpoint = new URL(options.endpoint); } catch { throw new TypeError('Invalid ingestion endpoint'); }
    if ((endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname))) || endpoint.username || endpoint.password || endpoint.hash || endpoint.search || !endpoint.pathname.endsWith('/v1/server/batch')) throw new TypeError('Endpoint must be the authenticated HTTPS /v1/server/batch URL (HTTP allowed on loopback)');
    for (const key of ['redactKeys','propertyAllowlist'] as const) if (options[key] !== undefined && (!Array.isArray(options[key]) || options[key]!.some((item) => typeof item !== 'string'))) throw new TypeError(`Invalid ${key}`);
    if (options.onDiagnostic !== undefined && typeof options.onDiagnostic !== 'function') throw new TypeError('Invalid onDiagnostic');
    Object.defineProperty(this, Symbol.for('nodejs.util.inspect.custom'), { value: () => this.toJSON() });
    this.#options = { ...options, redactKeys: options.redactKeys && [...options.redactKeys], propertyAllowlist: options.propertyAllowlist && [...options.propertyAllowlist] };
    this.#endpoint = endpoint.href;
    this.#batchSize = integer(options.batchSize, 50, 1, 100, 'batchSize');
    this.#queueLimit = integer(options.maxQueueSize, 1000, 1, 100000, 'maxQueueSize');
    this.#batchBytes = integer(options.maxBatchBytes, 262144, 1024, 524288, 'maxBatchBytes');
    this.#interval = integer(options.flushIntervalMs, 5000, 1, 300000, 'flushIntervalMs');
    this.#requestTimeout = integer(options.requestTimeoutMs, 10000, 1, 30000, 'requestTimeoutMs');
    this.#retries = integer(options.maxRetries, 3, 0, 10, 'maxRetries');
    this.#retryBase = integer(options.retryBaseDelayMs, 1000, 1, 60000, 'retryBaseDelayMs');
    this.#flushTimeout = integer(options.flushTimeoutMs, 30000, 1, 300000, 'flushTimeoutMs');
  }
  // Private fields and explicit inspection prevent accidental credential dumps.
  toJSON(): object { return { sdk: '@neksora/sdk-node', pending: this.pending, closed: this.#closed }; }
  get pending(): number { return this.#queue.length; }
  track(input: TrackEvent): string | undefined { return this.#enqueue('track', input?.event, input, input?.properties); }
  identify(input: IdentifyEvent): string | undefined { return this.#enqueue('identify', '$identify', input, input?.traits); }
  group(input: GroupEvent): string | undefined { return this.#enqueue('group', '$group', input, input?.traits); }
  #enqueue(type: WireEvent['type'], name: string, input: TrackEvent | IdentifyEvent | GroupEvent, properties: TrackEvent['properties']): string | undefined {
    if (this.#closing || this.#closed) throw new Error('Analytics client is shutting down');
    const snapshot = event(type, name, input, properties, this.#options);
    if (!snapshot) return undefined;
    if (bytes(payload([snapshot])) > this.#batchBytes) throw new RangeError('Event exceeds the configured batch byte limit');
    if (this.#queue.length >= this.#queueLimit) throw new RangeError('Analytics queue is full; flush before adding events');
    if (this.#queue.some((entry) => entry.event.event_id === snapshot.event_id)) throw new TypeError('Event ID is already queued');
    this.#queue.push({ sequence: ++this.#sequence, event: snapshot });
    if (this.#queue.length >= this.#batchSize) this.#autoFlush(); else this.#schedule();
    return snapshot.event_id;
  }
  #schedule(): void {
    if (this.#timer || this.#closing || !this.pending) return;
    this.#timer = setTimeout(() => { this.#timer = undefined; this.#autoFlush(); }, this.#interval);
    this.#timer.unref();
  }
  #autoFlush(): void {
    if (this.#automatic || this.#closing) return;
    this.#automatic = this.flush();
    void this.#automatic.then(() => { this.#automatic = undefined; this.#schedule(); }, () => { this.#automatic = undefined; });
  }
  #diagnostic(diagnostic: Diagnostic): void { try { this.#options.onDiagnostic?.(diagnostic); } catch { /* Application callbacks cannot break delivery. */ } }
  /** Drain every event queued at invocation, in bounded batches. New events stay independent. */
  flush(): Promise<FlushResult> {
    if (this.#closed) return Promise.resolve({ accepted: 0, suppressed: 0 });
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = undefined; }
    const target = this.#sequence;
    const deadline = Date.now() + this.#flushTimeout;
    const operation = this.#serial.then(() => this.#drain(target, deadline));
    this.#serial = operation.then(() => undefined, () => undefined);
    return operation;
  }
  /** Stop accepting calls, drain all queued events, and close. Failed shutdown can be retried. */
  shutdown(): Promise<FlushResult> {
    if (this.#shutdown) return this.#shutdown;
    this.#closing = true;
    this.#shutdown = this.flush().then((result) => { this.#closed = true; return result; }, (error: unknown) => { this.#shutdown = undefined; throw error; });
    return this.#shutdown;
  }
  async #wait(milliseconds: number, deadline: number, status?: number): Promise<void> {
    if (milliseconds >= deadline - Date.now()) throw new DeliveryError('flush_deadline', status, milliseconds);
    if (milliseconds > 0) await delay(milliseconds);
  }
  async #drain(target: number, deadline: number): Promise<FlushResult> {
    const result: FlushResult = { accepted: 0, suppressed: 0 };
    while (this.#queue.length && this.#queue[0]!.sequence <= target) {
      const batch: WireEvent[] = [];
      for (const entry of this.#queue) {
        if (entry.sequence > target || batch.length >= this.#batchSize) break;
        if (bytes(payload([...batch, entry.event])) > this.#batchBytes) break;
        batch.push(entry.event);
      }
      try {
        const delivered = await this.#send(batch, deadline);
        this.#queue.splice(0, batch.length);
        result.accepted += delivered.accepted; result.suppressed += delivered.suppressed;
        this.#diagnostic({ code: 'accepted', count: batch.length, ...delivered, status: 202 });
      } catch (error) {
        this.#diagnostic({ code: 'failed', count: batch.length, ...(error instanceof DeliveryError && error.status !== undefined ? { status: error.status } : {}) });
        throw error;
      }
    }
    return result;
  }
  async #send(events: WireEvent[], deadline: number): Promise<FlushResult> {
    for (let attempt = 0; ; attempt++) {
      await this.#wait(Math.max(0, this.#notBefore - Date.now()), deadline);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new DeliveryError('flush_deadline');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.min(this.#requestTimeout, remaining));
      let response: Response | undefined;
      let result: FlushResult | undefined;
      let invalidResponse = false;
      try {
        response = await fetch(this.#endpoint, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.#options.writeKey}` }, body: payload(events), signal: controller.signal });
        if (response.status === 202) {
          const reader = response.body?.getReader();
          if (!reader) throw new Error('Empty response');
          const chunks: Uint8Array[] = []; let size = 0;
          try {
            for (;;) {
              const part = await reader.read(); if (part.done) break;
              size += part.value.length;
              if (size > 8192) { invalidResponse = true; await reader.cancel(); throw new Error('Oversized response'); }
              chunks.push(part.value);
            }
          } finally { reader.releaseLock(); }
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Partial<FlushResult>;
          if (Number.isSafeInteger(data.accepted) && Number.isSafeInteger(data.suppressed) && data.accepted! >= 0 && data.suppressed! >= 0 && data.accepted! + data.suppressed! === events.length) result = { accepted: data.accepted!, suppressed: data.suppressed! };
          else invalidResponse = true;
        } else { await response.body?.cancel(); }
      } catch { /* Do not expose URLs, credentials, response bodies or fetch causes. */ }
      finally { clearTimeout(timeout); }
      if (result) return result;
      if (invalidResponse) throw new DeliveryError('invalid_acceptance_response', response?.status);
      const status = response?.status;
      const retryable = status === undefined || status === 202 || status === 408 || status === 429 || status >= 500;
      const retryAfter = response?.headers.get('Retry-After');
      const serverDelay = retryAfter === null || retryAfter === undefined ? 0 : /^\d+(\.\d+)?$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - Date.now());
      const backoff = Math.min(60000, this.#retryBase * 2 ** attempt) * (0.8 + Math.random() * 0.4);
      const wait = Math.max(Number.isFinite(serverDelay) ? serverDelay : 0, backoff);
      if (retryable) this.#notBefore = Date.now() + wait;
      if (!retryable || attempt >= this.#retries) throw new DeliveryError(status === undefined ? 'network_or_timeout' : 'http_error', status, retryable ? wait : undefined);
      this.#diagnostic({ code: 'retry', count: events.length, ...(status !== undefined ? { status } : {}) });
    }
  }
}
export function createAnalytics(options: SDKOptions): AnalyticsClient { return new AnalyticsClient(options); }
