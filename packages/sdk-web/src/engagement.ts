/** Counts only visible, focused time, capped after inactivity. Never reads input values. */
export class EngagementTracker {
  private cursor = 0;
  private lastActivity = 0;
  private focused: boolean;
  private visible: boolean;
  private timer?: number;
  private readonly cleanup: (() => void)[] = [];
  constructor(
    private win: Window, private allowed: () => boolean, private emit: (milliseconds: number) => void,
    private interval: number, private idleTimeout: number,
  ) {
    this.focused = win.document.hasFocus();
    this.visible = win.document.visibilityState === 'visible';
    this.cursor = this.lastActivity = Date.now();
    const on = (target: EventTarget, name: string, fn: () => void) => {
      target.addEventListener(name, fn, { passive: true });
      this.cleanup.push(() => target.removeEventListener(name, fn));
    };
    const activity = () => { this.capture(); this.lastActivity = Date.now(); };
    for (const name of ['pointerdown', 'keydown', 'scroll', 'touchstart']) on(win, name, activity);
    on(win, 'focus', () => { this.focused = true; this.reset(); });
    on(win, 'blur', () => { this.capture(); this.focused = false; });
    on(win.document, 'visibilitychange', () => {
      // visibilityState is already hidden when the event fires; use prior focus and cursor.
      if (win.document.visibilityState === 'hidden') { this.capture(true); this.visible = false; }
      else { this.visible = true; this.reset(); }
    });
    on(win, 'pagehide', () => { this.capture(true); this.focused = false; });
    on(win, 'pageshow', () => { this.focused = win.document.hasFocus(); this.visible = win.document.visibilityState === 'visible'; this.reset(); });
    this.timer = win.setInterval(() => this.capture(), interval);
  }
  capture(leaving = false): void {
    const now = Date.now();
    const elapsed = Math.max(0, Math.min(now, this.lastActivity + this.idleTimeout) - this.cursor);
    this.cursor = now;
    if (this.allowed() && this.focused && this.visible && (leaving || this.win.document.visibilityState === 'visible') && elapsed >= 1) this.emit(elapsed);
  }
  reset(): void { this.cursor = this.lastActivity = Date.now(); }
  destroy(): void {
    if (this.timer !== undefined) this.win.clearInterval(this.timer);
    for (const stop of this.cleanup.splice(0)) stop();
  }
}
