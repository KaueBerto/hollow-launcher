'use strict';
/** Waits for the server to open and then starts the game once. */
class EntryWait {
  constructor({ query, enter, report, interval = 10000 }) { Object.assign(this, { query, enter, report, interval, turn: 0 }); }
  get active() { return Boolean(this.options); }
  start(options) {
    this.stop();
    this.options = options;
    this.report({ waitingEntry: true });
    void this.check(this.turn);
  }
  stop() {
    this.turn++; clearTimeout(this.timer);
    if (!this.options) return;
    this.options = null; this.report({ waitingEntry: false });
  }
  async check(turn) {
    const server = await Promise.resolve().then(this.query).catch(() => null);
    if (turn !== this.turn) return;
    if (server?.kind === 'online') {
      const options = this.options;
      this.stop();
      await this.enter(options);
      return;
    }
    this.timer = setTimeout(() => this.check(turn), this.interval);
  }
}
module.exports = { EntryWait };
