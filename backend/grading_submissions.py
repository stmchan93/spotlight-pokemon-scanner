"""Grading submissions: the "Plan my grading" draft list and its "Mark as sent" state.

Owner-scoped (owner_user_id) SQLite rows; the per-item prices, fees, totals and warnings
are computed on every read from the same stored prices and fee file as the grading plan
(grading_plan / grading_analysis), so a draft always shows today's numbers. USD only.
Contract: docs/grading-agent-plan-2026-11-29.md ("Submissions").
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any

import grading_analysis
import grading_plan

BASE_PATH = "/api/v1/grading-submissions"
MAX_ITEMS = 200
MAX_SUBMISSIONS = 50
STATUSES = ("draft", "sent")

DDL = (
    """CREATE TABLE IF NOT EXISTS grading_submissions (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  grader TEXT NOT NULL,
  tier TEXT NOT NULL,
  items_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT
);""",
    # Tiny new table: building this index at startup is instant.
    "CREATE INDEX IF NOT EXISTS idx_grading_submissions_owner ON grading_submissions (owner_user_id, created_at);",
)

# For account deletion (server.py's owner-scoped table list).
OWNER_SCOPED_TABLES = (("grading_submissions", "owner_user_id = :owner"),)


def ensure_schema(connection: sqlite3.Connection) -> None:
    for statement in DDL:
        connection.execute(statement)


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _clean(value: Any, field: str, *, required: bool = False) -> str | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise ValueError(f"{field} is required")
        return None
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a string")
    return value.strip()[:120]


def _tier_for(fees: grading_analysis.PsaFees, tier_id: str) -> dict[str, Any] | None:
    return next((t for t in (*fees.tiers, *fees.bulk_tiers) if t["id"] == tier_id), None)


def _validate_grader_tier(all_fees: dict[str, grading_analysis.PsaFees], grader: str, tier: str) -> tuple[str, str]:
    code = grader.upper()
    fees = all_fees.get(code)
    if fees is None:
        raise ValueError(f"grader must be one of {', '.join(all_fees)}")
    tier_id = tier.lower()
    if _tier_for(fees, tier_id) is None:
        raise ValueError(f"tier '{tier}' is not an open {code} tier")
    return code, tier_id


def _parse_items(connection: sqlite3.Connection, raw_items: Any, all_fees: dict[str, Any]) -> list[dict[str, Any]]:
    if not isinstance(raw_items, list):
        raise ValueError("items must be a list")
    if len(raw_items) > MAX_ITEMS:
        raise ValueError(f"at most {MAX_ITEMS} items")
    items: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for raw in raw_items:
        if not isinstance(raw, dict):
            raise ValueError("each item must be an object")
        card_id = _clean(raw.get("cardId"), "cardId", required=True)
        variant = _clean(raw.get("variant"), "variant")
        key = (str(card_id), (variant or "").lower())
        if key in seen:
            continue
        seen.add(key)
        item: dict[str, Any] = {"cardId": card_id, "variant": variant}
        grader = _clean(raw.get("grader"), "grader")
        tier = _clean(raw.get("tier"), "tier")
        if bool(grader) != bool(tier):
            raise ValueError("an item's grader and tier go together")
        if grader and tier:
            item["grader"], item["tier"] = _validate_grader_tier(all_fees, grader, tier)
        items.append(item)
    ids = [item["cardId"] for item in items]
    if ids:
        placeholders = ",".join("?" for _ in ids)
        known = {str(row[0]) for row in connection.execute(f"SELECT id FROM cards WHERE id IN ({placeholders})", ids)}
        missing = [card_id for card_id in ids if card_id not in known]
        if missing:
            raise ValueError(f"unknown card: {missing[0]}")
    return items


def _row(connection: sqlite3.Connection, owner: str, submission_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT * FROM grading_submissions WHERE id = ? AND owner_user_id = ?", (submission_id, owner)
    ).fetchone()


# --- Pricing a submission ---------------------------------------------------------------


def _item_view(service: Any, item: dict[str, Any], grader: str, tier_id: str, all_fees: dict[str, Any], card: dict[str, Any] | None) -> dict[str, Any]:
    fees = all_fees.get(grader)
    tier = _tier_for(fees, tier_id) if fees else None
    raw_price, prices, _, thin = service.grading_plan_inputs_with_thin(item["cardId"], item.get("variant"))
    grader_prices = {g: p for g, p in (prices.get(grader) or {}).items() if p and p > 0}
    view: dict[str, Any] = {
        "cardId": item["cardId"],
        "variant": item.get("variant"),
        "name": (card or {}).get("name"),
        "imageUrl": (card or {}).get("imageSmallURL") or (card or {}).get("imageURL"),
        "rawPriceUsd": round(raw_price, 2) if raw_price else None,
        "grader": grader,
        "tier": tier_id,
        "tierLabel": tier["name"] if tier else tier_id,
        "feeUsd": None,
        "expectedNetUsd": None,
        "hopedGrade": None,
    }
    value = grading_plan.declared_value(grader_prices) if grader_prices else (raw_price or 0.0)
    if tier is not None:
        view["feeUsd"] = round(grading_analysis.tier_fee_usd(tier, value), 2)
    hoped = grading_plan.hoped_grade(grader_prices) if grader_prices else None
    top = next((g for g in grading_plan.OUTCOME_GRADES if g in grader_prices), None)
    view["_thin"] = bool({(grader, hoped), (grader, top)} & thin)
    if tier is not None and hoped and raw_price and not view["_thin"]:
        # Before shipping: the package's shipping is one line in the totals.
        view["expectedNetUsd"] = round(grader_prices[hoped] - raw_price - view["feeUsd"], 2)
        view["hopedGrade"] = hoped
    view["_declaredValueUsd"] = value
    view["_overCap"] = bool(tier and tier.get("valueCapUsd") is not None and grader_prices and value > tier["valueCapUsd"])
    view["_tier"] = tier
    return view


def submission_view(service: Any, row: Any, all_fees: dict[str, Any]) -> dict[str, Any]:
    from catalog_tools import cards_by_ids  # noqa: PLC0415

    items = json.loads(row["items_json"] or "[]")
    cards = cards_by_ids(service.connection, [item["cardId"] for item in items], include_source_payload=False)
    views = [
        _item_view(service, item, item.get("grader") or row["grader"], item.get("tier") or row["tier"], all_fees, cards.get(item["cardId"]))
        for item in items
    ]
    warnings: list[dict[str, str]] = []
    graders = sorted({v["grader"] for v in views})
    if len(graders) > 1:
        warnings.append({"kind": "mixed_graders", "message": f"Cards go to {', '.join(graders)}: that's {len(graders)} separate packages."})
    groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for view in views:
        groups.setdefault((view["grader"], view["tier"]), []).append(view)
    for (grader, _tier_id), members in groups.items():
        tier = members[0]["_tier"]
        if tier is None:
            continue
        if tier.get("minCards", 1) > len(members):
            warnings.append({
                "kind": "bulk_minimum",
                "message": f"{grader} {tier['name']} needs at least {tier['minCards']} cards; this has {len(members)}.",
            })
        if tier.get("clubRequired"):
            warnings.append({"kind": "club_required", "message": f"{grader} {tier['name']} needs a paid club membership."})
    for view in views:
        if view["_overCap"]:
            warnings.append({
                "kind": "over_value_cap",
                "message": f"{view['name'] or view['cardId']} is worth more than the {view['grader']} {view['tierLabel']} cap "
                f"(${view['_tier']['valueCapUsd']:,.0f}); pick a higher tier.",
            })
        if view["expectedNetUsd"] is None:
            warnings.append({
                "kind": "missing_graded_sales",
                "message": (
                    f"Few {view['grader']} sales lately for {view['name'] or view['cardId']}; its profit isn't counted."
                    if view["_thin"]
                    else f"No {view['grader']} sales data for {view['name'] or view['cardId']}; its profit isn't counted."
                ),
            })
    shipping = 0.0
    by_grader: dict[str, list[dict[str, Any]]] = {}
    for view in views:
        by_grader.setdefault(view["grader"], []).append(view)
    for grader, members in by_grader.items():
        fees = all_fees.get(grader)
        if fees is not None:
            shipping += grading_analysis.package_shipping_usd(fees, len(members), sum(v["_declaredValueUsd"] for v in members))
    fees_total = sum(v["feeUsd"] or 0.0 for v in views)
    counted = [v["expectedNetUsd"] for v in views if v["expectedNetUsd"] is not None]
    for view in views:
        for key in ("_declaredValueUsd", "_overCap", "_thin", "_tier"):
            view.pop(key, None)
    return {
        "id": row["id"],
        "status": row["status"],
        "grader": row["grader"],
        "tier": row["tier"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "sentAt": row["sent_at"],
        "currencyCode": "USD",
        "items": views,
        "totals": {
            "cardCount": len(views),
            "feesUsd": round(fees_total, 2),
            "shippingUsd": round(shipping, 2) if views else 0.0,
            # Every card at the hoped grade (a 9 where priced), minus fees and shipping.
            "expectedProfitUsd": round(sum(counted) - (shipping if views else 0.0), 2) if counted else None,
            "hopedGrade": grading_plan.HOPED_GRADE,
        },
        "warnings": warnings,
        "feesAsOf": next(iter(all_fees.values())).as_of if all_fees else None,
    }


# --- CRUD -------------------------------------------------------------------------------


def list_submissions(service: Any, owner: str) -> dict[str, Any]:
    all_fees = grading_analysis.load_all_fees()
    rows = service.connection.execute(
        "SELECT * FROM grading_submissions WHERE owner_user_id = ? ORDER BY created_at DESC, id LIMIT ?",
        (owner, MAX_SUBMISSIONS),
    ).fetchall()
    return {"submissions": [submission_view(service, row, all_fees) for row in rows]}


def create_submission(service: Any, owner: str, payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("body must be an object")
    all_fees = grading_analysis.load_all_fees()
    grader, tier = _validate_grader_tier(
        all_fees, _clean(payload.get("grader"), "grader", required=True), _clean(payload.get("tier"), "tier", required=True)
    )
    items = _parse_items(service.connection, payload.get("items") or [], all_fees)
    count = service.connection.execute(
        "SELECT COUNT(*) FROM grading_submissions WHERE owner_user_id = ?", (owner,)
    ).fetchone()[0]
    if count >= MAX_SUBMISSIONS:
        raise ValueError(f"at most {MAX_SUBMISSIONS} submissions; delete an old one first")
    now = _now()
    submission_id = uuid.uuid4().hex
    service.connection.execute(
        "INSERT INTO grading_submissions (id, owner_user_id, status, grader, tier, items_json, created_at, updated_at) "
        "VALUES (?, ?, 'draft', ?, ?, ?, ?, ?)",
        (submission_id, owner, grader, tier, json.dumps(items), now, now),
    )
    service.connection.commit()
    return submission_view(service, _row(service.connection, owner, submission_id), all_fees)


def update_submission(service: Any, owner: str, submission_id: str, payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("body must be an object")
    row = _row(service.connection, owner, submission_id)
    if row is None:
        raise FileNotFoundError("submission not found")
    all_fees = grading_analysis.load_all_fees()
    status = _clean(payload.get("status"), "status")
    if status is not None and status not in STATUSES:
        raise ValueError("status must be 'draft' or 'sent'")
    edits = any(payload.get(key) is not None for key in ("items", "grader", "tier"))
    if row["status"] == "sent" and (edits or status == "draft"):
        raise ValueError("a sent submission can't be changed")
    grader = _clean(payload.get("grader"), "grader") or row["grader"]
    tier = _clean(payload.get("tier"), "tier") or row["tier"]
    if payload.get("grader") is not None and payload.get("tier") is None and grader.upper() != row["grader"]:
        raise ValueError("changing grader needs a tier too")
    grader, tier = _validate_grader_tier(all_fees, grader, tier)
    items = (
        _parse_items(service.connection, payload["items"], all_fees)
        if payload.get("items") is not None
        else json.loads(row["items_json"] or "[]")
    )
    now = _now()
    sent_at = row["sent_at"]
    new_status = row["status"]
    if status == "sent" and row["status"] != "sent":
        if not items:
            raise ValueError("an empty submission can't be sent")
        new_status, sent_at = "sent", now
    service.connection.execute(
        "UPDATE grading_submissions SET status = ?, grader = ?, tier = ?, items_json = ?, updated_at = ?, sent_at = ? "
        "WHERE id = ? AND owner_user_id = ?",
        (new_status, grader, tier, json.dumps(items), now, sent_at, submission_id, owner),
    )
    service.connection.commit()
    return submission_view(service, _row(service.connection, owner, submission_id), all_fees)


def delete_submission(service: Any, owner: str, submission_id: str) -> dict[str, Any]:
    cursor = service.connection.execute(
        "DELETE FROM grading_submissions WHERE id = ? AND owner_user_id = ?", (submission_id, owner)
    )
    service.connection.commit()
    if cursor.rowcount == 0:
        raise FileNotFoundError("submission not found")
    return {"deleted": submission_id}


def handle_http(handler: Any, method: str, parsed: Any) -> bool:
    """Routes /api/v1/grading-submissions[/<id>] for GET/POST/PATCH/DELETE. True = handled."""
    from http import HTTPStatus  # noqa: PLC0415
    from urllib.parse import unquote  # noqa: PLC0415

    path = parsed.path.rstrip("/")
    if path != BASE_PATH and not path.startswith(BASE_PATH + "/"):
        return False
    submission_id = unquote(path[len(BASE_PATH) + 1 :]) if path != BASE_PATH else ""
    allowed = {"GET", "POST"} if not submission_id else {"PATCH", "DELETE"}
    if method not in allowed or "/" in submission_id:
        handler._write_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
        return True
    identity = handler._require_request_identity()
    if identity is None:
        return True
    payload: Any = None
    if method in ("POST", "PATCH"):
        payload = handler._read_json_body()
        if payload is None:
            handler._write_json(
                getattr(handler, "_json_body_error_status", None) or HTTPStatus.BAD_REQUEST,
                {"error": getattr(handler, "_json_body_error_message", None) or "Invalid JSON body"},
            )
            return True
    service = handler.service
    try:
        with service.request_identity_context(identity):
            owner = service._current_owner_user_id()
            if method == "GET":
                result = list_submissions(service, owner)
            elif method == "POST":
                result = create_submission(service, owner, payload)
            elif method == "PATCH":
                result = update_submission(service, owner, submission_id, payload)
            else:
                result = delete_submission(service, owner, submission_id)
    except grading_analysis.NoGradingData:
        handler._write_json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "Grading fees are unavailable."})
        return True
    except FileNotFoundError as error:
        # Owner-scoped: another user's submission is a 404, never a 403.
        handler._write_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
        return True
    except ValueError as error:
        handler._write_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        return True
    except Exception as error:  # noqa: BLE001
        import traceback  # noqa: PLC0415

        traceback.print_exc()
        handler._write_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"Grading submission request failed: {error}"})
        return True
    handler._write_json(HTTPStatus.OK, result)
    return True
