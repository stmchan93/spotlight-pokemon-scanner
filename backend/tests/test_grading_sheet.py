"""The "You keep" table's data (grading_sheet): every PSA grade plus switchable fees."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import grading_analysis  # noqa: E402
from grading_sheet import build_sheet  # noqa: E402

FEES = grading_analysis.load_all_fees()["PSA"]


def row(grade: str, price: float | None, **extra) -> dict:
    return {"key": f"PSA {grade}", "currentPrice": price, "currencyCode": "USD", **extra}


class SheetTests(unittest.TestCase):
    def sheet(self, rows, **kwargs):
        return build_sheet(rows=rows, fees=FEES, single_points=kwargs.pop("single_points", {}), **kwargs)

    def test_every_whole_grade_and_only_priced_halves(self) -> None:
        sheet = self.sheet([row("10", 447.0), row("9", 134.0), row("8.5", 61.0), row("1", 98.0)])
        self.assertEqual([g["grade"] for g in sheet["grades"]], ["10", "9", "8.5", "8", "7", "6", "5", "4", "3", "2", "1"])
        prices = {g["grade"]: g["priceUsd"] for g in sheet["grades"]}
        self.assertEqual((prices["10"], prices["8.5"], prices["8"], prices["1"]), (447.0, 61.0, None, 98.0))

    def test_other_printings_hidden_prices_and_other_currencies_are_not_prices(self) -> None:
        sheet = self.sheet([
            row("10", 447.0), row("9", 9000.0, otherPrinting=True), row("8", None), {**row("7", 5000.0), "currencyCode": "JPY"},
        ])
        self.assertEqual([g["grade"] for g in sheet["grades"] if g["priceUsd"] is not None], ["10"])
        self.assertIsNone(self.sheet([row("9", 9000.0, otherPrinting=True)]))

    def test_few_sales_are_marked(self) -> None:
        sheet = self.sheet(
            [row("10", 447.0), row("9", 134.0), row("8", 54.0)], single_points={("PSA", "9"): {134.0}}, thin={"8"}, unsure=True,
        )
        self.assertEqual({g["grade"] for g in sheet["grades"] if g["fewSales"]}, {"9", "8"})
        self.assertTrue(sheet["unsure"])

    def test_fees_come_from_the_fee_table_cheapest_first(self) -> None:
        sheet = self.sheet([row("10", 447.0)])
        self.assertEqual([s["name"] for s in sheet["services"]][:4], ["Value", "Standard", "Priority", "Express"])
        self.assertEqual((sheet["services"][0]["feeUsd"], sheet["services"][0]["valueCapUsd"]), (39.99, 500.0))
        first = sheet["shipping"]["returnFees"][0]
        self.assertEqual((first["upTo4Usd"], first["upTo9Usd"], first["upTo19Usd"], first["extraCardUsd"]), (19.99, 24.99, 29.99, 0.39))
        self.assertGreater(sheet["shipping"]["inboundUsd"], 0)
        self.assertIsNone(build_sheet(rows=[row("10", 1.0)], fees=None, single_points={}))


if __name__ == "__main__":
    unittest.main()
