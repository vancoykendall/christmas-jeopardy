/**
 * Reusable drop-in client bridge for connecting ANY Jeopardy HTML board
 * to the local Wi-Fi buzzer server.
 *
 * Usage in your final HTML file:
 *   <script src="/buzzer-bridge.js"></script>
 *   <script>
 *     const buzzer = new JeopardyBuzzer();
 *     buzzer.onUpdate((state, meta) => {
 *       // state.queue -> ordered array of unique player presses:
 *       //   [{ order, playerId, name, avatar, deltaMs, status: "active"|"waiting"|"wrong" }]
 *       // state.armed -> boolean (whether buzzers accept presses)
 *       // state.players -> connected players
 *       // state.buzzerUrl -> Wi-Fi URL for phones
 *     });
 *     // Host actions:
 *     // buzzer.nextPlayer()     -> marks current #1 wrong and promotes #2
 *     // buzzer.reset(true)      -> clears queue for next clue
 *     // buzzer.toggleLock()     -> locks/unlocks buzzers
 *     // buzzer.setClue({ category, value, clue, resetBuzzers: true })
 *   </script>
 */
(function (global) {
  class JeopardyBuzzer {
    constructor() {
      this.state = null;
      this.connected = false;
      this._listeners = new Set();
      this._statusListeners = new Set();
      this._reconnectTimer = null;
      this._connect();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") this._ensureConnected();
      });
    }

    _ensureConnected() {
      if (!this._es || this._es.readyState === EventSource.CLOSED) {
        this._connect();
      }
      fetch("/api/state", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((st) => {
          if (st) {
            this.state = st;
            this._listeners.forEach((fn) => fn(st, { type: "sync" }));
          }
        })
        .catch(() => {});
    }

    _connect() {
      if (this._es) {
        try { this._es.close(); } catch {}
      }
      this._es = new EventSource("/events");
      this._es.onopen = () => {
        this.connected = true;
        clearTimeout(this._reconnectTimer);
        this._statusListeners.forEach((fn) => fn(true));
      };
      this._es.onerror = () => {
        this.connected = false;
        this._statusListeners.forEach((fn) => fn(false));
        if (this._es && this._es.readyState === EventSource.CLOSED) {
          clearTimeout(this._reconnectTimer);
          this._reconnectTimer = setTimeout(() => this._connect(), 1500);
        }
      };
      this._es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          this.state = msg.state;
          this._listeners.forEach((fn) => fn(msg.state, { type: msg.type, event: msg.event }));
        } catch {
          // ignore malformed event
        }
      };
    }

    onUpdate(fn) {
      this._listeners.add(fn);
      if (this.state) fn(this.state, { type: "cached" });
      return () => this._listeners.delete(fn);
    }

    onConnection(fn) {
      this._statusListeners.add(fn);
      fn(this.connected);
      return () => this._statusListeners.delete(fn);
    }

    async _post(url, body = {}) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return res.json();
    }

    nextPlayer() {
      return this._post("/api/host/next");
    }

    reset(armed = true) {
      return this._post("/api/host/reset", { armed });
    }

    toggleLock(armed) {
      return this._post("/api/host/toggle-lock", typeof armed === "boolean" ? { armed } : {});
    }

    setClue(clueObj) {
      return this._post("/api/host/clue", clueObj || { clue: null });
    }

    removePlayer(playerId) {
      return this._post("/api/host/remove-player", { playerId });
    }

    setPhase(payload) {
      return this._post("/api/host/phase", payload || { phase: "buzzer" });
    }
  }

  global.JeopardyBuzzer = JeopardyBuzzer;
})(window);
