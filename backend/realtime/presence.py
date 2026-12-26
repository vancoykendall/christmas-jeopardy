"""Player online ref-counts and microphone readiness registry."""

from __future__ import annotations

from backend.schemas.common import MicStatusState


class PresenceRegistry:
    """Tracks per-player active WS/SSE connection ref-counts and microphone status."""

    def __init__(self) -> None:
        self._online_counts: dict[str, int] = {}
        self._mic_status: dict[str, tuple[bool, MicStatusState]] = {}

    def clear(self) -> None:
        self._online_counts.clear()
        self._mic_status.clear()

    def is_online(self, player_id: str, *, from_phone: bool) -> bool:
        return (not from_phone) or (self._online_counts.get(player_id, 0) > 0)

    def register_connection(self, player_id: str) -> bool:
        """Increment connection count. Returns True if player transitioned offline -> online."""
        prev = self._online_counts.get(player_id, 0)
        self._online_counts[player_id] = prev + 1
        return prev == 0

    def unregister_connection(self, player_id: str) -> bool:
        """Decrement connection count. Returns True if player transitioned online -> offline."""
        remaining = self._online_counts.get(player_id, 0) - 1
        if remaining <= 0:
            self._online_counts.pop(player_id, None)
            self._mic_status.pop(player_id, None)
            return True
        self._online_counts[player_id] = remaining
        return False

    def remove_player(self, player_id: str) -> None:
        self._online_counts.pop(player_id, None)
        self._mic_status.pop(player_id, None)

    def get_mic_status(self, player_id: str) -> tuple[bool, MicStatusState]:
        return self._mic_status.get(player_id, (False, "unknown"))

    def set_mic_status(self, player_id: str, mic_ready: bool, mic_state: MicStatusState) -> bool:
        """Update mic status. Returns True if status actually changed."""
        new_val = (mic_ready, mic_state)
        if self._mic_status.get(player_id) == new_val:
            return False
        self._mic_status[player_id] = new_val
        return True
