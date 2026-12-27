"""Env config for the in-app assistant (docs/ai-chat-contracts-2026-11-17.md)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field

DEFAULT_MODEL = "claude-haiku-5-5"

# Claude Haiku 5.5, USD per million tokens (prompts under 100K tokens).
INPUT_USD_PER_MTOK = 0.10
OUTPUT_USD_PER_MTOK = 0.50
CACHE_READ_MULTIPLIER = 0.10
CACHE_WRITE_MULTIPLIER = 1.25

# The app gives up on a chat request after 60s (packages/api-client repository.ts); the
# turn deadline plus the service's grace (service.TURN_HARD_GRACE_SECONDS) stays under it.
MIN_TURN_DEADLINE_SECONDS = 15.0
MAX_TURN_DEADLINE_SECONDS = 50.0


def _env_flag(name: str, default: bool = False) -> bool:
    value = str(os.environ.get(name) or "").strip().lower()
    if not value:
        return default
    return value in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    try:
        return int(str(os.environ.get(name) or "").strip() or default)
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    try:
        return float(str(os.environ.get(name) or "").strip() or default)
    except ValueError:
        return default


def _env_ids(name: str) -> frozenset[str]:
    return frozenset(item.strip() for item in (os.environ.get(name) or "").split(",") if item.strip())


def _env_effort() -> str:
    value = (os.environ.get("ASSISTANT_EFFORT") or "low").strip().lower()
    return value if value in ("low", "medium", "high") else "low"


@dataclass(frozen=True)
class AssistantConfig:
    enabled: bool = False
    model: str = DEFAULT_MODEL
    # Typed questions per local day (owner 2026-12-15: 10 signed-in, 3 guest).
    daily_limit: int = 10
    guest_daily_limit: int = 3
    # Questions the app writes for the user (grading button, suggestion chips; request
    # origin "app_prompt") don't use the daily limit above; this separate cap stops abuse.
    app_prompt_daily_limit: int = 30
    # Ekalight Pro's fair-use ceiling (only read while the pro_paywall_enabled flag is on);
    # None = unlimited.
    pro_daily_limit: int | None = 100
    pro_free_daily_limit: int | None = None  # free cap once the Pro paywall is on; None = daily_limit
    unlimited_user_ids: frozenset[str] = field(default_factory=frozenset)
    # Staging: no per-user limit for anyone; the spend cap still applies.
    unlimited_all: bool = False
    daily_spend_cap_usd: float = 5.0
    # One person's model spend per UTC day; past it their turns stop (daily_limit) so a
    # heavy user can't run the shared cap dry for everyone. 0 = off. Unlimited ids skip it.
    user_daily_spend_cap_usd: float = 0.5
    # The same two caps for Pro callers behind the paywall: their own pool, so free and Pro
    # spending never block each other.
    pro_daily_spend_cap_usd: float = 25.0
    pro_user_daily_spend_cap_usd: float = 2.0
    max_tool_rounds: int = 4
    max_output_tokens: int = 4000
    # Haiku 5.5 effort: low|medium|high. Trades instruction-following for latency/cost.
    effort: str = "low"
    request_timeout_seconds: float = 60.0
    # Whole-turn budget (engine.py): past it no more tools run and the model answers with what it
    # has, or the turn ends with a "took too long" reply. Kept well under the app's 60s request timeout.
    turn_deadline_seconds: float = 45.0
    api_key: str | None = None
    # Replay market-wide answers across users (shared_answers.py).
    shared_answers: bool = True
    # Natural-language catalog search (smart_search.py): own per-user LLM-call cap.
    search_enabled: bool = False
    search_daily_limit: int = 100
    # The app abandons the request at ~6s; the interpretation call must finish well inside it.
    search_timeout_seconds: float = 4.0

    @classmethod
    def from_env(cls) -> "AssistantConfig":
        return cls(
            enabled=True,
            model=(os.environ.get("ASSISTANT_MODEL") or DEFAULT_MODEL).strip(),
            daily_limit=max(0, _env_int("ASSISTANT_DAILY_LIMIT", 10)),
            pro_free_daily_limit=(
                max(0, _env_int("PRO_FREE_CHAT_PER_DAY", 3)) if os.environ.get("PRO_FREE_CHAT_PER_DAY", "").strip() else None
            ),
            guest_daily_limit=max(0, _env_int("ASSISTANT_GUEST_DAILY_LIMIT", 3)),
            app_prompt_daily_limit=max(0, _env_int("ASSISTANT_APP_PROMPT_DAILY_LIMIT", 30)),
            # 0 or below = no ceiling for Pro.
            pro_daily_limit=_env_int("ASSISTANT_PRO_DAILY_LIMIT", 100) if _env_int("ASSISTANT_PRO_DAILY_LIMIT", 100) > 0 else None,
            unlimited_user_ids=_env_ids("ASSISTANT_UNLIMITED_USER_IDS"),
            unlimited_all=_env_flag("ASSISTANT_UNLIMITED_ALL"),
            daily_spend_cap_usd=max(0.0, _env_float("ASSISTANT_DAILY_SPEND_CAP_USD", 5.0)),
            user_daily_spend_cap_usd=max(0.0, _env_float("ASSISTANT_USER_DAILY_SPEND_CAP_USD", 0.5)),
            pro_daily_spend_cap_usd=max(0.0, _env_float("ASSISTANT_PRO_DAILY_SPEND_CAP_USD", 25.0)),
            pro_user_daily_spend_cap_usd=max(0.0, _env_float("ASSISTANT_PRO_USER_DAILY_SPEND_CAP_USD", 2.0)),
            max_tool_rounds=max(1, _env_int("ASSISTANT_MAX_TOOL_ROUNDS", 4)),
            max_output_tokens=max(256, _env_int("ASSISTANT_MAX_OUTPUT_TOKENS", 4000)),
            effort=_env_effort(),
            turn_deadline_seconds=min(MAX_TURN_DEADLINE_SECONDS, max(
                MIN_TURN_DEADLINE_SECONDS, _env_float("ASSISTANT_TURN_DEADLINE_SECONDS", 45.0)
            )),
            api_key=(os.environ.get("ANTHROPIC_API_KEY") or "").strip() or None,
            search_enabled=True,
            search_daily_limit=max(0, _env_int("ASSISTANT_SEARCH_DAILY_LIMIT", 100)),
            search_timeout_seconds=min(5.0, max(1.0, _env_float("ASSISTANT_SEARCH_TIMEOUT_SECONDS", 4.0))),
        )

    def spend_caps(self, *, pro: bool) -> tuple[float, float]:
        """(shared pool, one person) USD per day for this caller's pool."""
        if pro:
            return self.pro_daily_spend_cap_usd, self.pro_user_daily_spend_cap_usd
        return self.daily_spend_cap_usd, self.user_daily_spend_cap_usd

    def search_limit_for(self, user_id: str) -> int | None:
        """Smart-search LLM calls per UTC day; None = unlimited."""
        if self.unlimited_all or user_id in self.unlimited_user_ids:
            return None
        return self.search_daily_limit

    def app_prompt_limit_for(self, user_id: str) -> int | None:
        """App-written questions (origin app_prompt) per day; None = unlimited."""
        if self.unlimited_all or user_id in self.unlimited_user_ids:
            return None
        return self.app_prompt_daily_limit

    def limit_for(self, user_id: str, *, is_guest: bool) -> int | None:
        """Questions per UTC day; None = unlimited."""
        if self.unlimited_all or user_id in self.unlimited_user_ids:
            return None
        return self.guest_daily_limit if is_guest else self.daily_limit

    def paywalled_limit_for(self, user_id: str, *, is_guest: bool, is_pro: bool) -> int | None:
        """Questions per UTC day while the Ekalight Pro paywall is ON. The allowlist stays
        unlimited; Pro gets the fair-use ceiling; everyone else the free/guest cap even
        when ASSISTANT_UNLIMITED_ALL is set (so staging can exercise the paywall)."""
        if user_id in self.unlimited_user_ids:
            return None
        if is_pro and not is_guest:
            return self.pro_daily_limit
        if is_guest:
            return self.guest_daily_limit
        return self.daily_limit if self.pro_free_daily_limit is None else self.pro_free_daily_limit


def cost_usd(usage: object) -> float:
    """Cost of one Messages API response from its `usage` block."""

    def tokens(name: str) -> int:
        value = getattr(usage, name, None)
        return int(value) if isinstance(value, (int, float)) else 0

    per_input = INPUT_USD_PER_MTOK / 1_000_000
    return (
        tokens("input_tokens") * per_input
        + tokens("cache_read_input_tokens") * per_input * CACHE_READ_MULTIPLIER
        + tokens("cache_creation_input_tokens") * per_input * CACHE_WRITE_MULTIPLIER
        + tokens("output_tokens") * OUTPUT_USD_PER_MTOK / 1_000_000
    )
