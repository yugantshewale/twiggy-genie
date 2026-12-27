from unittest import TestCase

from app.schemas import LoginRequest, SignupRequest


class AuthInputTests(TestCase):
    def test_password_whitespace_is_preserved(self) -> None:
        password = "  spaced secret  "
        signup = SignupRequest(
            email="example@example.com", password=password, name=" Name ", city="Delhi"
        )
        login = LoginRequest(email="example@example.com", password=password)
        self.assertEqual(signup.password.get_secret_value(), password)
        self.assertEqual(login.password.get_secret_value(), password)
        self.assertEqual(signup.name, "Name")
