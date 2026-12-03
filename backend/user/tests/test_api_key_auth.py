import json

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from intelio.models.base import EnricherSettings
from user.testing import session_access_token

from ..managers import hash_api_key
from ..models import CradleUser, UserRoles
from .utils import UserTestCase

API_KEY = "test-api-key"


class APIKeyAuthenticationTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.user = CradleUser.objects.create_user(username="user", password="user", email="a@b.c", is_active=True)
        self.user.api_key = hash_api_key(API_KEY)
        self.user.save(update_fields=["api_key"])

    def test_valid_api_key_authenticates(self):
        response = self.client.get(reverse("user_detail_me"), HTTP_API_KEY=API_KEY)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["username"], "user")

    def test_invalid_api_key_rejected(self):
        response = self.client.get(reverse("user_detail_me"), HTTP_API_KEY="wrong-key")

        self.assertEqual(response.status_code, 401)

    def test_deactivated_user_api_key_rejected(self):
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])

        response = self.client.get(reverse("user_detail_me"), HTTP_API_KEY=API_KEY)

        self.assertEqual(response.status_code, 401)

    def test_generated_key_is_stored_as_digest_and_authenticates(self):
        response = self.client.post(
            reverse("user_api_key", kwargs={"user_id": self.user.id}),
            data={"password": "user"},
            content_type="application/json",
            HTTP_COOKIE=f"access_token={session_access_token(self.user)}",
        )
        self.assertEqual(response.status_code, 201, response.content)
        key = response.json()["api_key"]

        self.user.refresh_from_db()
        self.assertEqual(self.user.api_key, hash_api_key(key))
        self.assertEqual(self.client.get(reverse("user_detail_me"), HTTP_API_KEY=key).status_code, 200)

    def test_bogus_key_costs_one_query_however_many_keys_exist(self):
        for i in range(20):
            CradleUser.objects.create_user(
                username=f"k{i}", password="p", email=f"k{i}@example.com", api_key=hash_api_key(f"key-{i}")
            )

        with CaptureQueriesContext(connection) as queries:
            response = self.client.get(reverse("user_detail_me"), HTTP_API_KEY="wrong-key")
        query_count = len(queries)  # read before another request clears the query log

        self.assertEqual(response.status_code, 401)
        self.assertEqual(query_count, 1)


class APIKeyScopeTest(UserTestCase):
    """API keys reach the intel workflow, not account or key management."""

    def setUp(self):
        super().setUp()
        self.admin = CradleUser.objects.create_user(
            username="admin", password="pw", email="admin@x.y", is_active=True, role=UserRoles.ADMIN
        )
        self.admin_key = self.admin.generate_api_key()
        self.user = CradleUser.objects.create_user(username="user", password="pw", email="user@x.y", is_active=True)
        self.user_key = self.user.generate_api_key()
        self.other = CradleUser.objects.create_user(username="other", password="pw", email="other@x.y", is_active=True)

    def call(self, method, url, key, data=None):
        return getattr(self.client, method)(
            url, data=json.dumps(data or {}), content_type="application/json", HTTP_API_KEY=key
        )

    def test_key_cannot_create_or_revoke_api_keys(self):
        url = reverse("user_api_key", kwargs={"user_id": self.user.id})
        self.assertEqual(self.call("post", url, self.user_key).status_code, 401)
        self.assertEqual(self.call("delete", url, self.user_key).status_code, 401)
        self.assertEqual(self.client.get(reverse("user_detail_me"), HTTP_API_KEY=self.user_key).status_code, 200)

    def test_admin_key_cannot_manage_users(self):
        detail = reverse("user_detail", kwargs={"user_id": self.other.id})
        self.assertEqual(self.client.get(reverse("user_list"), HTTP_API_KEY=self.admin_key).status_code, 401)
        new_admin = {"username": "backdoor", "email": "b@evil.test", "password": "Backdoor-Pass-99!", "role": "admin"}
        self.assertEqual(self.call("post", reverse("user_list"), self.admin_key, new_admin).status_code, 401)
        self.assertEqual(self.call("patch", detail, self.admin_key, {"role": "admin"}).status_code, 401)
        self.assertEqual(self.call("patch", detail, self.admin_key, {"email": "t@evil.test"}).status_code, 401)
        self.assertEqual(self.call("delete", detail, self.admin_key).status_code, 401)

        self.assertFalse(CradleUser.objects.filter(username="backdoor").exists())
        self.other.refresh_from_db()
        self.assertEqual((self.other.role, self.other.email), (UserRoles.USER, "other@x.y"))

    def test_key_self_edit_cannot_change_role_username_or_email(self):
        for change in ({"role": "admin"}, {"username": "renamed"}, {"email": "t@evil.test"}):
            self.call("patch", reverse("user_detail_me"), self.user_key, change)
        self.user.refresh_from_db()
        self.assertEqual((self.user.role, self.user.username, self.user.email), (UserRoles.USER, "user", "user@x.y"))

    def test_admin_key_cannot_read_or_replace_enricher_credentials(self):
        EnricherSettings.objects.create(enricher_type="VirusTotalEnricher", settings={"api_key": "VT-SECRET"})
        url = reverse("enrichment_schema", kwargs={"enricher_type": "VirusTotalEnricher"})
        self.assertEqual(self.client.get(url, HTTP_API_KEY=self.admin_key).status_code, 401)
        replace = {"settings": {"api_key": "ATTACKER"}}
        self.assertEqual(self.call("patch", url, self.admin_key, replace).status_code, 401)
        stored = EnricherSettings.objects.get(enricher_type="VirusTotalEnricher").settings
        self.assertEqual(stored["api_key"], "VT-SECRET")

    def test_admin_key_reads_but_cannot_change_mappings_or_templates(self):
        uid = "00000000-0000-0000-0000-000000000001"
        mappings = reverse("mapping_schema", kwargs={"class_name": "DNSMapping"})
        templates = reverse("report_template_list")
        self.assertEqual(self.client.get(mappings, HTTP_API_KEY=self.admin_key).status_code, 200)
        self.assertEqual(self.client.get(templates, HTTP_API_KEY=self.admin_key).status_code, 200)

        writes = [
            ("post", mappings),
            ("patch", reverse("mapping_detail", kwargs={"class_name": "DNSMapping", "mapping_id": uid})),
            ("delete", reverse("mapping_detail", kwargs={"class_name": "DNSMapping", "mapping_id": uid})),
            ("post", templates),
            ("patch", reverse("report_template_detail", kwargs={"template_id": "custom"})),
            ("delete", reverse("report_template_detail", kwargs={"template_id": "custom"})),
        ]
        for method, url in writes:
            response = self.call(method, url, self.admin_key)
            self.assertEqual(response.status_code, 403, (method, url))
            self.assertIn("API keys can only read this", str(response.data), (method, url))

        # Write-only endpoints do not accept API keys at all.
        write_only = [
            ("post", reverse("report_template_default", kwargs={"template_id": "custom"})),
            ("post", reverse("report_template_assets", kwargs={"template_id": "custom"})),
            ("delete", reverse("report_template_asset_detail", kwargs={"template_id": "custom", "asset_id": uid})),
        ]
        for method, url in write_only:
            self.assertEqual(self.call(method, url, self.admin_key).status_code, 401, (method, url))

    def test_signed_in_admin_still_changes_templates(self):
        cookie = {"HTTP_COOKIE": f"access_token={session_access_token(self.admin)}"}
        response = self.client.post(
            reverse("report_template_list"),
            data=json.dumps({"name": "Probe template"}),
            content_type="application/json",
            **cookie,
        )
        self.assertEqual(response.status_code, 201, response.data)
