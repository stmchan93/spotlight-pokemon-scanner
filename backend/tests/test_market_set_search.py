import sqlite3
import unittest

import market_analytics


def _db() -> sqlite3.Connection:
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    connection.execute("CREATE TABLE cards (id TEXT, game TEXT, name TEXT, set_id TEXT, set_name TEXT)")
    connection.execute(
        "CREATE TABLE expansions (id TEXT, name TEXT, logo_url TEXT, release_date TEXT, game TEXT)"
    )
    connection.executemany("INSERT INTO cards VALUES (?, ?, ?, ?, ?)", [
        ("ex2-1", "pokemon", "Cacnea", "ex2", "Sandstorm"),
        ("ex2-2", "pokemon", "Sandshrew", "ex2", "Sandstorm"),
        ("sv8-1", "pokemon", "Pikachu", "sv8", "Surging Sparks"),
        ("op-1", "onepiece", "Crocodile", "op99", "Sand Kingdom"),
    ])
    connection.execute("INSERT INTO expansions VALUES ('sv8', 'Surging Sparks', 'https://x/sv8.png', '2024-11-08', 'pokemon')")
    return connection


class SetSearchTests(unittest.TestCase):
    def test_finds_sets_missing_from_expansions_with_a_logo_fallback(self) -> None:
        catalog = market_analytics.set_catalog(_db())
        hits = market_analytics.match_sets(catalog, "sand", game="pokemon")
        self.assertEqual([hit["setId"] for hit in hits], ["ex2", "op99"])  # asked game first
        sandstorm = hits[0]
        self.assertEqual(sandstorm["name"], "Sandstorm")
        self.assertEqual(sandstorm["cardCount"], 2)
        self.assertEqual(sandstorm["logoUrl"], "https://images.scrydex.com/pokemon/ex2-logo/logo")
        self.assertNotIn("_key", sandstorm)

    def test_expansion_logo_and_word_matching(self) -> None:
        catalog = market_analytics.set_catalog(_db())
        hits = market_analytics.match_sets(catalog, "sparks surging", game=None)
        self.assertEqual([(hit["setId"], hit["logoUrl"]) for hit in hits], [("sv8", "https://x/sv8.png")])
        self.assertEqual(market_analytics.match_sets(catalog, "s", game=None), [])

    def test_set_tile_falls_back_to_the_scrydex_logo(self) -> None:
        tile = market_analytics._set_tile("ex2", "Sandstorm", "pokemon", {})
        self.assertEqual(tile["logoUrl"], "https://images.scrydex.com/pokemon/ex2-logo/logo")


if __name__ == "__main__":
    unittest.main()
