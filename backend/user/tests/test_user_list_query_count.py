"""Query-count tests for the admin user list."""

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django_otp.plugins.otp_totp.models import TOTPDevice

from user.testing import session_access_token

from ..models import CradleUser, ExternalIdentity, UserRoles
from ..serializers import UserRetrieveSerializer
from .utils import UserTestCase


class UserListQueryCountTest(UserTestCase):
    """OAuth connections and 2FA status must not cost a query per listed user."""

    def setUp(self):
        super().setUp()
        admin = CradleUser.objects.create_user(
            username="admin", password="password", role=UserRoles.ADMIN, is_staff=True, email="admin@example.com"
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(admin)}"}
        self.created = 0

    def add_users(self, count: int) -> None:
        for _ in range(count):
            i = self.created
            self.created += 1
            user = CradleUser.objects.create_user(username=f"u{i}", password="password", email=f"u{i}@example.com")
            ExternalIdentity.objects.create(user=user, provider="github", subject=f"gh-{i}")
            TOTPDevice.objects.create(user=user, name="default", confirmed=i % 2 == 0)

    def list_users(self) -> tuple[int, list[dict]]:
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get(reverse("user_list"), {"page_size": "50"}, **self.headers)
        self.assertEqual(response.status_code, 200)
        return len(queries), [row for row in response.json()["results"] if row["username"] != "admin"]

    def test_query_count_is_constant(self):
        self.add_users(2)
        few, _ = self.list_users()
        self.add_users(6)
        many, rows = self.list_users()
        self.assertEqual(many, few)
        self.assertEqual(len(rows), 8)

    def test_list_matches_single_object_serializer(self):
        self.add_users(3)
        _, rows = self.list_users()
        for row in rows:
            user = CradleUser.objects.get(username=row["username"])
            self.assertEqual(row, UserRetrieveSerializer(user).data)
            self.assertTrue(row["oauth_connections"]["github"])
            self.assertEqual(row["two_factor_enabled"], int(row["username"][1:]) % 2 == 0)
