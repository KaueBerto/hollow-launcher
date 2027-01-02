'use strict';
// AveronSync updates the modpack while Java starts, before the Minecraft window exists, and then has to be started
// again. These are its own log lines (never chat, which is logged by another class).
const LINE = /^\[[^\]]+\] \[[^\]]+\] \[AutoModpack\/[^\]]*\]: (.*?)\s*$/;
const RESTART_WINDOW = 120000;

class PackWatch {
  constructor({ progress = () => {}, now = Date.now } = {}) {
    Object.assign(this, { progress, now, pending: '', starting: true, downloading: false, restartAt: null });
  }
  push(chunk) {
    this.pending += chunk;
    const lines = this.pending.split('\n');
    this.pending = lines.pop().slice(-4096);
    for (const line of lines) this.line(line);
  }
  line(text) {
    const message = LINE.exec(text.replace(/\r$/, ''))?.[1];
    if (!message) return;
    // The first one comes while the game starts; the second when the player updates on joining the server.
    // It offers the restart even when it logs "Required restart: false": a mod replaced in place still needs it.
    if (message === 'Modpack is not loaded' || message.startsWith('Update completed! Required restart:')) this.restartAt = this.now();
    else if (message.startsWith('AutoModpack prelaunched!')) { this.starting = false; this.finished(); }
    else if (this.starting) {
      const queue = /^In queue left (\d+) files to download \((\d+)MB\)$/.exec(message);
      if (queue) {
        this.downloading = true;
        const files = Number(queue[1]), size = Number(queue[2]);
        this.progress(`Atualizando: ${files} ${files === 1 ? 'arquivo' : 'arquivos'}${size ? ` (${size} MB)` : ''}…`);
      }
    }
  }
  finished() { if (this.downloading) { this.downloading = false; this.progress(null); } }
  /** The game closed by itself, or the player accepted the restart, right after the modpack changed. */
  needsRestart(code) { return code === 0 && this.restartAt !== null && this.now() - this.restartAt <= RESTART_WINDOW; }
}
module.exports = { PackWatch };
