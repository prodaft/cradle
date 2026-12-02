"""Password reset and email confirmation links: signed tokens, nothing stored."""

import json
import re
from unittest.mock import patch

from django.core.cache import cache
from django.urls import reverse

from management.models import Setting
from user.testing import expired_link_token
from user.utils.link_tokens import LinkTokenStatus, email_confirmation_tokens, password_reset_tokens

from ..models import CradleUser
from .utils import UserTestCase

PASSWORD = "userR1#1234112"
NEW_PASSWORD = "newR1#9876543210"


def emailed_token(delay) -> str:
    """The token in the link of the last queued email."""
    return re.search(r"\?token=([\w.-]+)", delay.call_args.kwargs["body"]).group(1)


@patch("mail.models.send_email_task.delay")
class PasswordResetLinkTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.user = CradleUser.objects.create_user(username="user", password=PASSWORD, email="user@example.com")
        CradleUser.objects.filter(pk=self.user.pk).update(is_active=True)

    def reset(self, token, password=NEW_PASSWORD):
        return self.client.post(
            reverse("auth_password_reset_confirm"),
            data=json.dumps({"token": token, "password": password}),
            content_type="application/json",
        )

    def request_link(self, delay) -> str:
        response = self.client.post(
            reverse("auth_password_reset"),
            data=json.dumps({"email": "user@example.com"}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        return emailed_token(delay)

    def test_emailed_link_sets_the_password_once(self, delay):
        token = self.request_link(delay)

        self.assertEqual(self.reset(token).status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(NEW_PASSWORD))

        second = self.reset(token, password="otherR1#5555555555")
        self.assertEqual(second.status_code, 400)
        self.assertEqual(second.json()["code"], "INVALID_PASSWORD_RESET_LINK")

    def test_password_change_spends_the_link(self, delay):
        token = self.request_link(delay)
        self.user.change_password("otherR1#5555555555")

        self.assertEqual(self.reset(token).status_code, 400)

    def test_expired_link_is_rejected(self, delay):
        token = expired_link_token(password_reset_tokens, self.user)

        self.assertIs(password_reset_tokens.check_link_token(self.user, token), LinkTokenStatus.EXPIRED)
        self.assertEqual(self.reset(token).status_code, 400)

    def test_inactive_user_cannot_reset(self, delay):
        token = password_reset_tokens.make_link_token(self.user)
        CradleUser.objects.filter(pk=self.user.pk).update(is_active=False)

        self.assertEqual(self.reset(token).status_code, 400)

    def test_forged_and_foreign_tokens_are_rejected(self, delay):
        other = CradleUser.objects.create_user(username="other", password=PASSWORD, email="other@example.com")
        valid = password_reset_tokens.make_link_token(self.user)
        encoded_id, _, signed = valid.partition(".")
        other_id = password_reset_tokens.make_link_token(other).partition(".")[0]
        tampered = signed[:-1] + ("1" if signed.endswith("0") else "0")

        for token in (
            "garbage",
            "no-dot-here",
            "!!!.abc-def",
            f"{encoded_id}.",
            f"{encoded_id}.zzzzzzzzzzzzzzzz-abc",
            f"{encoded_id}.{tampered}",
            f"{other_id}.{signed}",
            email_confirmation_tokens.make_link_token(self.user),
        ):
            with self.subTest(token=token):
                self.assertEqual(self.reset(token).status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(PASSWORD))


@patch("mail.models.send_email_task.delay")
class EmailConfirmationLinkTest(UserTestCase):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        Setting.objects.create(key="users.require_email_confirmation", value=True)
        self.user = CradleUser.objects.create_user(username="user", password=PASSWORD, email="user@example.com")

    def confirm(self, token):
        return self.client.post(
            reverse("auth_email_confirm"), data=json.dumps({"token": token}), content_type="application/json"
        )

    def test_emailed_link_confirms_once(self, delay):
        self.assertTrue(self.user.send_email_confirmation())
        token = emailed_token(delay)

        self.assertEqual(self.confirm(token).status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.email_confirmed)

        self.assertEqual(self.confirm(token).status_code, 400)

    def test_expired_link_sends_a_new_one(self, delay):
        response = self.confirm(expired_link_token(email_confirmation_tokens, self.user))

        self.assertEqual(response.status_code, 400)
        self.assertIn("A new one was sent", str(response.content))
        self.assertEqual(self.confirm(emailed_token(delay)).status_code, 200)

    def test_email_change_spends_the_link(self, delay):
        token = email_confirmation_tokens.make_link_token(self.user)
        self.user.email = "changed@example.com"
        self.user.save(update_fields=["email"])

        self.assertEqual(self.confirm(token).status_code, 400)

    def test_reset_token_cannot_confirm(self, delay):
        response = self.confirm(password_reset_tokens.make_link_token(self.user))

        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertFalse(self.user.email_confirmed)
