import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import type { GameSnapshot, StreamEventMeta } from "../types";

const PING_INTERVAL_MS = 15_000;
const RECONNECT_DELAY_MS = 1500;
const STALE_TIMEOUT_MS = 35_000;

export function useGameStream(
  role: "public" | "host",
  onEvent?: (state: GameSnapshot, meta: StreamEventMeta) => void,
  playerId?: string
) {
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const wsPath =
    role === "host"
      ? "/api/host/ws"
      : playerId
        ? `/api/ws?playerId=${encodeURIComponent(playerId)}`
        : "/api/ws";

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
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;
    let lastActivityAt = Date.now();

    const clearPing = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, RECONNECT_DELAY_MS);
    };

    const connect = () => {
      if (disposed) return;
      clearPing();
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) {
        const old = ws;
        ws = null;
        try {
          old.close();
        } catch {}
      }

      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${wsProto}//${window.location.host}${wsPath}`;
      lastActivityAt = Date.now();
      const socket = new WebSocket(wsUrl);
      ws = socket;

      socket.onopen = () => {
        if (disposed || ws !== socket) return;
        lastActivityAt = Date.now();
        setConnected(true);
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        clearPing();
        pingTimer = setInterval(() => {
          if (disposed || ws !== socket) {
            clearPing();
            return;
          }
          if (socket.readyState === WebSocket.OPEN) {
            try {
              socket.send("ping");
            } catch {}
          }
        }, PING_INTERVAL_MS);
      };

      socket.onmessage = (ev) => {
        if (disposed || ws !== socket) return;
        lastActivityAt = Date.now();
        if (ev.data === "pong") {
          setConnected(true);
          return;
        }
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type: string;
            state?: GameSnapshot;
            event?: Record<string, unknown>;
          };
          if (msg.state) {
            setSnapshot(msg.state);
            setConnected(true);
            onEventRef.current?.(msg.state, { type: msg.type, event: msg.event });
          }
        } catch {}
      };

      socket.onerror = () => {
        if (disposed || ws !== socket) return;
        setConnected(false);
        scheduleReconnect();
      };

      socket.onclose = () => {
        if (disposed || ws !== socket) return;
        clearPing();
        setConnected(false);
        scheduleReconnect();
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
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          connect();
        }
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

    const watchdog = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const isOpen = ws && ws.readyState === WebSocket.OPEN;
      const stale = isOpen && Date.now() - lastActivityAt > STALE_TIMEOUT_MS;
      if (!ws || ws.readyState === WebSocket.CLOSED || stale) {
        connect();
        fetchNow();
      }
    }, 5000);

    return () => {
      disposed = true;
      clearInterval(watchdog);
      clearPing();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      document.removeEventListener("visibilitychange", wakeSync);
      window.removeEventListener("pageshow", wakeSync);
      window.removeEventListener("online", wakeSync);
      if (role === "host") {
        window.removeEventListener("jeopardy:host-state", onDirectHostState);
      }
      if (ws) {
        const old = ws;
        ws = null;
        try {
          old.close();
        } catch {}
      }
    };
  }, [wsPath, fetchNow, role]);

  return { snapshot, connected, refresh: fetchNow };
}
