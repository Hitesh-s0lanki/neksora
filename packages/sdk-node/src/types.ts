export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type Properties = Record<string, JsonValue>;
export interface EventContext {
  page?: { url: string; referrer?: string; title?: string };
  timezone?: string;
  /** Minutes east of UTC; pass visitor context explicitly. */
  timezone_offset_minutes?: number;
  language?: string;
  campaign?: Record<string, string>;
  device?: {
    browser: string; os: string; type: 'mobile' | 'tablet' | 'desktop';
    viewport_width: number; viewport_height: number;
    browser_version?: string; os_version?: string; screen_width?: number;
    screen_height?: number; pixel_ratio?: number; touch?: boolean;
  };
  session?: { id: string; number: number; started_at: string; landing_page: string; referrer?: string; campaign?: Record<string, string> };
  visitor_type?: 'new' | 'returning';
}
export type Identity =
  | { mode?: 'identified'; userId: string; anonymousId?: string; groupId?: string }
  | { mode?: 'identified'; anonymousId: string; userId?: string; groupId?: string }
  | { mode: 'anonymous'; userId?: never; anonymousId?: never; groupId?: never };
export interface EventOptions {
  /** Persist an application-generated UUID with the business operation for retries. */
  eventId?: string;
  timestamp?: Date | string;
  context?: EventContext;
  /** Transient visitor IP used only for ingestion geolocation; not stored. */
  clientIP?: string;
  /** false discards this call before collecting data. Defaults to true. */
  consent?: boolean;
}
export type TrackEvent = Identity & EventOptions & { event: string; properties?: Properties };
export type IdentifyEvent = EventOptions & { userId: string; anonymousId?: string; traits?: Properties };
export type GroupEvent = Identity & EventOptions & { groupId: string; traits?: Properties };
export interface Diagnostic {
  code: 'accepted' | 'retry' | 'failed'; count: number; status?: number;
  accepted?: number; suppressed?: number;
}
export interface SDKOptions {
  writeKey: string;
  /** Permit email only on identify traits; also requires server project permission. */
  collectUserEmail?: boolean;
  /** Exact HTTPS collection URL, e.g. https://events.example/v1/server/batch. */
  endpoint: string;
  batchSize?: number;
  maxQueueSize?: number;
  maxBatchBytes?: number;
  flushIntervalMs?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  /** Bounds a complete flush/shutdown, including Retry-After waits. */
  flushTimeoutMs?: number;
  redactKeys?: readonly string[];
  propertyAllowlist?: readonly string[];
  onDiagnostic?: (diagnostic: Diagnostic) => void;
}
export interface WireEvent {
  schema_version: 1; event_id: string; timestamp: string;
  type: 'track' | 'identify' | 'group'; name: string; mode: 'anonymous' | 'identified';
  consent: { analytics: true }; properties: Properties; context: EventContext;
  user_id?: string; anonymous_id?: string; group_id?: string; client_ip?: string;
}
export interface FlushResult { accepted: number; suppressed: number; }
