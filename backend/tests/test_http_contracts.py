from unittest import TestCase

from pydantic import ValidationError

from app.schemas import CartLine, CartView, ProfilePatch


class BoundaryTests(TestCase):
    def test_mcp_output_revalidates_nested_models(self) -> None:
        line = CartLine.model_construct(
            dish_id="D0001", name="Dosa", quantity="1", unit_price=343, line_total=343
        )
        with self.assertRaises(ValidationError) as error:
            CartView.model_validate(CartView.model_construct(items=[line]), strict=True)
        self.assertEqual(error.exception.errors()[0]["loc"], ("items", 0, "quantity"))

    def test_profile_rejects_nul_before_database_write(self) -> None:
        for field in ("name", "address"):
            with self.subTest(field=field), self.assertRaises(ValidationError):
                ProfilePatch.model_validate({field: "Text\x00value"})
