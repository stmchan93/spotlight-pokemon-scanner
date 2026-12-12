"""Equivalent adds merge into one holding, and the ops pass folds existing
duplicates.

The owner bug (staging, 2026-12): a card added weeks ago (row written with no
printing -> identity_key "raw|<card>") and the same card scanned and added today
(scan adds now send the printing the row shows -> "raw|<card>|Holofoil|near_mint")
landed as TWO holdings instead of quantity 2.
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent

if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from catalog_tools import (  # noqa: E402
    apply_schema,
    connect,
    deck_entry_storage_key,
    merge_duplicate_deck_entries,
    upsert_card,
)
from request_auth import RequestIdentity  # noqa: E402
from server import SpotlightScanService  # noqa: E402

CARD = "swsh9-175"
OTHER_CARD = "base-charizard-4"


class DeckEntryMergeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.database_path = Path(self.tempdir.name) / "merge.sqlite"
        connection = connect(self.database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        connection.close()
        self.service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.connection = self.service.connection
        for card_id in (CARD, OTHER_CARD):
            upsert_card(
                self.connection,
                card_id=card_id,
                name=card_id,
                set_name="Set",
                number="1/100",
                rarity="Rare",
                variant="Raw",
                language="English",
                source_provider="scrydex",
                source_record_id=card_id,
                set_id="set",
                set_ptcgo_code="SET",
                set_release_date="2020-01-01",
                source_payload={"id": card_id},
            )
        # CARD has Holofoil (its main printing) and Reverse Holofoil.
        self._snapshot(CARD, default_variant="Holofoil", printings=("Holofoil", "Reverse Holofoil"))
        self.connection.commit()

    def tearDown(self) -> None:
        self.connection.close()
        self.tempdir.cleanup()

    # -- helpers -------------------------------------------------------------

    def _snapshot(self, card_id: str, *, default_variant: str, printings: tuple[str, ...]) -> None:
        raw_contexts = {"variants": {label: {"variant": label, "conditions": {}} for label in printings}}
        self.connection.execute(
            """
            INSERT INTO card_price_snapshots (
                card_id, provider, display_currency_code, default_raw_variant, raw_contexts_json, updated_at
            )
            VALUES (?, 'scrydex', 'USD', ?, ?, '2026-12-01T00:00:00Z')
            """,
            (card_id, default_variant, json.dumps(raw_contexts)),
        )

    def _legacy_row(
        self,
        *,
        owner: str,
        entry_id: str,
        card_id: str = CARD,
        variant_name: str | None = None,
        condition: str | None = "near_mint",
        quantity: int = 1,
        added_at: str = "2026-11-01T10:00:00Z",
        collection_id: str | None = None,
        cost_basis_total: float = 0.0,
        cost_basis_cents: int | None = None,
        added_market_price: float | None = None,
    ) -> None:
        self.connection.execute(
            """
            INSERT INTO deck_entries (
                id, owner_user_id, identity_key, item_kind, card_id, variant_name, condition, quantity,
                cost_basis_total, cost_basis_cents, added_at, updated_at, added_market_price,
                added_market_date, collection_id
            )
            VALUES (?, ?, ?, 'raw', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                entry_id,
                owner,
                deck_entry_storage_key(card_id=card_id, variant_name=variant_name, condition=condition),
                card_id,
                variant_name,
                condition,
                quantity,
                cost_basis_total,
                cost_basis_cents,
                added_at,
                added_at,
                added_market_price,
                added_at[:10] if added_market_price is not None else None,
                collection_id,
            ),
        )
        self.connection.commit()

    def _add(self, owner: str, **overrides: object) -> dict[str, object]:
        payload: dict[str, object] = {
            "cardID": CARD,
            "slabContext": None,
            "variantName": "Holofoil",
            "condition": "near_mint",
            "quantity": 1,
            "sourceScanID": None,
            "selectionSource": "top",
            "addedAt": "2026-12-07T10:00:00Z",
        }
        payload.update(overrides)
        with self.service.request_identity_context(RequestIdentity(user_id=owner, auth_source="test")):
            return self.service.create_deck_entry(payload)

    def _rows(self, owner: str) -> list[dict[str, object]]:
        return [
            dict(row)
            for row in self.connection.execute(
                "SELECT * FROM deck_entries WHERE owner_user_id = ? ORDER BY added_at, id", (owner,)
            ).fetchall()
        ]

    # -- merge on add --------------------------------------------------------

    def test_scan_add_with_printing_merges_into_legacy_printingless_row(self) -> None:
        self._legacy_row(owner="owner-a", entry_id="deckentry:old", added_market_price=10.0)

        response = self._add("owner-a")

        rows = self._rows("owner-a")
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(response["deckEntryID"], "deckentry:old")
        self.assertEqual(row["quantity"], 2)
        # Keeps the first add's date + baseline, adopts the printing it showed.
        self.assertEqual(row["added_at"], "2026-11-01T10:00:00Z")
        self.assertEqual(row["added_market_price"], 10.0)
        self.assertEqual(row["variant_name"], "Holofoil")
        self.assertEqual(row["identity_key"], f"raw|{CARD}|Holofoil|near_mint")

    def test_printingless_add_merges_into_explicit_printing_and_keeps_it(self) -> None:
        self._legacy_row(owner="owner-a", entry_id="deckentry:holo", variant_name="Holofoil")

        self._add("owner-a", variantName=None)

        rows = self._rows("owner-a")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["quantity"], 2)
        self.assertEqual(rows[0]["variant_name"], "Holofoil")

    def test_printing_spelling_differences_merge(self) -> None:
        self._legacy_row(owner="owner-a", entry_id="deckentry:holo", variant_name="holofoil")

        self._add("owner-a", variantName="Holofoil")

        rows = self._rows("owner-a")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["quantity"], 2)

    def test_a_different_printing_stays_a_separate_holding(self) -> None:
        self._legacy_row(owner="owner-a", entry_id="deckentry:old")

        self._add("owner-a", variantName="Reverse Holofoil")

        self.assertEqual(len(self._rows("owner-a")), 2)

    def test_a_different_condition_stays_a_separate_holding(self) -> None:
        self._legacy_row(owner="owner-a", entry_id="deckentry:old")

        self._add("owner-a", condition="lightly_played")

        self.assertEqual(len(self._rows("owner-a")), 2)

    def test_printingless_row_without_a_known_main_printing_only_merges_when_unambiguous(self) -> None:
        # OTHER_CARD has no price snapshot: no main printing on record and no
        # known printings, so the printing-less row can only be this one.
        self._legacy_row(owner="owner-a", entry_id="deckentry:old", card_id=OTHER_CARD)

        self._add("owner-a", cardID=OTHER_CARD, variantName="Unlimited")

        rows = self._rows("owner-a")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["quantity"], 2)

    def test_another_owners_holding_is_never_merged_into(self) -> None:
        self._legacy_row(owner="owner-b", entry_id="deckentry:b")

        self._add("owner-a")

        self.assertEqual(self._rows("owner-b")[0]["quantity"], 1)
        self.assertEqual(len(self._rows("owner-a")), 1)

    def test_add_into_another_collection_does_not_merge(self) -> None:
        self._legacy_row(owner="owner-a", entry_id="deckentry:old")
        # First read adopts the legacy row into the default collection.
        default_collection = self.service._ensure_owner_collections("owner-a")
        self.connection.execute(
            "INSERT INTO collections (id, owner_user_id, name, sort_order, created_at) "
            "VALUES ('collection:grails', 'owner-a', 'Grails', 1, '2026-12-01T00:00:00Z')"
        )
        self.connection.commit()

        self._add("owner-a", collectionID="collection:grails")

        rows = self._rows("owner-a")
        self.assertEqual(len(rows), 2)
        self.assertEqual({row["collection_id"] for row in rows}, {default_collection, "collection:grails"})

    # -- merge existing duplicates ------------------------------------------

    def _seed_duplicates(self) -> None:
        # The owner's bug: legacy printing-less row (pre-collections, NULL
        # collection) + today's scan row in the default collection.
        self.connection.execute(
            "INSERT INTO collections (id, owner_user_id, name, sort_order, created_at) "
            "VALUES ('collection:main-a', 'owner-a', 'Main Collection', 0, '2026-10-01T00:00:00Z')"
        )
        self._legacy_row(
            owner="owner-a",
            entry_id="deckentry:old",
            quantity=1,
            cost_basis_total=4.0,
            cost_basis_cents=400,
            added_market_price=10.0,
        )
        self._legacy_row(
            owner="owner-a",
            entry_id="deckentry:new",
            variant_name="Holofoil",
            quantity=2,
            added_at="2026-12-07T10:00:00Z",
            collection_id="collection:main-a",
            cost_basis_total=14.0,
            cost_basis_cents=700,
            added_market_price=12.0,
        )
        # A different printing of the same card: not a duplicate.
        self._legacy_row(
            owner="owner-a",
            entry_id="deckentry:reverse",
            variant_name="Reverse Holofoil",
            collection_id="collection:main-a",
        )
        # Same shape for another owner: must be left alone by an owner-scoped run.
        self._legacy_row(owner="owner-b", entry_id="deckentry:b-old")
        self._legacy_row(owner="owner-b", entry_id="deckentry:b-new", variant_name="Holofoil")
        self.connection.execute(
            """
            INSERT INTO deck_entry_events (id, owner_user_id, deck_entry_id, card_id, event_kind, quantity_delta, created_at)
            VALUES ('event:new', 'owner-a', 'deckentry:new', ?, 'add', 2, '2026-12-07T10:00:00Z')
            """,
            (CARD,),
        )
        self.connection.commit()

    def test_dry_run_reports_and_writes_nothing(self) -> None:
        self._seed_duplicates()
        before = self._rows("owner-a")

        summary = merge_duplicate_deck_entries(self.connection, owner_user_id="owner-a", dry_run=True)

        self.assertTrue(summary["dryRun"])
        self.assertEqual(summary["groupsMerged"], 1)
        self.assertEqual(summary["rowsRemoved"], 1)
        merge = summary["merges"][0]
        self.assertEqual(merge["survivorID"], "deckentry:old")
        self.assertEqual(merge["mergedIDs"], ["deckentry:new"])
        self.assertEqual(merge["quantity"], 3)
        self.assertEqual(self._rows("owner-a"), before)

    def test_merge_folds_duplicates_and_is_idempotent(self) -> None:
        self._seed_duplicates()

        summary = merge_duplicate_deck_entries(
            self.connection, owner_user_id="owner-a", dry_run=False, now="2026-12-07T12:00:00Z"
        )

        self.assertEqual(summary["groupsMerged"], 1)
        rows = {row["id"]: row for row in self._rows("owner-a")}
        self.assertEqual(set(rows), {"deckentry:old", "deckentry:reverse"})
        survivor = rows["deckentry:old"]
        self.assertEqual(survivor["quantity"], 3)
        self.assertEqual(survivor["added_at"], "2026-11-01T10:00:00Z")
        self.assertEqual(survivor["added_market_price"], 10.0)
        self.assertEqual(survivor["variant_name"], "Holofoil")
        self.assertEqual(survivor["collection_id"], "collection:main-a")
        self.assertEqual(survivor["identity_key"], f"raw|{CARD}|Holofoil|near_mint")
        self.assertEqual(survivor["cost_basis_total"], 18.0)
        # (400 * 1 + 700 * 2) / 3 = 600
        self.assertEqual(survivor["cost_basis_cents"], 600)
        event_owner = self.connection.execute(
            "SELECT deck_entry_id FROM deck_entry_events WHERE id = 'event:new'"
        ).fetchone()
        self.assertEqual(event_owner["deck_entry_id"], "deckentry:old")
        # owner-b untouched by an owner-scoped run.
        self.assertEqual(len(self._rows("owner-b")), 2)

        again = merge_duplicate_deck_entries(self.connection, owner_user_id="owner-a", dry_run=False)
        self.assertEqual(again["groupsMerged"], 0)
        self.assertEqual(again["rowsRemoved"], 0)

    def test_all_owner_run_merges_each_owner_within_their_own_rows(self) -> None:
        self._seed_duplicates()

        summary = merge_duplicate_deck_entries(self.connection, dry_run=False)

        self.assertEqual(summary["groupsMerged"], 2)
        self.assertEqual(len(self._rows("owner-a")), 2)
        owner_b = self._rows("owner-b")
        self.assertEqual(len(owner_b), 1)
        self.assertEqual(owner_b[0]["quantity"], 2)

    def test_service_merge_reports_through_the_ops_entry_point(self) -> None:
        self._seed_duplicates()

        summary = self.service.merge_duplicate_holdings(owner_user_id="owner-a")

        self.assertTrue(summary["dryRun"])
        self.assertEqual(len(self._rows("owner-a")), 3)


if __name__ == "__main__":
    unittest.main()
