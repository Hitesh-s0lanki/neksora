import { SYSTEM_PROPERTIES, identifyEmail } from './identity.js';
import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import type { EventContext, EventOptions, Identity, Properties, SDKOptions, WireEvent } from './types.js';

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const sensitive = /password|passwd|secret|token|authorization|cookie|email|phone|credit.?card|card.?number|cvv|ssn/i;
export const bytes = (value: string): number => Buffer.byteLength(value, 'utf8');
export function id(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || bytes(value) > 256 || /[\u0000-\u001f\u007f]/.test(value)) throw new TypeError(`Invalid ${label}`);
}
function object(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError('Expected a plain object');
}
export function timestamp(value: Date | string | undefined): string {
  if (value !== undefined && !(value instanceof Date) && typeof value !== 'string') throw new TypeError('Invalid timestamp');
  const date = value === undefined ? new Date() : new Date(value);
  const time = date.getTime();
  if (!Number.isFinite(time) || time < Date.now() - 7 * 86400000 || time > Date.now() + 300000) throw new TypeError('Timestamp outside accepted window');
  return date.toISOString();
}
function url(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Invalid page URL');
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new TypeError('Invalid page URL'); }
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new TypeError('Invalid page URL');
  return parsed.origin + parsed.pathname;
}
export function properties(input: Properties | undefined, options: SDKOptions, identify = false): Properties {
  if (input === undefined) return {};
  object(input);
  const extra = new Set(options.redactKeys?.map((key) => key.toLowerCase()));
  const emailAllowed = identify && options.collectUserEmail === true && !extra.has('email') && !extra.has('$email') && (!options.propertyAllowlist || options.propertyAllowlist.includes('email') || options.propertyAllowlist.includes('$email'));
  const normalized = identify ? identifyEmail(input, emailAllowed) : { traits: input };
  for (const key of Object.keys(normalized.traits)) if (SYSTEM_PROPERTIES.has(key)) throw new TypeError('Reserved system property');
  const visit = (value: unknown, depth: number): unknown => {
    if (depth > 6) return undefined;
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.slice(0, 2048);
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (Array.isArray(value)) return value.slice(0, 100).map((item) => visit(item, depth + 1) ?? null);
    if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return undefined;
    const result: Record<string, unknown> = Object.create(null);
    for (const [key, item] of Object.entries(value).slice(0, 100)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
      if (bytes(key) > 128) throw new TypeError('Property key exceeds 128 bytes');
      if (depth === 0 && options.propertyAllowlist && !options.propertyAllowlist.includes(key)) continue;
      const clean = sensitive.test(key) || extra.has(key.toLowerCase()) ? '[REDACTED]' : visit(item, depth + 1);
      if (clean !== undefined) result[key] = clean;
    }
    return result;
  };
  const result = visit(normalized.traits, 0) as Properties;
  if ('email' in normalized && normalized.email !== undefined) result.email = normalized.email;
  if (bytes(JSON.stringify(result)) > 16384) throw new RangeError('Properties exceed 16 KiB');
  return result;
}
export function context(input: EventContext | undefined, time: string, anonymous: boolean): EventContext {
  if (input === undefined) return {};
  object(input);
  const allowed = new Set(['page', 'timezone', 'timezone_offset_minutes', 'language', 'campaign', 'device', 'session', 'visitor_type']);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new TypeError('Unsupported context field');
  // JSON snapshot also prevents subsequent request-context mutation.
  const result: EventContext = JSON.parse(JSON.stringify(input));
  if (result.page !== undefined) {
    object(result.page);
    result.page.url = url(result.page.url);
    if (result.page.referrer !== undefined) result.page.referrer = url(result.page.referrer);
    if (result.page.title !== undefined && (typeof result.page.title !== 'string' || bytes(result.page.title) > 1024)) throw new TypeError('Invalid page title');
    if (Object.keys(result.page).some((key) => !['url', 'referrer', 'title'].includes(key))) throw new TypeError('Unsupported page field');
  }
  if (result.timezone !== undefined) {
    if (typeof result.timezone !== 'string' || !result.timezone || bytes(result.timezone) > 128) throw new TypeError('Invalid timezone');
    try { new Intl.DateTimeFormat('en', { timeZone: result.timezone }); } catch { throw new TypeError('Invalid timezone'); }
  }
  if (result.timezone_offset_minutes !== undefined && (!Number.isInteger(result.timezone_offset_minutes) || result.timezone_offset_minutes < -840 || result.timezone_offset_minutes > 840)) throw new TypeError('Invalid timezone offset');
  if (result.language !== undefined && (typeof result.language !== 'string' || bytes(result.language) > 128)) throw new TypeError('Invalid language');
  if (result.visitor_type !== undefined && (anonymous || !['new', 'returning'].includes(result.visitor_type))) throw new TypeError('Invalid visitor type');
  if (result.campaign !== undefined) {
    object(result.campaign);
    for (const [key, value] of Object.entries(result.campaign)) if (!['utm_source','utm_medium','utm_campaign','utm_term','utm_content'].includes(key) || typeof value !== 'string' || bytes(value) > 256) throw new TypeError('Invalid campaign');
  }
  if (result.session !== undefined) {
    const session = result.session; object(session);
    if (!uuid.test(session.id) || !Number.isSafeInteger(session.number) || session.number < 1 || !Number.isFinite(Date.parse(session.started_at)) || Date.parse(session.started_at) > Date.parse(time) + 300000) throw new TypeError('Invalid session');
    session.id = session.id.toLowerCase(); session.landing_page = url(session.landing_page);
    if (session.referrer !== undefined) session.referrer = url(session.referrer);
    if (Object.keys(session).some((key) => !['id','number','started_at','landing_page','referrer','campaign'].includes(key))) throw new TypeError('Unsupported session field');
    if (session.campaign !== undefined) context({ campaign: session.campaign }, time, anonymous);
  }
  if (result.device !== undefined) {
    const device = result.device; object(device);
    if (typeof device.browser !== 'string' || !device.browser || bytes(device.browser) > 128 || typeof device.os !== 'string' || !device.os || bytes(device.os) > 128 || !['mobile','tablet','desktop'].includes(device.type)) throw new TypeError('Invalid device');
    for (const key of ['viewport_width','viewport_height','screen_width','screen_height'] as const) {
      const value = device[key]; if ((key.startsWith('viewport') || value !== undefined) && (!Number.isInteger(value) || value! < 0 || value! > 100000)) throw new TypeError('Invalid device dimensions');
    }
    if (device.pixel_ratio !== undefined && (!Number.isFinite(device.pixel_ratio) || device.pixel_ratio <= 0 || device.pixel_ratio > 100)) throw new TypeError('Invalid pixel ratio');
    if (device.touch !== undefined && typeof device.touch !== 'boolean') throw new TypeError('Invalid touch flag');
    for (const key of ['browser_version','os_version'] as const) if (device[key] !== undefined && (typeof device[key] !== 'string' || bytes(device[key]!) > 128)) throw new TypeError('Invalid device version');
    if (Object.keys(device).some((key) => !['browser','browser_version','os','os_version','type','viewport_width','viewport_height','screen_width','screen_height','pixel_ratio','touch'].includes(key))) throw new TypeError('Unsupported device field');
  }
  if (bytes(JSON.stringify(result)) > 14336 || sensitive.test(Object.keys(result).join(' '))) throw new RangeError('Context exceeds its 14 KiB enrichment budget');
  return result;
}
export function event(type: WireEvent['type'], name: string, input: Identity & EventOptions, props: Properties | undefined, options: SDKOptions): WireEvent | undefined {
  object(input);
  if (input.consent !== undefined && typeof input.consent !== 'boolean') throw new TypeError('Consent must be boolean');
  if (input.consent === false) return undefined;
  if (typeof name !== 'string' || !name.trim() || bytes(name) > 200) throw new TypeError('Event name must contain 1 to 200 UTF-8 bytes');
  const mode = input.mode ?? 'identified';
  if (!['identified','anonymous'].includes(mode)) throw new TypeError('Invalid mode');
  if (mode === 'anonymous') {
    if (input.userId !== undefined || input.anonymousId !== undefined || input.groupId !== undefined || type !== 'track') throw new TypeError('Anonymous events cannot contain identity');
  } else {
    if (input.userId !== undefined) id(input.userId, 'userId');
    if (input.anonymousId !== undefined && (typeof input.anonymousId !== 'string' || !uuid.test(input.anonymousId))) throw new TypeError('Invalid anonymousId');
    if (!input.userId && !input.anonymousId) throw new TypeError('userId or anonymousId is required');
    if (input.groupId !== undefined) id(input.groupId, 'groupId');
    if (type === 'identify' && !input.userId) throw new TypeError('identify requires userId');
    if (type === 'group' && !input.groupId) throw new TypeError('group requires groupId');
  }
  if (input.eventId !== undefined && (typeof input.eventId !== 'string' || !uuid.test(input.eventId))) throw new TypeError('Invalid eventId');
  if (input.clientIP !== undefined && (typeof input.clientIP !== 'string' || !isIP(input.clientIP) || input.clientIP.includes('%'))) throw new TypeError('Invalid clientIP');
  const time = timestamp(input.timestamp);
  return { schema_version: 1, event_id: input.eventId?.toLowerCase() ?? randomUUID(), timestamp: time, type, name, mode,
    consent: { analytics: true }, properties: properties(props, options, type === 'identify'), context: context(input.context, time, mode === 'anonymous'),
    ...(input.userId ? { user_id: input.userId } : {}), ...(input.anonymousId ? { anonymous_id: input.anonymousId.toLowerCase() } : {}),
    ...(input.groupId ? { group_id: input.groupId } : {}), ...(input.clientIP ? { client_ip: input.clientIP } : {}) };
}
