from django.urls import reverse
from rest_framework.test import APIClient

from ..models import CradleUser, DateFormat, UserRoles
from .utils import UserTestCase, session_access_token

PASSWORD = "userR1#1234112"


class DateFormatTest(UserTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        admin = CradleUser.objects.create_user(
            username="boss", password=PASSWORD, email="boss@example.com", role=UserRoles.ADMIN
        )
        self.admin_headers = {"HTTP_COOKIE": f"access_token={session_access_token(admin)}"}
        self.user = CradleUser.objects.create_user(username="ann", password=PASSWORD, email="ann@example.com")
        self.user_headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}

    def test_new_users_get_day_first(self):
        response = self.client.get(reverse("user_detail_me"), **self.user_headers)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["date_format"], DateFormat.DAY_FIRST)

    def test_user_sets_their_own_date_format(self):
        response = self.client.patch(
            reverse("user_detail_me"), {"date_format": DateFormat.ISO}, format="json", **self.user_headers
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["date_format"], DateFormat.ISO)
        self.user.refresh_from_db()
        self.assertEqual(self.user.date_format, DateFormat.ISO)

    def test_setting_the_date_format_keeps_vim_mode(self):
        self.user.vim_mode = True
        self.user.save()

        self.client.patch(
            reverse("user_detail_me"), {"date_format": DateFormat.MONTH_NAME}, format="json", **self.user_headers
        )

        self.user.refresh_from_db()
        self.assertTrue(self.user.vim_mode)
        self.assertEqual(self.user.date_format, DateFormat.MONTH_NAME)

    def test_unknown_date_format_is_refused(self):
        response = self.client.patch(
            reverse("user_detail_me"), {"date_format": "yyyy"}, format="json", **self.user_headers
        )

        self.assertEqual(response.status_code, 400, response.content)
        self.assertIn("date_format", response.data["errors"])
        self.user.refresh_from_db()
        self.assertEqual(self.user.date_format, DateFormat.DAY_FIRST)

    def test_admin_sets_a_users_date_format(self):
        url = reverse("user_detail", kwargs={"user_id": self.user.id})

        response = self.client.patch(url, {"date_format": DateFormat.MONTH_FIRST}, format="json", **self.admin_headers)

        self.assertEqual(response.status_code, 200, response.content)
        self.user.refresh_from_db()
        self.assertEqual(self.user.date_format, DateFormat.MONTH_FIRST)
