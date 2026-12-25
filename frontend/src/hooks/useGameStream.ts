import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import type { GameSnapshot, StreamEventMeta } from "../types";

export function useGameStream(
  role: "public" | "host",
  onEvent?: (state: GameSnapshot, meta: StreamEventMeta) => void,
  playerId?: string
) {
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const eventsUrl =
    role === "host"
      ? "/api/host/events"
      : playerId
        ? `/api/events?playerId=${encodeURIComponent(playerId)}`
        : "/api/events";

  const fetchNow = useCallback(async () => {
    try {
      const { data } =
        role === "host" ? await api.GET("/api/host/state") : await api.GET("/api/state");
      if (!data) return;
      setSnapshot(data);
      setConnected(true);
    } catch {
      // ignore transient network blip
    }
  }, [role]);

  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let lastActivityAt = Date.now();

    const connect = () => {
      if (disposed) return;
      if (es) {
        try {
          es.close();
        } catch {}
      }
      lastActivityAt = Date.now();
      es = new EventSource(eventsUrl);
      es.onopen = () => {
        if (disposed) return;
        lastActivityAt = Date.now();
        setConnected(true);
        if (reconnectTimer) clearTimeout(reconnectTimer);
      };
      es.onerror = () => {
        if (disposed) return;
        setConnected(false);
        if (es && es.readyState === EventSource.CLOSED) {
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(connect, 1500);
        }
      };
      es.addEventListener("ping", () => {
        if (disposed) return;
        lastActivityAt = Date.now();
        setConnected(true);
      });
      es.onmessage = (ev) => {
        if (disposed) return;
        lastActivityAt = Date.now();
        try {
          const msg = JSON.parse(ev.data) as {
            type: string;
            state: GameSnapshot;
            event?: Record<string, unknown>;
          };
          if (msg.state) {
            setSnapshot(msg.state);
            setConnected(true);
            onEventRef.current?.(msg.state, { type: msg.type, event: msg.event });
          }
        } catch {}
      };
    };

    const onDirectHostState = (ev: Event) => {
      if (disposed || role !== "host") return;
      const nextState = (ev as CustomEvent<GameSnapshot>).detail;
      if (nextState) {
        setSnapshot(nextState);
        setConnected(true);
      }
    };

    const wakeSync = () => {
      if (document.visibilityState === "visible") {
        connect();
        fetchNow();
      }
    };

    connect();
    fetchNow();

    document.addEventListener("visibilitychange", wakeSync);
    window.addEventListener("pageshow", wakeSync);
    window.addEventListener("online", wakeSync);
    if (role === "host") {
      window.addEventListener("jeopardy:host-state", onDirectHostState);
    }

    const fallback = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const stale = Date.now() - lastActivityAt > 8500;
      if (!es || es.readyState !== EventSource.OPEN || stale) {
        if (stale) {
          connect();
        }
        fetchNow();
      }
    }, 3000);

    return () => {
      disposed = true;
      clearInterval(fallback);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      document.removeEventListener("visibilitychange", wakeSync);
      window.removeEventListener("pageshow", wakeSync);
      window.removeEventListener("online", wakeSync);
      if (role === "host") {
        window.removeEventListener("jeopardy:host-state", onDirectHostState);
      }
      if (es) {
        try {
          es.close();
        } catch {}
      }
    };
  }, [eventsUrl, fetchNow, role]);

  return { snapshot, connected, refresh: fetchNow };
}
