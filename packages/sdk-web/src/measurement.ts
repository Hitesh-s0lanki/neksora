import { cleanURL } from './privacy.js';
import type { EnhancedMeasurement, Properties, YouTubePlayer } from './types.js';

type Emit = (name: string, properties: Properties) => void;
const extensions = /\.(pdf|xlsx?|docx?|txt|rtf|csv|exe|key|pps|pptx?|7z|pkg|rar|gz|zip|avi|mov|mp4|mpe?g|wmv|midi?|mp3|wav|wma)$/i;
const milestones = [10, 25, 50, 75];
interface MediaState { source: string; started: boolean; completed: boolean; previous: number; reached: Set<number> }
export function ignored(element: Element): boolean {
  if (element.closest('[data-neksora-ignore], [data-neksora-sensitive]')) return true;
  const root = element.getRootNode() as ShadowRoot;
  return root.host ? ignored(root.host) : false;
}
function state(source: string): MediaState { return { source, started: false, completed: false, previous: 0, reached: new Set() }; }

/** DOM collectors read structural metadata only; never text, field values or entire HTML. */
export class Measurement {
  private readonly cleanup: (() => void)[] = [];
  private scrollSeen = new Set<number>();
  private formStarted = new WeakMap<HTMLFormElement, string>();
  private searchKey = '';
  private media = new WeakMap<HTMLVideoElement, MediaState>();
  private youtube = new Set<() => void>();
  private youtubePlayers = new Map<YouTubePlayer, () => void>();
  private thresholds: number[];
  constructor(
    private win: Window, private options: EnhancedMeasurement,
    private allowed: () => boolean, private emit: Emit, private sessionKey: () => string,
  ) {
    const scroll = options.scroll;
    this.thresholds = scroll === false ? [] : [...(Array.isArray(scroll) ? scroll : [90])];
    if (this.thresholds.some((n) => !Number.isFinite(n) || n <= 0 || n > 100)) throw new Error('Scroll thresholds must be within 1–100');
    const on = (target: EventTarget, name: string, fn: (event: Event) => void) => {
      const safe = (event: Event) => { if (this.allowed()) fn(event); };
      target.addEventListener(name, safe, { capture: true, passive: true });
      this.cleanup.push(() => target.removeEventListener(name, safe, true));
    };
    if (this.thresholds.length) on(win, 'scroll', () => this.scroll());
    if (options.outboundClicks !== false || options.downloads !== false) {
      on(win.document, 'click', (event) => this.click(event));
      on(win.document, 'auxclick', (event) => { if ((event as MouseEvent).button === 1) this.click(event); });
    }
    if (options.forms) {
      on(win.document, 'focusin', (event) => this.form(event, false));
      on(win.document, 'input', (event) => this.form(event, false));
      on(win.document, 'change', (event) => this.form(event, false));
      on(win.document, 'submit', (event) => this.form(event, true));
    }
    if (options.video) {
      for (const name of ['play', 'timeupdate', 'ended', 'seeked']) on(win.document, name, (event) => this.video(event));
    }
  }

