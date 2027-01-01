"""Assistant request handling: limits, idempotency, persistence around the
engine. Methods return (http_status, json_payload); routes.py only does HTTP."""

from __future__ import annotations

import asyncio
import logging
import re
import time
import weakref
from dataclasses import dataclass
from typing import Any

from mcp_server.assistant.analytics import EVENT_FEEDBACK, TurnAnalytics
from mcp_server.assistant.config import AssistantConfig
from mcp_server.assistant import help_actions
from mcp_server.assistant.direct_add import TurnWrites, UndoUnavailable, undo_expired
from mcp_server.assistant import shared_answers
from mcp_server.assistant.engine import (
    SYSTEM_PROMPT,
    TIMEOUT_TEXT,
    AssistantEngine,
    AssistantFailed,
    TurnResult,
    attached_cards_context,
    cache_hit_ratio,
    last_choice_card_ids,
    photo_wording,
    picked_cards_context,
)
from mcp_server.assistant.flags import flag_turn
from mcp_server.assistant import (
    bulk_actions, collection_moves, finish, followups, game_scope, page_context, photo_followup, photo_scan,
    price_history_ask, tray_actions, typed_lookup,
)
from mcp_server.assistant.store import (
    FEEDBACK_NOTE_CHARS,
    FEEDBACK_RATINGS,
    FEEDBACK_REASONS,
    AssistantStore,
    user_day,
    user_resets_at,
    utc_day,
)
from mcp_server.assistant.tools import AssistantToolbox

import client_day
import photo_card_reader
import pro_entitlements
from request_auth import RequestIdentity

logger = logging.getLogger("ekalight.assistant")

MAX_TEXT_CHARS = 1000
MAX_CONTEXT_CARDS = 20
# A chat photo can hold a whole binder page or listing (photo_card_detector caps at 30).
MAX_ATTACHED_CARDS = 30
MAX_CLIENT_ID_CHARS = 100
SOURCES = ("home", "scanner")
# Who wrote the question: "typed" by the user or "app_prompt" (the app's words). Owner 2026-12-30: a
# tapped suggestion counts like a typed question; only free_app_prompt() keeps its own cap.
ORIGINS = ("typed", "app_prompt")
APP_PROMPT = "app_prompt"
# The grading sheet's and grading card's "Ask Ekalight" buttons (grading-analysis-sheet.tsx, askWhyPrompt).
_GRADING_BUTTON = re.compile(r"Is my .+ Help me pick a tier\.|Why (?:grade|sell|hold|isn't) my .+")
_ADD_PHOTO_CARDS = re.compile(r"Add all \d+ to my collection")
DIRECT_ADD_CAPABILITY = "direct_add"
# PostHog review table: enough text to judge an answer without opening the DB.
ANALYTICS_QUESTION_CHARS = 200
ANALYTICS_ANSWER_CHARS = 300
# The engine ends a turn at its deadline; this backstop cancels one still running past
# deadline + grace (a stuck call) so the reply always beats the app's 60s request timeout.
TURN_HARD_GRACE_SECONDS = 6.0
# A second question from the same user waits this long for the first to finish, then gets
# assistant_busy (a real answer in the app) instead of queueing into the app's timeout.
USER_LOCK_WAIT_SECONDS = 15.0


def free_app_prompt(request: dict[str, Any]) -> bool:
    """App-written messages that don't use a daily question: answering "which one?" by tapping a card,
    a photo sent on its own (photos have their own limit), "Add all N" after one, and the grading buttons."""
    if request.get("origin") != APP_PROMPT:
        return False
    text = request["text"].strip()
    if request.get("attached_card_ids") or _ADD_PHOTO_CARDS.fullmatch(text):
        return True
    if request.get("thread_id"):
        return bool(request.get("card_ids"))
    return (request.get("page") or {}).get("kind") == "card" and _GRADING_BUTTON.fullmatch(text) is not None


@dataclass(frozen=True)
class Caller:
    user_id: str
    is_guest: bool
    # The app's IANA zone (X-Client-Timezone): the daily cap resets at the user's local
    # midnight. None (MCP connector, evals, older apps) = UTC.
    timezone: str | None = None

    @property
    def day(self) -> str:
        return user_day(self.timezone)


def _bad(detail: str) -> tuple[int, dict[str, Any]]:
    return 400, {"error": "invalid_request", "detail": detail}


NOT_FOUND = (404, {"error": "not_found"})


