export type PrivacyMode = 'anonymous' | 'identified';
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type Properties = Record<string, JsonValue>;
export interface Diagnostic {
  code: 'dropped' | 'retry' | 'sent' | 'storage_unavailable';
  count: number;
  status?: number;
}
export interface EnhancedMeasurement {
  /** Once per page at each configured percentage; defaults to [90]. */
  scroll?: boolean | readonly number[];
  outboundClicks?: boolean;
  downloads?: boolean;
  /** Reports form metadata, never field values. Password forms are excluded. */
  forms?: boolean;
  /** Explicit opt-in: search terms can contain personal data. */
  siteSearch?: boolean | { parameters?: readonly string[] };
  /** Automatic HTML5 <video> measurement. */
  video?: boolean;
}
export interface SDKOptions {
  projectKey: string;
  /** Permit email only on identify traits; also requires server project permission. */
  collectUserEmail?: boolean;
  endpoint: string;
  mode?: PrivacyMode;
  /** Defaults to true. Pending pauses collection without touching identity; false clears prior identity. */
  consent?: boolean | 'pending';
  autoPageviews?: boolean;
  /** Ephemeral in anonymous mode, persisted in identified mode. */
  sessionTracking?: boolean;
  sessionTimeoutMs?: number;
  engagementTracking?: boolean;
  engagementIntervalMs?: number;
  engagementIdleTimeoutMs?: number;
  /** Defaults to scroll, outbound links and downloads. Other collectors require opt-in. */
  enhancedMeasurement?: false | EnhancedMeasurement;
  collectCampaigns?: boolean;
  collectPageTitle?: boolean;
  collectDeviceInfo?: boolean;
  /** Browser IANA timezone and UTC offset (minutes east of UTC). Defaults to true. */
  collectTimezone?: boolean;
  /** Treat #/path as a virtual route, stripping any hash-route query. */
  hashRouting?: boolean;
  /** Capture query-only navigation without including arbitrary query values. */
  trackQueryChanges?: boolean;
  /** Exact pathname or path prefix with a trailing slash; no collection on matches. */
  excludePaths?: readonly string[];
  batchSize?: number;
  flushIntervalMs?: number;
  maxQueueSize?: number;
  maxRetries?: number;
  requestTimeoutMs?: number;
  propertyAllowlist?: readonly string[];
  redactKeys?: readonly string[];
  onDiagnostic?: (diagnostic: Diagnostic) => void;
}
export interface SessionContext {
  id: string;
  number: number;
  started_at: string;
  landing_page: string;
  referrer?: string;
  campaign?: Record<string, string>;
}
export interface EventContext {
  page: { url: string; referrer?: string; title?: string };
  language?: string;
  timezone?: string;
  timezone_offset_minutes?: number;
  campaign?: Record<string, string>;
  device?: {
    browser: string; browser_version?: string; os: string; os_version?: string;
    type: 'mobile' | 'tablet' | 'desktop'; viewport_width: number; viewport_height: number;
    screen_width?: number; screen_height?: number; pixel_ratio?: number; touch?: boolean;
  };
  session?: SessionContext;
  visitor_type?: 'new' | 'returning';
}
export interface AnalyticsEvent {
  schema_version: 1;
  event_id: string;
  timestamp: string;
  type: 'track' | 'page' | 'identify' | 'group';
  name: string;
  mode: PrivacyMode;
  /** Client collection flag; not independently verified evidence of visitor permission. */
  consent: { analytics: true };
  properties: Properties;
  context: EventContext;
  anonymous_id?: string;
  user_id?: string;
  group_id?: string;
}
export interface BatchPayload {
  project_key: string;
  sent_at: string;
  sdk: { name: '@neksora/sdk-web'; version: '0.2.0' };
  events: AnalyticsEvent[];
}
export type EcommerceEventName =
  | 'view_item_list' | 'select_item' | 'view_item' | 'add_to_cart' | 'remove_from_cart'
  | 'view_cart' | 'add_to_wishlist' | 'begin_checkout' | 'add_shipping_info'
  | 'add_payment_info' | 'purchase' | 'refund' | 'view_promotion' | 'select_promotion';
export interface EcommerceItem {
  item_id?: string;
  item_name?: string;
  price?: number;
  quantity?: number;
  item_brand?: string;
  item_category?: string;
  item_variant?: string;
  coupon?: string;
  discount?: number;
}
export interface EcommerceProperties {
  items?: EcommerceItem[];
  transaction_id?: string;
  currency?: string;
  value?: number;
  tax?: number;
  shipping?: number;
  coupon?: string;
  payment_type?: string;
  shipping_tier?: string;
  item_list_id?: string;
  item_list_name?: string;
  promotion_id?: string;
  promotion_name?: string;
}
/** Compatible with an existing YouTube IFrame API player. The host owns its lifecycle. */
export interface YouTubePlayer {
  addEventListener(event: string, listener: string): void;
  removeEventListener(event: string, listener: string): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoUrl(): string;
  getPlayerState(): number;
  getIframe(): HTMLIFrameElement;
}
