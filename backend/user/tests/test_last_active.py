"""``last_active_at`` follows sign-ins, session renewals and API key use, but not an admin simulating the user."""

import importlib
import json
from datetime import timedelta

from django.apps import apps
from django.urls import reverse
from django.utils import timezone

from user.testing import login_tokens

from ..authentication import API_KEY_ACTIVITY_INTERVAL
from ..managers import hash_api_key
from ..models import CradleUser, UserRoles, UserSession
from .utils import UserTestCase

migration = importlib.import_module("user.migrations.0042_cradleuser_last_active_at")

API_KEY = "test-api-key"


class LastActiveTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.user = CradleUser.objects.create_user(
            username="user",
            password="userR1#1234112",
            email="user@example.com",
            is_active=True,
            email_confirmed=True,
            api_key=hash_api_key(API_KEY),
        )

    def last_active_at(self, user: CradleUser | None = None):
        return CradleUser.objects.values_list("last_active_at", flat=True).get(pk=(user or self.user).pk)

    def set_last_active(self, ago: timedelta):
        stamp = timezone.now() - ago
        CradleUser.objects.filter(pk=self.user.pk).update(last_active_at=stamp)
        return stamp

    def test_sign_in_marks_the_user_active(self):
        before = timezone.now()

        response = self.client.post(
            reverse("auth_login"),
            data=json.dumps({"username": "user", "password": "userR1#1234112"}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertGreaterEqual(self.last_active_at(), before)

    def test_session_renewal_marks_the_user_active(self):
        refresh, _ = login_tokens(self.user)
        stale = self.set_last_active(timedelta(days=3))

        response = self.client.post(reverse("auth_refresh"), HTTP_COOKIE=f"refresh_token={refresh}")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertGreater(self.last_active_at(), stale)

    def test_simulating_a_user_does_not_mark_them_active(self):
        admin = CradleUser.objects.create_superuser(username="admin", password="admin", email="admin@example.com")
        admin_refresh, admin_access = login_tokens(admin)
        self.client.cookies["access_token"] = str(admin_access)
        self.client.cookies["refresh_token"] = str(admin_refresh)

        response = self.client.post(reverse("user_simulate", args=[self.user.id]))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(self.last_active_at())

        # The session stays a simulated one when its tokens are renewed.
        response = self.client.post(reverse("auth_refresh"))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(UserSession.objects.filter(user=self.user).exists())
        self.assertIsNone(self.last_active_at())

    def test_api_key_use_marks_the_user_active(self):
        before = timezone.now()

        response = self.client.get(reverse("user_detail_me"), HTTP_API_KEY=API_KEY)

        self.assertEqual(response.status_code, 200)
        self.assertGreaterEqual(self.last_active_at(), before)

    def test_api_key_use_is_written_once_per_interval(self):
        recent = self.set_last_active(API_KEY_ACTIVITY_INTERVAL - timedelta(minutes=1))
        self.client.get(reverse("user_detail_me"), HTTP_API_KEY=API_KEY)
        self.assertEqual(self.last_active_at(), recent)

        old = self.set_last_active(API_KEY_ACTIVITY_INTERVAL + timedelta(minutes=1))
        self.client.get(reverse("user_detail_me"), HTTP_API_KEY=API_KEY)
        self.assertGreater(self.last_active_at(), old)

    def test_user_list_shows_last_activity(self):
        admin = CradleUser.objects.create_user(
            username="admin", password="password", role=UserRoles.ADMIN, email="admin@example.com"
        )
        stamp = self.set_last_active(timedelta(hours=2))

        response = self.client.get(reverse("user_list"), HTTP_COOKIE=f"access_token={login_tokens(admin)[1]}")

        self.assertEqual(response.status_code, 200)
        rows = {row["username"]: row for row in response.json()["results"]}
        self.assertEqual(rows["user"]["last_active_at"], stamp.isoformat().replace("+00:00", "Z"))
        self.assertIsNone(rows["admin"]["last_active_at"])


class BackfillLastActiveTest(UserTestCase):
    def make_user(self, name: str, sessions_ago: tuple[timedelta, ...] = ()) -> CradleUser:
        user = CradleUser.objects.create_user(username=name, password="p", email=f"{name}@example.com")
        for ago in sessions_ago:
            refresh, _ = login_tokens(user)
            UserSession.objects.filter(id=refresh["sid"]).update(last_activity_at=self.now - ago)
        return user

    def test_takes_each_users_newest_session(self):
        self.now = timezone.now()
        one_session = self.make_user("one_session", (timedelta(hours=3),))
        two_sessions = self.make_user("two_sessions", (timedelta(days=9), timedelta(days=1)))
        no_sessions = self.make_user("no_sessions")

        migration.backfill_last_active_at(apps, None)

        last_active_at = dict(CradleUser.objects.values_list("username", "last_active_at"))
        self.assertEqual(last_active_at[one_session.username], self.now - timedelta(hours=3))
        self.assertEqual(last_active_at[two_sessions.username], self.now - timedelta(days=1))
        self.assertIsNone(last_active_at[no_sessions.username])