class AssistantService:
    def __init__(
        self,
        config: AssistantConfig,
        store: AssistantStore,
        toolbox: AssistantToolbox,
        engine: AssistantEngine | None,
        analytics: TurnAnalytics | None = None,
    ) -> None:
        self.config = config
        self.analytics = analytics or TurnAnalytics.from_env()
        self.store = store
        self.toolbox = toolbox
        self.engine = engine
        # One turn at a time per user: keeps the limit check and the
        # client_message_id lookup race-free (single MCP process).
        self._locks: weakref.WeakValueDictionary[str, asyncio.Lock] = weakref.WeakValueDictionary()
        self.shared = shared_answers.SharedAnswerStore(lambda: self.store.conn)
        # Natural-language search (smart_search.py); set by build_assistant_service.
        self.smart_search: Any | None = None

    @property
    def available(self) -> bool:
        return self.config.enabled and self.engine is not None

    def _lock(self, user_id: str) -> asyncio.Lock:
        lock = self._locks.get(user_id)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[user_id] = lock
        return lock

    async def search(self, caller: Caller, body: Any) -> tuple[int, dict[str, Any]]:
        if self.smart_search is None:
            return NOT_FOUND
        return await self.smart_search.handle(caller, body)

    # --- usage ---------------------------------------------------------------

    def _paywall_sync(self, caller: Caller) -> tuple[bool, bool]:
        """(Ekalight Pro paywall on, caller is Pro). Off on any read error: the flag
        must never block chat by accident."""
        try:
            conn = self.store.conn
            if not pro_entitlements.paywall_enabled_for(conn, None if caller.is_guest else caller.user_id):
                return False, False
            return True, (not caller.is_guest) and pro_entitlements.is_pro(conn, caller.user_id)
        except Exception:  # noqa: BLE001
            logger.exception("assistant paywall read failed")
            return False, False

    def _limit_sync(self, caller: Caller) -> tuple[int | None, bool]:
        """(questions per day or None, the limit is the paywall's free cap)."""
        paywall, pro = self._paywall_sync(caller)
        if not paywall:
            return self.config.limit_for(caller.user_id, is_guest=caller.is_guest), False
        limit = self.config.paywalled_limit_for(caller.user_id, is_guest=caller.is_guest, is_pro=pro)
        return limit, limit is not None and not pro and caller.user_id not in self.config.unlimited_user_ids

    def _usage_sync(self, caller: Caller) -> dict[str, Any]:
        limit, _ = self._limit_sync(caller)
        used, _ = self.store.usage_row(caller.user_id, caller.day)
        app_limit = self.config.app_prompt_limit_for(caller.user_id)
        app_used = self.store.app_prompts_today(caller.user_id, caller.day)
        return {
            "limit": limit,
            "used_today": used,
            "remaining_today": None if limit is None else max(0, limit - used),
            "resets_at": user_resets_at(caller.timezone),
            "is_guest": caller.is_guest,
            # App-written questions (origin app_prompt): their own cap, not counted above.
            "app_prompt_limit": app_limit,
            "app_prompts_used_today": app_used,
        }

    async def usage(self, caller: Caller) -> tuple[int, dict[str, Any]]:
        return 200, await asyncio.to_thread(self._usage_sync, caller)

    # --- messages ------------------------------------------------------------

    @staticmethod
    def _parse_message_body(body: Any) -> tuple[dict[str, Any] | None, tuple[int, dict[str, Any]] | None]:
        if not isinstance(body, dict):
            return None, _bad("body must be a JSON object")
        thread_id = body.get("thread_id")
        if thread_id is not None and (not isinstance(thread_id, str) or not thread_id.strip()):
            return None, _bad("thread_id must be a string or null")
        client_message_id = body.get("client_message_id")
        if not isinstance(client_message_id, str) or not client_message_id.strip():
            return None, _bad("client_message_id is required")
        if len(client_message_id) > MAX_CLIENT_ID_CHARS:
            return None, _bad("client_message_id is too long")
        text = body.get("text")
        if not isinstance(text, str) or not text.strip():
            return None, _bad("text is required")
        text = text.strip()
        if len(text) > MAX_TEXT_CHARS:
            return None, _bad(f"text must be at most {MAX_TEXT_CHARS} characters")
        context = body.get("context") or {}
        if not isinstance(context, dict):
            return None, _bad("context must be an object")
        source = context.get("source")
        if source is not None and source not in SOURCES:
            return None, _bad("context.source must be home or scanner")
        card_ids = context.get("card_ids") or []
        if not isinstance(card_ids, list) or not all(isinstance(item, str) for item in card_ids):
            return None, _bad("context.card_ids must be a list of card ids")
        if len(card_ids) > MAX_CONTEXT_CARDS:
            return None, _bad(f"context.card_ids holds at most {MAX_CONTEXT_CARDS} ids")
        card_ids = list(dict.fromkeys(item.strip() for item in card_ids if item.strip()))
        # Cards the user attached to THIS message (a chat photo the scanner identified).
        # Any turn may carry them; card_ids stays the scan tray's.
        attached_card_ids = context.get("attached_card_ids") or []
        if not isinstance(attached_card_ids, list) or not all(isinstance(item, str) for item in attached_card_ids):
            return None, _bad("context.attached_card_ids must be a list of card ids")
        if len(attached_card_ids) > MAX_ATTACHED_CARDS:
            return None, _bad(f"context.attached_card_ids holds at most {MAX_ATTACHED_CARDS} ids")
        attached_card_ids = list(dict.fromkeys(item.strip() for item in attached_card_ids if item.strip()))
        game = context.get("game")
        if game is not None and not isinstance(game, str):
            return None, _bad("context.game must be a string")
        # The page the floating bubble opened the chat from (additive; older apps omit it).
        page, page_error = page_context.parse_page(context.get("page"))
        if page_error:
            return None, _bad(page_error)
        # The scan tray's rows (additive 2026-11-22): what tray actions act on, sent every turn of a
        # chat opened from the scanner. Older apps omit it.
        tray_rows, tray_error = tray_actions.parse_tray_rows(context.get("tray_rows"))
        if tray_error:
            return None, _bad(tray_error)
        origin = body.get("origin")
        if origin is not None and origin not in ORIGINS:
            return None, _bad("origin must be typed or app_prompt")
        return {
            "origin": origin or "typed",
            "thread_id": thread_id.strip() if thread_id else None,
            "client_message_id": client_message_id.strip(),
            "text": text,
            "source": source or "home",
            "card_ids": card_ids,
            "attached_card_ids": attached_card_ids,
            # The screen's game (Home market picker / scanner lane). A game this server doesn't
            # know (newer app) is ignored, not rejected: resolution falls through to the collection.
            "game": game_scope.supported_game(game) or game_scope.supported_game(page_context.page_game(page)),
            "page": page,
            "tray_rows": tray_rows,
            # Older app builds render any action as a Confirm card; a direct add
            # there would be added twice on Confirm, so they only get proposals.
            "direct_add": isinstance(capabilities := body.get("capabilities"), list)
            and DIRECT_ADD_CAPABILITY in capabilities,
            # Builds that render batch results: adds write in the turn, removals ask "Type okay".
            "bulk": isinstance(capabilities, list) and bulk_actions.BULK_CAPABILITY in capabilities,
            # Builds that render Copy listing / Open Settings / Share buttons (1.5.0 and older don't).
            "link_actions": isinstance(capabilities, list) and help_actions.LINK_ACTIONS_CAPABILITY in capabilities,
        }, None

    async def send(self, caller: Caller, body: Any) -> tuple[int, dict[str, Any]]:
        if not self.available:
            return 503, {"error": "assistant_disabled"}
        request, error = self._parse_message_body(body)
        if error is not None:
            return error
        assert request is not None
        # The turn's clock starts at receipt: lock waits and prep count against it.
        deadline = time.monotonic() + self.config.turn_deadline_seconds
        lock = self._lock(caller.user_id)
        try:
            await asyncio.wait_for(lock.acquire(), timeout=USER_LOCK_WAIT_SECONDS)
        except TimeoutError:
            logger.warning("assistant user lock wait timed out user=%s", caller.user_id)
            return 503, {"error": "assistant_busy"}
        try:
            # The turn's tools (worth-grading marks today's cards) read the caller's day.
            with client_day.client_timezone_scope(caller.timezone):
                return await self._send_locked(caller, request, deadline)
        finally:
            lock.release()

    def _resolve_game_sync(self, caller: Caller, request: dict[str, Any]) -> game_scope.GameScope:
        thread_id = request["thread_id"]
        thread_game = self.store.thread_game(caller.user_id, thread_id) if thread_id else None
        # Guests skip the collection step (owner decision); signed-in users rank their games.
        collection = () if caller.is_guest else game_scope.collection_games(self.store.conn, caller.user_id)
        return game_scope.resolve_game(
            request["text"], thread_game=thread_game, context_game=request.get("game"), collection=collection
        )

    async def _send_locked(
        self, caller: Caller, request: dict[str, Any], deadline: float | None = None
    ) -> tuple[int, dict[str, Any]]:
        user_id = caller.user_id
        replay = await asyncio.to_thread(self.store.find_turn, user_id, request["client_message_id"])
        if replay is not None:
            question, reply = replay
            return 200, {
                "thread_id": reply["thread_id"],
                "user_message": question,
                "message": reply,
                "usage": await asyncio.to_thread(self._usage_sync, caller),
            }

        thread_id = request["thread_id"]
        if thread_id is not None and await asyncio.to_thread(self.store.owned_thread, user_id, thread_id) is None:
            return NOT_FOUND

        # A removal this thread asked about: "okay" runs it (no model call); anything else cancels it.
        # A create+move ask (collection_moves.py): yes runs it, no drops it (neither calls the model).
        removal_note = None
        if thread_id is not None:
            pending = await asyncio.to_thread(lambda: bulk_actions.load_pending(self.store.conn, user_id, thread_id))
            if pending is not None and pending.get("kind") == collection_moves.PENDING_KIND:
                if collection_moves.is_yes(request["text"], pending):
                    return await self._confirm_create(caller, request, thread_id, pending)
                await asyncio.to_thread(lambda: bulk_actions.clear_pending(self.store.conn, user_id, thread_id))
                if collection_moves.is_no(request["text"]):
                    return await self._decline_create(caller, request, thread_id)
                removal_note = collection_moves.CANCELLED_NOTE
            elif pending is not None:
                if bulk_actions.is_confirmation(request["text"]):
                    return await self._confirm_removal(caller, request, thread_id, pending)
                await asyncio.to_thread(lambda: bulk_actions.clear_pending(self.store.conn, user_id, thread_id))
                removal_note = bulk_actions.CANCELLED_NOTE

        # The caller's local day: their question count + their own spend.
        day = caller.day
        scope = await asyncio.to_thread(self._resolve_game_sync, caller, request)
        usage = await asyncio.to_thread(self._usage_sync, caller)
        if free_app_prompt(request):
            # These never use the daily limit; their own cap stops abuse.
            app_limit = usage["app_prompt_limit"]
            if app_limit is not None and usage["app_prompts_used_today"] >= app_limit:
                return 429, {"error": "daily_limit", "usage": usage, "origin": APP_PROMPT}
        elif usage["limit"] is not None and usage["used_today"] >= usage["limit"]:
            _, paywalled = await asyncio.to_thread(self._limit_sync, caller)
            # `paywall: true` = the free cap of Ekalight Pro (the app shows the paywall).
            return 429, {"error": "daily_limit", "usage": usage, **({"paywall": True} if paywalled else {})}
        # A shared answer costs nothing, so it is served before the spend cap check.
        shared_key, shared_version, question_norm, knowledge_key = None, None, "", None
        if self.config.shared_answers and shared_answers.request_eligible(request):
            question_norm = shared_answers.normalize_question(request["text"])
            fingerprint = shared_answers.engine_fingerprint(self.config.model, SYSTEM_PROMPT)
            # Knowledge answers don't depend on prices, so they are looked up without a version read.
            knowledge_key = shared_answers.cache_key(
                question_norm, version=shared_answers.KNOWLEDGE_VERSION, fingerprint=fingerprint,
                # The turn note names the game, so even a knowledge answer is kept per game.
                scope=f"{shared_answers.KNOWLEDGE_SCOPE}|{scope.cache_scope}",
            )
            cached = await asyncio.to_thread(self.shared.get, knowledge_key, shared_answers.KNOWLEDGE_VERSION)
            if cached is not None:
                return await self._send_cached(caller, request, cached, day, scope)
            try:
                # Resolve the connection inside the worker: connections are per-thread
                # (check_same_thread), so one fetched on the loop thread fails there.
                shared_version = await asyncio.to_thread(lambda: shared_answers.data_version(self.store.conn))
            except Exception:  # noqa: BLE001 - the cache must never fail a question
                logger.exception("assistant shared answer version failed")
            if shared_version:
                shared_key = shared_answers.cache_key(
                    question_norm, version=shared_version, fingerprint=fingerprint, scope=scope.cache_scope
                )
                cached = await asyncio.to_thread(self.shared.get, shared_key, shared_version)
                if cached is not None:
                    return await self._send_cached(caller, request, cached, day, scope)
        # The server-wide budget stays on the UTC day.
        pro = await asyncio.to_thread(self.store.spends_as_pro, user_id)
        shared_cap, user_cap = self.config.spend_caps(pro=pro)
        spent = await asyncio.to_thread(self.store.spend_today, utc_day(), pro=pro)
        if spent >= shared_cap:
            logger.warning("assistant daily spend cap reached pro=%s: %.4f >= %.2f", pro, spent, shared_cap)
            return 503, {"error": "assistant_busy"}
        if user_cap > 0 and user_id not in self.config.unlimited_user_ids:
            _, user_spent = await asyncio.to_thread(self.store.usage_row, user_id, day)
            if user_spent >= user_cap:
                # Fair use: this person's own budget for today, not the shared one. No paywall
                # flag: it's a cost ceiling (a higher one for Pro), not the free question limit.
                logger.warning("assistant user spend cap reached user=%s %.4f >= %.2f", user_id, user_spent, user_cap)
                return 429, {"error": "daily_limit", "usage": usage}

        history = await asyncio.to_thread(self.store.history, user_id, thread_id) if thread_id else []
        if request.get("bulk") and not (request["card_ids"] or request.get("attached_card_ids") or request.get("tray_rows")):
            whole_photo = photo_followup.find(history, request["text"])
            if whole_photo and photo_followup.wants_all_added(whole_photo, request["text"]):
                return await self._add_photo_cards(caller, request, thread_id, whole_photo)
        thread_refs = await asyncio.to_thread(self.store.thread_card_refs, user_id, thread_id) if thread_id else []
        # card_ids that are a tap on the last reply's choice tiles are a pick, not the scan tray.
        choice_ids = last_choice_card_ids(history)
        picked = bool(request["card_ids"]) and set(request["card_ids"]) <= choice_ids
        tray = (
            await asyncio.to_thread(self.toolbox.scanner_context, request["card_ids"]) if request["card_ids"] else None
        )
        if picked:
            tray = picked_cards_context(tray)
        tray_rows = request.get("tray_rows") or []
        rows_note = (
            await asyncio.to_thread(
                self.toolbox.tray_rows_context, tray_rows, opened_with_tray=bool(request["card_ids"]) and not picked
            )
            if tray_rows else None
        )
        if rows_note and not picked:
            tray = None  # the numbered rows ARE the scan-tray note
        attached_ids = request.get("attached_card_ids") or []
        page = request.get("page")
        page_ids = [card_id for card_id in page_context.page_card_ids(page) if card_id not in request["card_ids"]]
        page_note = page_context.page_note(
            page, await asyncio.to_thread(self.toolbox.scanner_context, page_ids) if page_ids else None
        )
        # The app sends only the scanner's top match; how sure it was is in the asker's own recent scan.
        earlier = [str(item.get("text") or "") for item in history if item.get("role") == "user"]
        photo = (
            await asyncio.to_thread(
                lambda: photo_scan.photo_match(
                    self.toolbox.conn, user_id, attached_ids, question=request["text"], earlier=earlier,
                    page_ids=page_context.page_card_ids(page),
                )
            )
            if attached_ids else photo_scan.PhotoMatch()
        )
        candidate_ids = [card["card_id"] for card in photo.candidates]
        if photo.resolved_id:
            attached_ids = [photo.resolved_id]
        photo_printings: dict[str, list[str]] = {}
        if attached_ids and not candidate_ids:
            photo_printings = await asyncio.to_thread(
                lambda: photo_scan.photo_printings(self.toolbox.conn, user_id, attached_ids)
            )
        attached = None
        if candidate_ids:
            attached = photo_scan.unsure_context(
                await asyncio.to_thread(self.toolbox.scanner_context, candidate_ids), earlier
            )
        elif attached_ids:
            attached = attached_cards_context(
                await asyncio.to_thread(self.toolbox.scanner_context, attached_ids, photo_printings)
            )
            if attached and photo_printings:
                attached += "\n" + photo_scan.PRINTING_RULE
            if attached and photo.unsure_ids:
                attached += "\n" + photo_scan.hedge_note(photo.unsure_ids)
        shown_ids = {str(card["card_id"]) for item in history for card in item.get("cards") or []}
        # A scanned, tapped or photographed card is the subject already; only typed text needs tying back.
        typed_only = not (request["card_ids"] or attached_ids or tray_rows or removal_note)
        followup = followups.followup_note(history, request["text"]) if typed_only else None
        if followup and followups.is_fragment(request["text"]):
            thread_refs = []  # "ex" extends the last question; older cards only invite a wrong match
        gold = (
            await asyncio.to_thread(lambda: finish.gold_note(self.toolbox.conn, history, request["text"]))
            if typed_only else None
        )
        # "35/102", "30th", "… choas rising": what the catalog says the words are beats the wording-only note.
        typed = (
            await asyncio.to_thread(
                lambda: typed_lookup.note(self.toolbox.conn, history, request["text"], game=scope.game)
            )
            if typed_only and not gold else None
        )
        if typed:
            adding = followups.answers_add_ask(history, request["text"])
            followup, thread_refs = f"{followup}\n{typed}" if adding and followup else typed, []
        # A photo from the last few messages is still what "all the cards" means (photo_followup.py).
        last_photo = photo_followup.find(history, request["text"]) if typed_only else None
        photo_note = (
            photo_followup.note(
                last_photo,
                await asyncio.to_thread(self.toolbox.scanner_context, last_photo.card_ids, last_photo.printings),
            )
            if last_photo else None
        )
        if last_photo and photo_note and last_photo.printings:
            photo_note += "\n" + photo_scan.PRINTING_RULE
        # The scan tray's rows ride every turn and an earlier photo stays in play, so neither rules this out.
        history_lookup = (
            None if request["card_ids"] or attached_ids or removal_note
            else price_history_ask.find(history, request["text"], page_ids)
        )
        if history_lookup:
            followup, gold, thread_refs = price_history_ask.note(history_lookup), None, []
        whole_photo_ids = last_photo.card_ids if last_photo and photo_note and last_photo.whole else []
        if gold or whole_photo_ids:
            followup, thread_refs = None, []  # the note names the cards; older ones only invite a wrong match
        memory = (
            await asyncio.to_thread(self.toolbox.thread_memory_context, thread_refs, shown_ids) if thread_refs else None
        )
        context = "\n\n".join(
            part for part in (
                game_scope.scope_note(scope), memory, page_note, tray, rows_note, attached, photo_note, removal_note,
                None if history_lookup else followups.age_note(history), gold or followup,
            ) if part
        )
        context_card_ids = list(dict.fromkeys(
            [*request["card_ids"], *page_ids, *(candidate_ids or attached_ids), *(row["card_id"] for row in tray_rows),
             *(last_photo.card_ids if last_photo and photo_note and not last_photo.moved_on else [])]
        ))
        context_cards = {
            "picked" if picked else "scanned": list(request["card_ids"]),
            "attached": list(attached_ids),
            "page": page_ids,
            **({"attached_printings": photo_printings} if photo_printings else {}),
            **({"attached_unsure": list(photo.unsure_ids)} if photo.unsure_ids else {}),
        }
        if last_photo and photo_note and (whole_photo_ids or not last_photo.moved_on):
            photo_printings = last_photo.printings
        assert self.engine is not None
        if deadline is None:
            deadline = time.monotonic() + self.config.turn_deadline_seconds
        try:
            turn = await asyncio.wait_for(
                self.engine.run_turn(
                    owner_user_id=user_id, history=history, question=request["text"], context=context,
                    context_card_ids=context_card_ids,
                    client_message_id=(
                        request["client_message_id"] if request["direct_add"] or request.get("bulk") else None
                    ),
                    bulk=bool(request.get("bulk")),
                    link_actions=bool(request.get("link_actions")),
                    game_scope=scope,
                    deadline=deadline,
                    thread_refs=thread_refs,
                    tray_rows=tray_rows,
                    photo_card_count=sum(
                        len(photo_printings.get(card_id) or [""]) for card_id in attached_ids or whole_photo_ids
                    ),
                    **({"photo_printings": photo_printings} if photo_printings else {}),
                    **({"history_lookup": history_lookup} if history_lookup else {}),
                    **({"photo_followup_ids": whole_photo_ids} if whole_photo_ids else {}),
                    **({"photo_candidate_ids": candidate_ids} if candidate_ids else {}),
                ),
                timeout=max(1.0, deadline + TURN_HARD_GRACE_SECONDS - time.monotonic()),
            )
        except TimeoutError:
            logger.warning("assistant turn passed the hard deadline user=%s; replying with the timeout text", user_id)
            turn = TurnResult(text=TIMEOUT_TEXT, status="error", stop_reason="deadline")
            turn.latency_ms = int((time.monotonic() - deadline + self.config.turn_deadline_seconds) * 1000)
        except AssistantFailed as failure:
            await asyncio.to_thread(self.store.record_failed_cost, user_id, day, failure.cost_usd)
            logger.info(
                "assistant_turn_failed user=%s source=%s cost_usd=%.6f", user_id, request["source"], failure.cost_usd
            )
            self.analytics.capture(
                user_id,
                {"status": "failed", "cost_usd": round(failure.cost_usd, 6), "source": request["source"],
                 "is_guest": caller.is_guest, "model": self.config.model,
                 "flags": ["refusal_or_error"], "flag_count": 1,
                 "question": request["text"][:ANALYTICS_QUESTION_CHARS], "thread_id": thread_id},
            )
            return 502, {"error": "assistant_failed"}

        photo_ids = [] if candidate_ids else attached_ids or whole_photo_ids
        if (request.get("attached_card_ids") or whole_photo_ids) and not (request["card_ids"] or tray_rows):
            turn.text = photo_wording(turn.text)
        if photo_ids and request.get("bulk") and turn.status == "ok" and not turn.actions and turn.choice is None:
            chip = photo_followup.add_suggestion(len(photo_followup.copies(photo_ids, photo_printings)))
            turn.suggestions = [chip, *(item for item in turn.suggestions if "collection" not in item.casefold())][:3]
        if request.get("attached_card_ids") and turn.status == "ok":
            try:
                await asyncio.to_thread(lambda: photo_card_reader.mark_sent(self.store.conn, user_id))
            except Exception:  # noqa: BLE001 - counting a photo must never fail an answer
                logger.exception("assistant photo count failed")
            limit_message = await asyncio.to_thread(
                lambda: photo_card_reader.limit_message(self.store.conn, user_id)
            )
            if limit_message:
                turn.text = f"{turn.text}\n\n{limit_message}"

        try:
            flags = flag_turn(request["text"], turn, request)
        except Exception:  # noqa: BLE001 - review flags must never fail an answer
            logger.exception("assistant flag_turn failed")
            flags = []
        reply = {
            "flags": flags,
            "text": turn.text,
            "cards": turn.cards,
            "cards_label": turn.cards_label,
            "cards_view_all": turn.cards_view_all,
            "actions": turn.actions,
            "suggestions": game_scope.with_switch_suggestion(
                turn.suggestions, game_scope.switch_suggestion(scope, turn.scoped_game), turn.scoped_game
            ),
            "charts": turn.charts,
            "sets": turn.sets,
            "choice": turn.choice,
            "verdicts": getattr(turn, "verdicts", None) or [],
            "status": turn.status,
            "input_tokens": turn.input_tokens,
            "output_tokens": turn.output_tokens,
            "cache_read_tokens": turn.cache_read_tokens,
            "cache_write_tokens": turn.cache_write_tokens,
            "cost_usd": round(turn.cost_usd, 6),
            "tools_used": turn.tools_used,
            "tool_calls": turn.tool_calls,
        }
        try:
            if turn.choice is not None or getattr(turn, "pending_removal", None) or getattr(turn, "pending_create", None):
                pass  # a pick-a-printing reply or a removal ask belongs to this user's write, never shared
            elif knowledge_key and shared_answers.knowledge_cacheable(request["text"], turn, flags):
                await asyncio.to_thread(
                    self.shared.put, knowledge_key, question_norm=question_norm,
                    version=shared_answers.KNOWLEDGE_VERSION, reply=shared_answers.shared_reply(turn),
                    ttl=shared_answers.KNOWLEDGE_TTL,
                )
            elif shared_key and shared_answers.turn_cacheable(turn, flags):
                await asyncio.to_thread(
                    self.shared.put, shared_key, question_norm=question_norm, version=shared_version,
                    reply=shared_answers.shared_reply(turn),
                )
        except Exception:  # noqa: BLE001
            logger.exception("assistant shared answer store failed")
        thread_id, question, message = await asyncio.to_thread(
            self.store.save_turn,
            user_id,
            thread_id=thread_id,
            client_message_id=request["client_message_id"],
            question=request["text"],
            reply=reply,
            counted=turn.status == "ok",
            day=day,
            game=scope.remembered or turn.scoped_game,
            context_cards=context_cards,
            app_prompt=free_app_prompt(request),
        )
        if getattr(turn, "pending_removal", None) and turn.status == "ok":
            await asyncio.to_thread(
                lambda: bulk_actions.save_pending(self.store.conn, user_id, thread_id, turn.pending_removal)
            )
        elif getattr(turn, "pending_create", None) and turn.status == "ok":
            await asyncio.to_thread(
                lambda: bulk_actions.save_pending(self.store.conn, user_id, thread_id, turn.pending_create)
            )
        logger.info(
            "assistant_turn user=%s source=%s game=%s game_from=%s status=%s stop=%s rounds=%d tools=%s in=%d "
            "out=%d cache_read=%d cache_write=%d cache_hit=%.2f cost_usd=%.6f latency_ms=%d flags=%s",
            user_id,
            request["source"],
            turn.scoped_game or "-",
            scope.source,
            turn.status,
            turn.stop_reason,
            turn.rounds,
            ",".join(turn.tools_used) or "-",
            turn.input_tokens,
            turn.output_tokens,
            turn.cache_read_tokens,
            turn.cache_write_tokens,
            cache_hit_ratio(turn.input_tokens, turn.cache_read_tokens),
            turn.cost_usd,
            turn.latency_ms,
            ",".join(flags) or "-",
        )
        self.analytics.capture(
            user_id,
            {
                "status": turn.status,
                "cost_usd": round(turn.cost_usd, 6),
                "input_tokens": turn.input_tokens,
                "output_tokens": turn.output_tokens,
                "cache_read_tokens": turn.cache_read_tokens,
                "cache_write_tokens": turn.cache_write_tokens,
                "cache_hit_ratio": cache_hit_ratio(turn.input_tokens, turn.cache_read_tokens),
                "rounds": turn.rounds,
                "tools": list(turn.tools_used),
                "latency_ms": turn.latency_ms,
                "source": request["source"],
                "page_kind": (page or {}).get("kind"),
                "origin": request.get("origin") or "typed",
                "game": turn.scoped_game,
                "game_source": scope.source,
                "is_guest": caller.is_guest,
                "model": self.config.model,
                "flags": flags,
                "flag_count": len(flags),
                "question": request["text"][:ANALYTICS_QUESTION_CHARS],
                "answer_preview": turn.text[:ANALYTICS_ANSWER_CHARS],
                "thread_id": thread_id,
                "message_id": message["id"],
                "cached": False,
            },
        )
        return 200, {
            "thread_id": thread_id,
            "user_message": question,
            "message": message,
            "usage": await asyncio.to_thread(self._usage_sync, caller),
        }

    async def _send_cached(
        self, caller: Caller, request: dict[str, Any], cached: dict[str, Any], day: str,
        scope: game_scope.GameScope,
    ) -> tuple[int, dict[str, Any]]:
        """Replay a shared market answer: no LLM call, still a counted question."""
        user_id = caller.user_id
        reply = shared_answers.replay(cached)
        scoped_game = game_scope.supported_game(cached.get("scoped_game"))
        # The game-switch chip is this asker's (their collection), never the first asker's.
        reply["suggestions"] = game_scope.with_switch_suggestion(
            reply["suggestions"], game_scope.switch_suggestion(scope, scoped_game), scoped_game
        )
        thread_id, question, message = await asyncio.to_thread(
            self.store.save_turn,
            user_id,
            thread_id=None,
            client_message_id=request["client_message_id"],
            question=request["text"],
            reply=reply,
            counted=True,
            day=day,
            game=scope.remembered or scoped_game,
            app_prompt=free_app_prompt(request),
        )
        await asyncio.to_thread(self.store.mark_cached, user_id, message["id"])
        logger.info(
            "assistant_turn user=%s source=%s status=ok cached=1 tools=%s cost_usd=0",
            user_id, request["source"], ",".join(reply["tools_used"]) or "-",
        )
        self.analytics.capture(
            user_id,
            {
                "status": "ok",
                "cached": True,
                "cost_usd": 0.0,
                "input_tokens": 0,
                "output_tokens": 0,
                "rounds": 0,
                "tools": list(reply["tools_used"]),
                "latency_ms": 0,
                "source": request["source"],
                "is_guest": caller.is_guest,
                "model": self.config.model,
                "flags": [],
                "flag_count": 0,
                "question": request["text"][:ANALYTICS_QUESTION_CHARS],
                "answer_preview": reply["text"][:ANALYTICS_ANSWER_CHARS],
                "thread_id": thread_id,
                "message_id": message["id"],
            },
        )
        return 200, {
            "thread_id": thread_id,
            "user_message": question,
            "message": message,
            "usage": await asyncio.to_thread(self._usage_sync, caller),
        }

    # --- threads -------------------------------------------------------------

    @staticmethod
    def _int_param(raw: str | None, *, default: int, maximum: int) -> int | None:
        if raw in (None, ""):
            return default
        try:
            value = int(raw)
        except ValueError:
            return None
        return value if 1 <= value <= maximum else None

    async def list_threads(self, caller: Caller, *, limit: str | None, cursor: str | None) -> tuple[int, dict[str, Any]]:
        size = self._int_param(limit, default=20, maximum=100)
        if size is None:
            return _bad("limit must be 1..100")
        try:
            return 200, await asyncio.to_thread(self.store.list_threads, caller.user_id, limit=size, cursor=cursor)
        except ValueError as error:
            return _bad(str(error))

    async def thread_messages(
        self, caller: Caller, thread_id: str, *, limit: str | None, before: str | None
    ) -> tuple[int, dict[str, Any]]:
        size = self._int_param(limit, default=50, maximum=200)
        if size is None:
            return _bad("limit must be 1..200")
        try:
            messages = await asyncio.to_thread(
                self.store.thread_messages, caller.user_id, thread_id, limit=size, before=before or None
            )
        except ValueError as error:
            return _bad(str(error))
        if messages is None:
            return NOT_FOUND
        return 200, {"messages": messages}

    async def delete_thread(self, caller: Caller, thread_id: str) -> tuple[int, dict[str, Any]]:
        deleted = await asyncio.to_thread(self.store.delete_thread, caller.user_id, thread_id)
        return (200, {"deleted": True}) if deleted else NOT_FOUND

    async def delete_all_threads(self, caller: Caller) -> tuple[int, dict[str, Any]]:
        return 200, {"deleted": await asyncio.to_thread(self.store.delete_all_threads, caller.user_id)}

    async def set_action_state(self, caller: Caller, action_id: str, body: Any) -> tuple[int, dict[str, Any]]:
        state = body.get("state") if isinstance(body, dict) else None
        if state not in ("confirmed", "dismissed"):
            return _bad("state must be confirmed or dismissed")
        try:
            action = await asyncio.to_thread(self.store.set_action_state, caller.user_id, action_id, state)
        except ValueError as error:
            return 409, {"error": "invalid_state", "detail": str(error)}
        if action is None:
            return NOT_FOUND
        return 200, {"action": action}

    def _confirm_removal_sync(
        self, caller: Caller, request: dict[str, Any], thread_id: str, pending: dict[str, Any]
    ) -> dict[str, Any]:
        """Runs the thread's pending removal for its owner and saves the turn; no model call, not counted."""
        user_id = caller.user_id
        identity = RequestIdentity(user_id=user_id, auth_source="assistant")
        with self.toolbox.tools.service.request_identity_context(identity):
            removed, card_ids = bulk_actions.execute_removal(self.toolbox.tools.service, user_id, pending)
        key = bulk_actions.batch_key(request["client_message_id"], "remove", pending)
        actions = []
        for target, count in removed.items():
            actions.append({
                "id": bulk_actions.action_id_for(f"{key}:{target}"),
                "type": bulk_actions.REMOVE_BATCH,
                "summary": f"Removed {count} card{'s' if count != 1 else ''} from your {bulk_actions.TARGET_NAMES[target]}",
                "params": {"target": target, "card_ids": card_ids, "count": count},
                "state": "done",
            })
        reply = {
            "flags": [], "text": bulk_actions.removal_done_text(removed), "cards": [], "cards_label": None,
            "cards_view_all": None, "actions": actions, "suggestions": [], "charts": [], "sets": [], "choice": None,
            "verdicts": [], "status": "ok", "input_tokens": 0, "output_tokens": 0, "cache_read_tokens": 0,
            "cache_write_tokens": 0, "cost_usd": 0.0, "tools_used": [], "tool_calls": [],
        }
        thread_id, question, message = self.store.save_turn(
            user_id, thread_id=thread_id, client_message_id=request["client_message_id"], question=request["text"],
            reply=reply, counted=False, day=caller.day,
        )
        bulk_actions.clear_pending(self.store.conn, user_id, thread_id)
        logger.info("assistant_removal_confirmed user=%s removed=%s", user_id, removed)
        return {"thread_id": thread_id, "user_message": question, "message": message}

    async def _confirm_removal(
        self, caller: Caller, request: dict[str, Any], thread_id: str, pending: dict[str, Any]
    ) -> tuple[int, dict[str, Any]]:
        payload = await asyncio.to_thread(self._confirm_removal_sync, caller, request, thread_id, pending)
        payload["usage"] = await asyncio.to_thread(self._usage_sync, caller)
        return 200, payload

    def _no_model_turn_sync(
        self, caller: Caller, request: dict[str, Any], thread_id: str, text: str, actions: list[dict[str, Any]],
        *, cards: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Saves a reply the server wrote itself (no model call, not counted)."""
        reply = {
            "flags": [], "text": text, "cards": cards or [], "cards_label": None, "cards_view_all": None, "actions": actions,
            "suggestions": [], "charts": [], "sets": [], "choice": None, "verdicts": [], "status": "ok",
            "input_tokens": 0, "output_tokens": 0, "cache_read_tokens": 0, "cache_write_tokens": 0, "cost_usd": 0.0,
            "tools_used": [], "tool_calls": [],
        }
        thread_id, question, message = self.store.save_turn(
            caller.user_id, thread_id=thread_id, client_message_id=request["client_message_id"],
            question=request["text"], reply=reply, counted=False, day=caller.day,
        )
        return {"thread_id": thread_id, "user_message": question, "message": message}

    def _add_photo_cards_sync(
        self, caller: Caller, request: dict[str, Any], thread_id: str, photo: photo_followup.PhotoFollowup
    ) -> dict[str, Any]:
        """Every card of the photo, in the printing it shows, with one Undo. No model call, not counted."""
        user_id = caller.user_id
        writes = TurnWrites(
            client_message_id=request["client_message_id"], question=request["text"],
            context_card_ids=tuple(photo.card_ids), bulk=True,
        )
        cards = photo_followup.copies(photo.card_ids, photo.printings)[: bulk_actions.MAX_BULK_CARDS]
        outcome = self.toolbox.run(bulk_actions.ADD_COLLECTION_TOOL, {"cards": cards}, owner_user_id=user_id, turn=writes)
        if outcome.action is None:
            return self._no_model_turn_sync(
                caller, request, thread_id, "I couldn't add those cards. Nothing was saved, so please try again.", []
            )
        summaries = self.toolbox.tools._summaries(photo.unsure_ids) if photo.unsure_ids else {}
        text = photo_followup.added_text(
            str(outcome.action["summary"]),
            [str(summaries[card_id].get("name")) for card_id in photo.unsure_ids if card_id in summaries],
            len(outcome.content.get("not_added") or []),
        )
        tiles, *_ = self.toolbox.build_tiles(
            owner_user_id=user_id, turn_refs=outcome.cards, selection=outcome.cards, label=None, text=text, charts=[],
            watchlist_ids=set(), watchlist_total=None, sparkline_windows={}, fixed=True,
        )
        return self._no_model_turn_sync(caller, request, thread_id, text, [outcome.action], cards=tiles)

    async def _add_photo_cards(
        self, caller: Caller, request: dict[str, Any], thread_id: str, photo: photo_followup.PhotoFollowup
    ) -> tuple[int, dict[str, Any]]:
        payload = await asyncio.to_thread(self._add_photo_cards_sync, caller, request, thread_id, photo)
        payload["usage"] = await asyncio.to_thread(self._usage_sync, caller)
        return 200, payload

    def _confirm_create_sync(
        self, caller: Caller, request: dict[str, Any], thread_id: str, pending: dict[str, Any]
    ) -> dict[str, Any]:
        """The user's yes to "Want me to create it and add X?": create + move, no model call."""
        user_id = caller.user_id
        identity = RequestIdentity(user_id=user_id, auth_source="assistant")
        with self.toolbox.tools.service.request_identity_context(identity):
            text, actions, _ = collection_moves.execute_create_move(
                self.toolbox, user_id, pending, request["client_message_id"]
            )
        payload = self._no_model_turn_sync(caller, request, thread_id, text, actions)
        bulk_actions.clear_pending(self.store.conn, user_id, thread_id)
        logger.info("assistant_create_move_confirmed user=%s actions=%d", user_id, len(actions))
        return payload

    async def _confirm_create(
        self, caller: Caller, request: dict[str, Any], thread_id: str, pending: dict[str, Any]
    ) -> tuple[int, dict[str, Any]]:
        payload = await asyncio.to_thread(self._confirm_create_sync, caller, request, thread_id, pending)
        payload["usage"] = await asyncio.to_thread(self._usage_sync, caller)
        return 200, payload

    async def _decline_create(
        self, caller: Caller, request: dict[str, Any], thread_id: str
    ) -> tuple[int, dict[str, Any]]:
        payload = await asyncio.to_thread(
            self._no_model_turn_sync, caller, request, thread_id, collection_moves.DECLINED_TEXT, []
        )
        payload["usage"] = await asyncio.to_thread(self._usage_sync, caller)
        return 200, payload

    def _undo_sync(self, user_id: str, action_id: str) -> tuple[int, dict[str, Any]]:
        found = self.store.find_action(user_id, action_id)
        if found is None:
            return NOT_FOUND
        message_id, actions, action = found
        if action.get("state") == "undone":
            return 200, {"action": action}
        undoable = action.get("type") in ("add_to_collection", bulk_actions.ADD_BATCH)
        if action.get("state") != "done" or not undoable or not action.get("undo"):
            return 409, {"error": "not_undoable", "detail": "Only an add the assistant made can be undone."}
        if undo_expired(action):
            return 409, {"error": "undo_expired", "detail": "Undo is only available for 24 hours."}
        # State first: a crash between the two writes loses the undo instead of
        # letting a retry take the copies back twice.
        action["state"] = "undone"
        self.store.save_actions(user_id, message_id, actions)
        try:
            self.toolbox.undo_add(user_id, action)
        except Exception as error:
            action["state"] = "done"
            self.store.save_actions(user_id, message_id, actions)
            if isinstance(error, UndoUnavailable):
                return 409, {"error": "cannot_undo", "detail": str(error)}
            raise
        return 200, {"action": action}

    async def undo_action(self, caller: Caller, action_id: str) -> tuple[int, dict[str, Any]]:
        # Same per-user lock as turns: an undo never interleaves with a retried add.
        async with self._lock(caller.user_id):
            return await asyncio.to_thread(self._undo_sync, caller.user_id, action_id)

    # --- feedback ------------------------------------------------------------

    @staticmethod
    def _parse_feedback(body: Any) -> tuple[dict[str, Any] | None, tuple[int, dict[str, Any]] | None]:
        if not isinstance(body, dict) or "rating" not in body:
            return None, _bad("body must be an object with rating")
        rating = body.get("rating")
        if rating is not None and rating not in FEEDBACK_RATINGS:
            return None, _bad("rating must be up, down, or null")
        reason = body.get("reason")
        if reason is not None and reason not in FEEDBACK_REASONS:
            return None, _bad(f"reason must be one of {', '.join(FEEDBACK_REASONS)}")
        note = body.get("note")
        if note is not None and not isinstance(note, str):
            return None, _bad("note must be a string")
        note = (note or "").strip() or None
        if note is not None and len(note) > FEEDBACK_NOTE_CHARS:
            return None, _bad(f"note must be at most {FEEDBACK_NOTE_CHARS} characters")
        if rating is None:
            reason, note = None, None
        return {"rating": rating, "reason": reason, "note": note}, None

    async def set_feedback(self, caller: Caller, message_id: str, body: Any) -> tuple[int, dict[str, Any]]:
        parsed, error = self._parse_feedback(body)
        if error is not None:
            return error
        assert parsed is not None
        target = await asyncio.to_thread(self.store.feedback_target, caller.user_id, message_id)
        if target is None:
            return NOT_FOUND
        if target["role"] != "assistant":
            return _bad("only assistant messages take feedback")
        feedback, changed = await asyncio.to_thread(
            self.store.set_feedback, caller.user_id, message_id, target["thread_id"], **parsed
        )
        if changed:
            self.analytics.capture(caller.user_id, feedback_event_properties(target, parsed), EVENT_FEEDBACK)
        return 200, {"message_id": message_id, "feedback": feedback}


def _truncate(text: str, limit: int) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def feedback_event_properties(target: dict[str, Any], parsed: dict[str, Any]) -> dict[str, Any]:
    """PostHog `assistant_feedback` properties (environment is added by TurnAnalytics)."""
    return {
        "rating": parsed["rating"],
        "reason": parsed["reason"],
        "message_id": target["id"],
        "thread_id": target["thread_id"],
        "tools": list(target["tools_used"]),
        "cost_usd": target["cost_usd"],
        "question": _truncate(target["question"], 200),
        "answer": _truncate(target["text"], 400),
    }
