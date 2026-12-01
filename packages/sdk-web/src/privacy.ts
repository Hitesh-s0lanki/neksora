import { SYSTEM_PROPERTIES, identifyEmail } from './identity.js';
import type { EventContext, JsonValue, Properties, SDKOptions } from './types.js';

const sensitive = /password|passwd|secret|token|authorization|cookie|email|phone|credit.?card|card.?number|cvv|ssn/i;
const unsafe = new Set(['__proto__', 'prototype', 'constructor']);

export function sanitize(properties: Properties, options: SDKOptions, identify = false): Properties {
  const extra = new Set(options.redactKeys?.map((key) => key.toLowerCase()));
  const emailAllowed = identify && options.collectUserEmail === true && !extra.has('email') && !extra.has('$email') && (!options.propertyAllowlist || options.propertyAllowlist.includes('email') || options.propertyAllowlist.includes('$email'));
  const normalized = identify ? identifyEmail(properties, emailAllowed) : { traits: properties };
  for (const key of Object.keys(normalized.traits)) if (SYSTEM_PROPERTIES.has(key)) throw new TypeError('Reserved system property');
  const visit = (value: unknown, depth: number): JsonValue | undefined => {
    if (depth > 6) return undefined;
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.slice(0, 2048);
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (Array.isArray(value)) return value.slice(0, 100).map((item) => visit(item, depth + 1) ?? null);
    if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
    const result: Properties = Object.create(null);
    for (const [key, item] of Object.entries(value).slice(0, 100)) {
      if (unsafe.has(key)) continue;
      if (depth === 0 && options.propertyAllowlist && !options.propertyAllowlist.includes(key)) continue;
      if (sensitive.test(key) || extra.has(key.toLowerCase())) {
        result[key] = '[REDACTED]';
        continue;
      }
      const clean = visit(item, depth + 1);
      if (clean !== undefined) result[key] = clean;
    }
    return result;
  };
  const result = (visit(normalized.traits, 0) as Properties | undefined) ?? {};
  if ('email' in normalized && normalized.email !== undefined) result.email = normalized.email;
  return result;
}

export function cleanURL(raw: string, base?: string): string | undefined {
  try {
    const url = new URL(raw, base);
    return /^https?:$/.test(url.protocol) ? `${url.origin}${url.pathname}` : undefined;
  } catch { return undefined; }
}

export function context(win: Window, options: SDKOptions, virtualReferrer?: string): EventContext {
  const referrer = cleanURL(virtualReferrer ?? win.document.referrer);
  const url = new URL(win.location.href);
  let pageURL = cleanURL(url.href) ?? '';
  // Hash routing is explicit: arbitrary fragments are never copied by default.
  if (options.hashRouting && /^#\//.test(url.hash)) pageURL += url.hash.split('?')[0];
  const result: EventContext = {
    page: { url: pageURL, ...(referrer ? { referrer } : {}),
      ...(options.collectPageTitle ? { title: win.document.title.slice(0, 256) } : {}) },
    language: win.navigator.language,
  };
  if (options.collectTimezone !== false) {
    // Offset belongs to the event's date; IANA name preserves DST rules for reporting.
    result.timezone_offset_minutes = -new Date().getTimezoneOffset();
    try {
      const timezone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezone) result.timezone = timezone;
    } catch { /* Restricted runtimes may expose only the offset. */ }
  }
  if (options.collectDeviceInfo) {
    const ua = win.navigator.userAgent;
    const browserMatch = /(?:EdgA|EdgiOS|Edg)\/([\d.]+)/.exec(ua) ?? /OPR\/([\d.]+)/.exec(ua) ??
      /(?:Firefox|FxiOS)\/([\d.]+)/.exec(ua) ?? /(?:Chrome|CriOS)\/([\d.]+)/.exec(ua) ?? /Version\/([\d.]+).*Safari\//.exec(ua);
    const browser = /EdgA?\/|EdgiOS\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Other';
    const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && win.navigator.maxTouchPoints > 1);
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) || ipad ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
    const osVersion = (os === 'iOS' ? /(?:CPU(?: iPhone)? OS|iPhone OS) ([\d_]+)/ : os === 'Android' ? /Android ([\d.]+)/ : os === 'Windows' ? /Windows NT ([\d.]+)/ : os === 'macOS' ? /Mac OS X ([\d_]+)/ : /$^/).exec(ua)?.[1]?.replaceAll('_', '.');
    result.device = {
      browser, ...(browserMatch ? { browser_version: browserMatch[1] } : {}), os,
      ...(osVersion ? { os_version: osVersion } : {}),
      type: ipad || /Tablet/.test(ua) || (/Android/.test(ua) && !/Mobi/.test(ua)) ? 'tablet' : /Mobi|iPhone|iPod/.test(ua) ? 'mobile' : 'desktop',
      viewport_width: win.innerWidth, viewport_height: win.innerHeight,
      screen_width: win.screen.width, screen_height: win.screen.height,
      pixel_ratio: win.devicePixelRatio || 1, touch: win.navigator.maxTouchPoints > 0,
    };
  }
  if (options.collectCampaigns) {
    const campaign: Record<string, string> = {};
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
      const value = url.searchParams.get(key);
      if (value) campaign[key] = value.slice(0, 256);
    }
    if (Object.keys(campaign).length) result.campaign = campaign;
  }
  return result;
}
