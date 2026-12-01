import type { EventContext, SessionContext } from './types.js';

interface State {
  visitor: string;
  session: SessionContext;
  lastActive: number;
  firstSession: boolean;
}
const MAX_DURATION = 24 * 60 * 60_000;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** Persisted only for consented identified analytics. Anonymous state never leaves memory. */
export class SessionManager {
  private state?: State;
  constructor(private win: Window, private key: string, private timeout: number, private storageError: () => void) {}

  touch(page: EventContext, visitor?: string, isNewVisitor = false): {
    context: SessionContext; started: boolean; firstVisit: boolean; visitorType?: 'new' | 'returning';
  } {
    const now = Date.now();
    if (visitor) {
      try {
        const raw = this.win.localStorage.getItem(this.key);
        const saved = raw && JSON.parse(raw) as State;
        if (saved && saved.visitor === visitor && uuid.test(saved.session?.id) &&
            Number.isSafeInteger(saved.session.number) && saved.session.number > 0 &&
            typeof saved.session.started_at === 'string' && Number.isFinite(Date.parse(saved.session.started_at)) && typeof saved.session.landing_page === 'string' &&
            Number.isFinite(saved.lastActive) && typeof saved.firstSession === 'boolean') {
          // Accept another tab's activity, but not timestamps from an invalid future clock.
          if (saved.lastActive <= now) this.state = saved;
        }
      } catch { this.storageError(); }
    }
    if (this.state && this.state.visitor !== (visitor ?? '')) this.state = undefined;
    const started = !this.state || now - this.state.lastActive >= this.timeout || now < this.state.lastActive || now - Date.parse(this.state.session.started_at) >= MAX_DURATION;
    const firstVisit = !!visitor && isNewVisitor && !this.state;
    if (started) {
      const number = (this.state?.session.number ?? 0) + 1;
      this.state = {
        visitor: visitor ?? '', lastActive: now,
        firstSession: visitor ? (firstVisit || (!!this.state?.firstSession && number === 1)) : false,
        session: {
          id: this.win.crypto.randomUUID(), number, started_at: new Date(now).toISOString(),
          landing_page: page.page.url,
          ...(page.page.referrer ? { referrer: page.page.referrer } : {}),
          ...(page.campaign ? { campaign: { ...page.campaign } } : {}),
        },
      };
    }
    this.state!.lastActive = now;
    if (visitor) {
      try { this.win.localStorage.setItem(this.key, JSON.stringify(this.state)); }
      catch { this.storageError(); }
    }
    return {
      context: { ...this.state!.session, ...(this.state!.session.campaign ? { campaign: { ...this.state!.session.campaign } } : {}) }, started, firstVisit,
      ...(visitor ? { visitorType: this.state!.firstSession ? 'new' : 'returning' } : {}),
    };
  }

  /** In-memory snapshot for engagement; heartbeats must not start/extend sessions. */
  current(): SessionContext | undefined {
    return this.state ? { ...this.state.session, ...(this.state.session.campaign ? { campaign: { ...this.state.session.campaign } } : {}) } : undefined;
  }

  active(): SessionContext | undefined {
    return this.state && Date.now() >= this.state.lastActive && Date.now() - this.state.lastActive < this.timeout && Date.now() - Date.parse(this.state.session.started_at) < MAX_DURATION ? this.current() : undefined;
  }

  visitorType(): 'new' | 'returning' | undefined {
    return this.state?.visitor ? (this.state.firstSession ? 'new' : 'returning') : undefined;
  }

  clear(removeStorage: boolean): void {
    this.state = undefined;
    if (removeStorage) {
      try { this.win.localStorage.removeItem(this.key); } catch { this.storageError(); }
    }
  }
}