  pageChanged(): void { this.scrollSeen.clear(); this.search(); }
  reset(): void {
    this.scrollSeen.clear(); this.formStarted = new WeakMap(); this.searchKey = ''; this.media = new WeakMap();
    for (const stop of [...this.youtube]) stop();
  }
  search(): void {
    if (!this.allowed() || !this.options.siteSearch) return;
    const params = new URL(this.win.location.href).searchParams;
    const config = this.options.siteSearch;
    const names = typeof config === 'object' ? config.parameters ?? ['q', 's', 'search', 'query', 'keyword'] : ['q', 's', 'search', 'query', 'keyword'];
    for (const key of names) {
      const term = params.get(key)?.trim().slice(0, 256);
      if (!term) continue;
      const searchKey = `${this.win.location.pathname}:${key}:${term}`;
      if (this.searchKey !== searchKey) {
        this.searchKey = searchKey;
        this.emit('view_search_results', { search_term: term, search_parameter: key });
      }
      return;
    }
    this.searchKey = '';
  }
  private scroll(): void {
    const doc = this.win.document.documentElement;
    const height = Math.max(doc.scrollHeight, this.win.document.body?.scrollHeight ?? 0);
    if (height <= this.win.innerHeight || !height) return;
    const percentage = Math.min(100, (Math.max(this.win.scrollY, doc.scrollTop) + this.win.innerHeight) / height * 100);
    for (const threshold of this.thresholds) {
      if (percentage >= threshold && !this.scrollSeen.has(threshold)) {
        this.scrollSeen.add(threshold);
        this.emit('scroll', { percent_scrolled: threshold });
      }
    }
  }
  private target(event: Event): Element | undefined {
    return event.composedPath().find((node) => (node as Element)?.nodeType === 1) as Element | undefined;
  }
  private click(event: Event): void {
    const element = this.target(event)?.closest('a[href]') as HTMLAnchorElement | null;
    if (!element || ignored(element)) return;
    let url: URL;
    try { url = new URL(element.href, this.win.location.href); } catch { return; }
    const link = cleanURL(url.href);
    if (!link) return;
    const match = extensions.exec(url.pathname);
    const download = element.hasAttribute('download') || !!match;
    // A download counts once, even when hosted on a different domain.
    if (download && this.options.downloads !== false) {
      this.emit('file_download', { link_url: link, link_domain: url.hostname, file_extension: match?.[1]?.toLowerCase() ?? '' });
    } else if (url.hostname !== this.win.location.hostname && this.options.outboundClicks !== false) {
      this.emit('click', { link_url: link, link_domain: url.hostname, outbound: true });
    }
  }
  private form(event: Event, submit: boolean): void {
    const element = this.target(event);
    const form = element?.closest('form') as HTMLFormElement | null;
    if (!form || ignored(form) || (element && ignored(element)) || form.querySelector('input[type="password"]')) return;
    const props: Properties = {};
    const id = form.getAttribute('data-neksora-form') ?? form.id;
    if (id) props.form_id = id.slice(0, 128);
    const destination = cleanURL(form.action, this.win.location.href);
    if (destination) props.form_destination = destination;
    const session = this.sessionKey();
    if (this.formStarted.get(form) !== session) {
      this.emit('form_start', props);
      this.formStarted.set(form, this.sessionKey());
    }
    if (submit) this.emit('form_submit', props);
  }
  private progress(media: MediaState, seconds: number, duration: number, props: Properties): void {
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(seconds)) return;
    const percent = Math.min(100, Math.max(0, seconds / duration * 100));
    if (!media.started) return;
    for (const milestone of milestones) {
      if (media.previous < milestone && percent >= milestone && !media.reached.has(milestone)) {
        media.reached.add(milestone);
        this.emit('video_progress', { ...props, video_percent: milestone });
      }
    }
    media.previous = percent;
  }
  private video(event: Event): void {
    const video = event.target as HTMLVideoElement;
    if (video?.tagName !== 'VIDEO' || ignored(video)) return;
    const source = cleanURL(video.currentSrc || video.src, this.win.location.href) ?? '';
    let media = this.media.get(video);
    if (!media || media.source !== source) { media = state(source); this.media.set(video, media); }
    const props: Properties = {
      video_provider: 'html5', video_url: source,
      video_current_time: Number.isFinite(video.currentTime) ? Math.round(video.currentTime) : 0,
      video_duration: Number.isFinite(video.duration) ? Math.round(video.duration) : 0,
    };
    if (event.type === 'play' && !media.started) {
      media.started = true;
      media.previous = video.duration > 0 ? video.currentTime / video.duration * 100 : 0;
      this.emit('video_start', props);
    } else if (event.type === 'seeked') {
      media.previous = video.duration > 0 ? video.currentTime / video.duration * 100 : 0;
    } else if (event.type === 'timeupdate' && !video.seeking) {
      this.progress(media, video.currentTime, video.duration, props);
    } else if (event.type === 'ended' && media.started && !media.completed) {
      media.completed = true;
      this.emit('video_complete', { ...props, video_percent: 100 });
    }
  }

  /** Attach to a host-owned API player; do not inject scripts or change playback. */
  attachYouTube(player: YouTubePlayer): () => void {
    const existing = this.youtubePlayers.get(player);
    if (existing) return existing;
    let attached = true;
    let media = state('');
    let timer: number | undefined;
    const clear = () => { if (timer !== undefined) this.win.clearInterval(timer); timer = undefined; };
    const sample = (kind?: number) => {
      try {
        if (!this.allowed() || ignored(player.getIframe())) { clear(); return; }
        const url = new URL(player.getVideoUrl());
        if (!['www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com'].includes(url.hostname)) return;
        const id = url.searchParams.get('v') ?? url.pathname.split('/').pop() ?? '';
        if (!/^[\w-]{1,64}$/.test(id)) return;
        if (media.source !== id) media = state(id);
        const time = player.getCurrentTime();
        const duration = player.getDuration();
        const props: Properties = { video_provider: 'youtube', video_id: id, video_current_time: Math.round(time || 0), video_duration: Math.round(duration || 0) };
        if (kind === 1 && !media.started) {
          media.started = true; media.previous = duration > 0 ? time / duration * 100 : 0;
          this.emit('video_start', props);
        }
        this.progress(media, time, duration, props);
        if (kind === 0 && media.started && !media.completed) {
          media.completed = true;
          this.emit('video_complete', { ...props, video_percent: 100 });
        }
      } catch { clear(); }
    };
    const listener = (event: { data: number }) => {
      if (!attached) return;
      sample(event.data);
      clear();
      if (event.data === 1 && this.allowed()) timer = this.win.setInterval(() => sample(), 1000);
    };
    // The documented YouTube API accepts a global callback name, not a DOM listener.
    const callbackName = '__neksoraYouTube_' + this.win.crypto.randomUUID().replaceAll('-', '');
    const host = this.win as unknown as Record<string, unknown>;
    host[callbackName] = listener;
    try { player.addEventListener('onStateChange', callbackName); }
    catch (error) { delete host[callbackName]; throw error; }
    const stop = () => {
      if (!attached) return;
      attached = false; clear();
      try { player.removeEventListener('onStateChange', callbackName); }
      catch { /* The host may already have destroyed its player. */ }
      finally {
        delete host[callbackName];
        this.youtube.delete(stop); this.youtubePlayers.delete(player);
      }
    };
    this.youtube.add(stop);
    this.youtubePlayers.set(player, stop);
    listener({ data: player.getPlayerState() });
    return stop;
  }
  destroy(): void { this.reset(); for (const stop of this.cleanup.splice(0)) stop(); }
}
