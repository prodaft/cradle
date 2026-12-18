from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from entries.enums import EntryType
from entries.models import EntryClass
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token


class IntelioTestCase(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.client = APIClient()
        self.admin = CradleUser.objects.create_user(
            username="admin", password="pw", email="a@c.d", role=UserRoles.ADMIN
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.admin)}"}
        self.ip = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")

    def tearDown(self):
        self.patcher.stop()
        super().tearDown()
