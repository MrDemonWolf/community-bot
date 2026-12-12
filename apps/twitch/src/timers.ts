type Timer = { id: string; version: number; intervalMinutes: number | null; message: string };
const minute = 60_000;

export class ChatTimers {
  private due = new Map<string, { version: number; at: number }>();
  private lastPost = -Infinity;

  reset() {
    this.due.clear();
  }

  next(timers: Timer[], now: number) {
    const active = new Set(timers.map((timer) => timer.id));
    for (const id of this.due.keys()) if (!active.has(id)) this.due.delete(id);
    let next: Timer | undefined;
    let earliest = Infinity;
    for (const timer of timers) {
      if (!timer.intervalMinutes) continue;
      const deadline = this.due.get(timer.id);
      if (deadline?.version !== timer.version) {
        this.due.set(timer.id, { version: timer.version, at: now + timer.intervalMinutes * minute });
      } else if (deadline.at <= now && deadline.at < earliest) {
        next = timer;
        earliest = deadline.at;
      }
    }
    if (!next?.intervalMinutes || now - this.lastPost < minute) return;
    // Consume the slot before sending. Twitch may have accepted a request that timed out.
    this.lastPost = now;
    this.due.set(next.id, { version: next.version, at: now + next.intervalMinutes * minute });
    return next;
  }
}
