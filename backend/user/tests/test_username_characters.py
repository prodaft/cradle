"""A username being set keeps to Django's characters (letters, digits and @.+-_); a user's current one is kept."""

from unittest.mock import patch

from django.urls import reverse
from rest_framework.test import APIClient

from management.models import Setting

from ..models import CradleUser, UserRoles
from .utils import UserTestCase, session_access_token

PASSWORD = "userR1#1234112"
BAD_NAME = "bad name/<x>"


class UsernameCharactersTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        admin = CradleUser.objects.create_user(
            username="boss", password=PASSWORD, email="boss@example.com", role=UserRoles.ADMIN
        )
        self.admin_headers = {"HTTP_COOKIE": f"access_token={session_access_token(admin)}"}
        # Signup let any characters through before, so such usernames may already exist.
        self.old = CradleUser.objects.create_user(username="old name", password=PASSWORD, email="old@example.com")
        self.old_headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.old)}"}

    def assert_refused(self, response):
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(response.data["code"], "VALIDATION_ERROR")
        self.assertIn("username", response.data["errors"])

    @patch("mail.models.send_email_task.delay")
    def test_signup_takes_only_usernames_with_allowed_characters(self, _send):
        with self.captureOnCommitCallbacks(execute=True):
            Setting.objects.update_or_create(key="users.allow_registration", defaults={"value": True})

        body = {"username": BAD_NAME, "email": "bad@example.com", "password": PASSWORD}
        self.assert_refused(self.client.post(reverse("auth_signup"), body, format="json"))

        body = {"username": "new.user+tag-1_x@home", "email": "new@example.com", "password": PASSWORD}
        response = self.client.post(reverse("auth_signup"), body, format="json")
        self.assertEqual(response.status_code, 201, response.content)

    def test_admin_cannot_create_or_rename_a_user_to_a_bad_username(self):
        body = {"username": BAD_NAME, "email": "made@example.com", "password": PASSWORD}
        self.assert_refused(self.client.post(reverse("user_list"), body, format="json", **self.admin_headers))

        url = reverse("user_detail", kwargs={"user_id": self.old.id})
        self.assert_refused(self.client.patch(url, {"username": BAD_NAME}, format="json", **self.admin_headers))
        self.assertFalse(CradleUser.objects.filter(username=BAD_NAME).exists())

    def test_admin_saves_other_fields_of_a_user_with_a_bad_username(self):
        url = reverse("user_detail", kwargs={"user_id": self.old.id})
        body = {"username": "old name", "email": "old@example.com", "role": UserRoles.MANAGER}

        response = self.client.patch(url, body, format="json", **self.admin_headers)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["role"], UserRoles.MANAGER)

    def test_user_with_a_bad_username_saves_their_preferences(self):
        body = {"username": "old name", "email": "old@example.com", "vim_mode": True}

        response = self.client.patch(reverse("user_detail_me"), body, format="json", **self.old_headers)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.data["vim_mode"])

    def test_renaming_yourself_to_a_bad_username_is_refused_like_any_rename(self):
        response = self.client.patch(
            reverse("user_detail_me"), {"username": BAD_NAME}, format="json", **self.old_headers
        )

        self.assertEqual(response.status_code, 403, response.content)
        self.assertEqual(response.data["code"], "ACTION_NOT_ALLOWED")
