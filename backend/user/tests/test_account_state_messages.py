"""Sign-in, signup, self-edit and admin email answers say what is true for the account, without leaking more."""

from unittest.mock import patch

from django.urls import reverse
from rest_framework.test import APIClient

from management.models import Setting

from ..models import CradleUser, UserRoles
from .utils import UserTestCase, session_access_token

PASSWORD = "userR1#1234112"


class SignInStateTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()

    def sign_in(self, username, password=PASSWORD):
        return self.client.post(reverse("auth_login"), {"username": username, "password": password}, format="json")

    def test_account_state_is_told_only_with_the_right_password(self):
        CradleUser.objects.create_user(username="inactive", password=PASSWORD, email="i@example.com", is_active=False)
        CradleUser.objects.create_user(
            username="unconfirmed", password=PASSWORD, email="u@example.com", email_confirmed=False
        )
        cases = {
            ("inactive", PASSWORD): "ACCOUNT_NOT_ACTIVATED",
            ("unconfirmed", PASSWORD): "EMAIL_NOT_CONFIRMED",
            ("inactive", "wrongR1#1234112"): "SIGN_IN_FAILED",
            ("unconfirmed", "wrongR1#1234112"): "SIGN_IN_FAILED",
            ("nobody", PASSWORD): "SIGN_IN_FAILED",
        }
        for (username, password), code in cases.items():
            with self.subTest(username=username, password=password):
                response = self.sign_in(username, password)
                self.assertEqual(response.status_code, 401, response.content)
                self.assertEqual(response.data["code"], code)
                self.assertNotIn("access_token", response.cookies)


class SelfEditTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.user = CradleUser.objects.create_user(username="me", password=PASSWORD, email="me@example.com")
        CradleUser.objects.create_user(username="taken", password=PASSWORD, email="taken@example.com")
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}

    def test_taken_and_free_names_get_the_same_refusal(self):
        for body in (
            {"username": "taken"},
            {"username": "free"},
            {"email": "taken@example.com"},
            {"email": "free@example.com"},
        ):
            with self.subTest(body=body):
                response = self.client.patch(reverse("user_detail_me"), body, format="json", **self.headers)
                self.assertEqual(response.status_code, 403, response.content)
                self.assertEqual(response.data["code"], "ACTION_NOT_ALLOWED")

    def test_unchanged_identity_and_preferences_are_saved(self):
        body = {"username": "me", "email": "me@example.com", "vim_mode": True}
        response = self.client.patch(reverse("user_detail_me"), body, format="json", **self.headers)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.data["vim_mode"])

    def test_own_identity_with_spaces_is_unchanged(self):
        body = {"username": " me ", "email": " me@example.com "}
        response = self.client.patch(reverse("user_detail_me"), body, format="json", **self.headers)
        self.assertEqual(response.status_code, 200, response.content)

    def test_admin_keeps_a_users_identity_when_saving_other_fields(self):
        admin = CradleUser.objects.create_user(
            username="boss", password=PASSWORD, email="boss@example.com", role=UserRoles.ADMIN
        )
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(admin)}"}
        url = reverse("user_detail", kwargs={"user_id": self.user.id})
        body = {"username": "me", "email": "me@example.com", "role": UserRoles.MANAGER}

        response = self.client.patch(url, body, format="json", **headers)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["role"], UserRoles.MANAGER)
        taken = self.client.patch(url, {"username": "taken"}, format="json", **headers)
        self.assertEqual(taken.status_code, 409, taken.content)


@patch("mail.models.send_email_task.delay")
class AdminEmailTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.admin = CradleUser.objects.create_user(
            username="boss", password=PASSWORD, email="boss@example.com", role=UserRoles.ADMIN
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.admin)}"}

    def enable_signup(self, require_admin_confirmation):
        with self.captureOnCommitCallbacks(execute=True):
            Setting.objects.update_or_create(key="users.allow_registration", defaults={"value": True})
            Setting.objects.update_or_create(key="users.require_email_confirmation", defaults={"value": False})
            Setting.objects.update_or_create(
                key="users.require_admin_confirmation", defaults={"value": require_admin_confirmation}
            )

    def sign_up(self, username):
        body = {"username": username, "email": f"{username}@example.com", "password": PASSWORD}
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(reverse("auth_signup"), body, format="json")
        self.assertEqual(response.status_code, 201, response.content)

    def test_new_user_mail_asks_for_activation_only_when_needed(self, send):
        for require_admin_confirmation, subject in (
            (True, "CRADLE - New User Awaiting Activation"),
            (False, "CRADLE - New User Registered"),
        ):
            with self.subTest(require_admin_confirmation=require_admin_confirmation):
                self.enable_signup(require_admin_confirmation)
                send.reset_mock()
                self.sign_up(f"new{int(require_admin_confirmation)}")

                send.assert_called_once()
                self.assertEqual(send.call_args.kwargs["subject"], subject)
                asks = "Please activate this user" in send.call_args.kwargs["body"]
                self.assertEqual(asks, require_admin_confirmation)

    def test_signup_with_an_email_longer_than_the_column_is_400(self, send):
        self.enable_signup(False)
        email = "e" * 64 + "@" + ".".join(["d" * 63] * 3) + ".com"
        body = {"username": "longmail", "email": email, "password": PASSWORD}

        response = self.client.post(reverse("auth_signup"), body, format="json")

        self.assertEqual(response.status_code, 400, response.content)
        self.assertFalse(CradleUser.objects.filter(username="longmail").exists())

    def test_password_reset_email_is_refused_for_an_inactive_account(self, send):
        inactive = CradleUser.objects.create_user(
            username="inactive", password=PASSWORD, email="i@example.com", is_active=False
        )
        url = reverse("user_password_reset_email", kwargs={"user_id": inactive.id})
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(url, **self.headers)

        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(response.data["code"], "USER_INACTIVE")
        send.assert_not_called()
