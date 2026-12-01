import { createAnalytics, type AnalyticsClient } from './index.js';
import type { Properties, SDKOptions, EcommerceEventName, EcommerceProperties, YouTubePlayer } from './types.js';

type Command = [string, ...unknown[]];
type Tracker = ((...command: Command) => unknown) & { q?: Command[]; loaded?: boolean };
const host = window as Window & { neksora?: Tracker };
// Duplicate script inclusions reuse the installed client instead of leaking collectors.
if (!host.neksora?.loaded) {
  const queued = Array.isArray(host.neksora?.q) ? host.neksora.q.slice() : [];
  let client: AnalyticsClient | undefined;

  const tracker: Tracker = (...[method, ...args]) => {
    try {
      switch (method) {
        case 'init': {
          const next = createAnalytics(args[0] as SDKOptions);
          client?.destroy();
          client = next;
          break;
        }
        case 'getSessionId': return client?.getSessionId();
        case 'getAnonymousId': return client?.getAnonymousId();
        case 'getUserId': return client?.getUserId();
        case 'track': client?.track(args[0] as string, args[1] as Properties); break;
        case 'ecommerce': client?.ecommerce(args[0] as EcommerceEventName, args[1] as EcommerceProperties); break;
        case 'attachYouTube': client?.attachYouTube(args[0] as YouTubePlayer); break;
        case 'page': client?.page(args[0] as Properties); break;
        case 'identify': client?.identify(args[0] as string, args[1] as Properties); break;
        case 'group': client?.group(args[0] as string, args[1] as Properties); break;
        case 'setConsent': client?.setConsent(args[0] as boolean); break;
        case 'optOut': client?.optOut(); break;
        case 'reset': client?.reset(); break;
        case 'flush': return client?.flush();
        case 'destroy': client?.destroy(); client = undefined; break;
        default: console.warn('[neksora] Unknown SDK command');
      }
    } catch { console.warn('[neksora] SDK command failed; check your configuration'); }
  };
  tracker.loaded = true;
  host.neksora = tracker;

  const script = document.currentScript as HTMLScriptElement | null;
  if (!queued.some(([method]) => method === 'init') && script?.dataset.projectKey) {
    tracker('init', {
      projectKey: script.dataset.projectKey,
      endpoint: script.dataset.endpoint,
      mode: script.dataset.mode ?? 'anonymous',
      collectCampaigns: script.dataset.collectCampaigns === 'true',
      collectUserEmail: script.dataset.collectUserEmail === 'true',
      consent: script.dataset.consent === undefined ? undefined
        : script.dataset.consent === 'granted' ? true : script.dataset.consent === 'denied' ? false : 'pending',
    });
  }
  for (const command of queued) tracker(...command);
}
