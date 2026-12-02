"""The Django admin with users that have no name fields."""

from django.contrib.admin.models import CHANGE, LogEntry
from django.contrib.contenttypes.models import ContentType
from django.urls import reverse

from ..models import CradleUser
from .utils import UserTestCase


class AdminHistoryTest(UserTestCase):
    def test_history_shows_the_username_alone(self):
        admin = CradleUser.objects.create_superuser(username="boss", password="bossR1#1234112", email="b@x.y")
        self.client.force_login(admin)
        LogEntry.objects.create(
            user=admin,
            content_type=ContentType.objects.get_for_model(CradleUser),
            object_id=str(admin.pk),
            object_repr="boss",
            action_flag=CHANGE,
            change_message="[]",
        )

        response = self.client.get(reverse("admin:user_cradleuser_history", args=[admin.pk]))

        self.assertContains(response, "<td>boss</td>", html=True)
        self.assertNotContains(response, "None None")
