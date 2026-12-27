import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from pydantic import ValidationError

from scripts.seed import DEFAULT_DATA_DIR, read_catalogue


class CatalogueSeedTests(TestCase):
    def test_preserves_source_ids_and_catalogue_sizes(self) -> None:
        restaurants, dishes = read_catalogue(DEFAULT_DATA_DIR)

        self.assertEqual(len(restaurants), 120)
        self.assertEqual(len(dishes), 3000)
        self.assertEqual(restaurants[0].id, "R001")
        self.assertEqual(dishes[0].id, "D0001")
        self.assertEqual(dishes[0].restaurant_id, "R001")

    def test_rejects_string_false_for_is_open(self) -> None:
        restaurants = json.loads((DEFAULT_DATA_DIR / "restaurants.json").read_bytes())
        restaurants[0]["is_open"] = "false"

        with TemporaryDirectory() as directory:
            data_dir = Path(directory)
            (data_dir / "restaurants.json").write_text(
                json.dumps(restaurants), encoding="utf-8"
            )
            with self.assertRaises(ValidationError) as raised:
                read_catalogue(data_dir)

        self.assertEqual(raised.exception.errors()[0]["loc"], (0, "is_open"))
