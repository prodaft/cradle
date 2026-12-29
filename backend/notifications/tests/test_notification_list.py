"""Tests for notification list API."""

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from access.enums import AccessType
from access.models import Access
from entries.models import Entry
from teams.models import Team, TeamAccess, TeamMembership
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..models import AccessRequestNotification, MessageNotification, NewUserNotification
from .utils import NotificationsTestCase


class NotificationListTest(NotificationsTestCase):
    """Tests for GET /notifications/."""

    def setUp(self):
        super().setUp()
        self.client = APIClient()

        self.user = CradleUser.objects.create_user(
            username="user",
            password="password",
            is_staff=False,
            email="alabala@gmail.com",
            is_active=True,
        )
        self.other_user = CradleUser.objects.create_user(
            username="other_user",
            password="password",
            is_staff=False,
            email="b@c.d",
            is_active=True,
        )
        self.entity = Entry.objects.create(name="Entity", entry_class=self.entryclass1)

        self.token = str(session_access_token(self.user))
        self.headers = {"HTTP_COOKIE": f"access_token={self.token}"}

    def test_get_notifications_not_authenticated(self):
        response = self.client.get(reverse("notification_list"))

        self.assertEqual(response.status_code, 401)

    def test_get_notifications_successfully(self):
        message_user = MessageNotification.objects.create(user=self.user, message="Test message")
        MessageNotification.objects.create(user=self.other_user, message="Test message other user")
        access_request_user = AccessRequestNotification.objects.create(
            user=self.user,
            requesting_user=self.other_user,
            entity=self.entity,
            message="Access Request",
        )
        AccessRequestNotification.objects.create(
            user=self.other_user,
            requesting_user=self.user,
            entity=self.entity,
            message="Access Request",
        )

        response = self.client.get(
            reverse("notification_list"),
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["page"], 1)
        self.assertEqual(data["count"], 2)
        self.assertEqual(data["total_pages"], 1)
        results = data["results"]

        result_ids = [n["id"] for n in results]
        expected_ids = [str(message_user.id), str(access_request_user.id)]
        self.assertCountEqual(result_ids, expected_ids)

        self.assertTrue(results[0]["created_at"] >= results[1]["created_at"])

        self.assertTrue(all(n["is_unread"] for n in results))
        self.assertFalse(MessageNotification.objects.filter(is_unread=False).exists())

    def test_get_notifications_unread_only_filters_and_preserves_natural_unread(self):
        natural = MessageNotification.objects.create(
            user=self.user,
            message="Natural unread",
            is_unread=True,
            is_marked_unread=False,
        )
        read = MessageNotification.objects.create(
            user=self.user,
            message="Read",
            is_unread=False,
            is_marked_unread=False,
        )
        marked = MessageNotification.objects.create(
            user=self.user,
            message="Marked unread",
            is_unread=False,
            is_marked_unread=True,
        )

        response = self.client.get(
            reverse("notification_list"),
            {"unread_only": "true", "page": 1, "page_size": 20},
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["count"], 2)
        result_ids = {n["id"] for n in data["results"]}
        self.assertEqual(result_ids, {str(natural.id), str(marked.id)})
        self.assertTrue(all(n["is_unread"] for n in data["results"]))
        self.assertTrue(all(n["type"] == "message_notification" for n in data["results"]))

        natural.refresh_from_db()
        self.assertTrue(natural.is_unread)
        read.refresh_from_db()
        self.assertFalse(read.is_unread)

    def test_mark_read_clears_only_own_natural_unreads(self):
        natural = MessageNotification.objects.create(user=self.user, message="Natural", is_unread=True)
        marked = MessageNotification.objects.create(
            user=self.user, message="Marked", is_unread=False, is_marked_unread=True
        )
        other = MessageNotification.objects.create(user=self.other_user, message="Other", is_unread=True)

        response = self.client.post(reverse("notification_mark_read"), **self.headers)

        self.assertEqual(response.status_code, 204)
        natural.refresh_from_db()
        marked.refresh_from_db()
        other.refresh_from_db()
        self.assertFalse(natural.is_unread)
        self.assertTrue(marked.is_marked_unread)
        self.assertTrue(other.is_unread)

    def test_mark_read_not_authenticated(self):
        self.assertEqual(self.client.post(reverse("notification_mark_read")).status_code, 401)

    def test_new_user_notifications_do_not_add_queries(self):
        """The new user of each new-user notification is loaded with the list, not one query per row."""

        def list_queries(count):
            for i in range(count - NewUserNotification.objects.filter(user=self.user).count()):
                new_user = CradleUser.objects.create_user(
                    username=f"new{count}{i}", password="pw", email=f"n{count}{i}@x.y"
                )
                NewUserNotification.objects.create(user=self.user, message="New user", new_user=new_user)
            with CaptureQueriesContext(connection) as queries:
                response = self.client.get(reverse("notification_list"), **self.headers)
            self.assertEqual(response.status_code, 200)
            self.assertIn("new10", {n["new_user"]["username"] for n in response.json()["results"]})
            return len(queries)

        self.assertEqual(list_queries(1), list_queries(4))

    def test_access_requests_carry_the_requesters_current_access(self):
        requesters = {}
        for name in ("none", "direct", "team", "admin", "public"):
            requesters[name] = CradleUser.objects.create_user(
                username=f"req_{name}",
                password="pw",
                email=f"{name}@x.y",
                role=UserRoles.ADMIN if name == "admin" else UserRoles.USER,
            )
        public_entity = Entry.objects.create(name="Public", entry_class=self.entryclass1, is_public=True)
        Access.objects.create(user=requesters["direct"], entity=self.entity, access_type=AccessType.READ)
        team = Team.objects.create(name="Red")
        TeamMembership.objects.create(team=team, user=requesters["team"])
        TeamAccess.objects.create(team=team, entity=self.entity, access_type=AccessType.READ_WRITE)
        Access.objects.create(user=requesters["public"], entity=self.entity, access_type=AccessType.READ_WRITE)
        for name, requester in requesters.items():
            AccessRequestNotification.objects.create(
                user=self.user,
                requesting_user=requester,
                entity=public_entity if name == "public" else self.entity,
                message=name,
            )

        response = self.client.get(reverse("notification_list"), **self.headers)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            {n["message"]: n["requester_access"] for n in response.json()["results"]},
            {"none": "none", "direct": "read", "team": "read-write", "admin": "read-write", "public": "read"},
        )

    def test_access_requests_do_not_add_queries(self):
        def list_queries(count):
            for i in range(count - AccessRequestNotification.objects.filter(user=self.user).count()):
                requester = CradleUser.objects.create_user(
                    username=f"r{count}{i}", password="pw", email=f"r{count}{i}@x.y"
                )
                entity = Entry.objects.create(name=f"E{count}{i}", entry_class=self.entryclass1)
                Access.objects.create(user=requester, entity=entity, access_type=AccessType.READ)
                AccessRequestNotification.objects.create(
                    user=self.user,
                    requesting_user=requester,
                    entity=entity,
                    message="Access Request",
                    denied_by=self.other_user,
                    denied_at=timezone.now(),
                )
            with CaptureQueriesContext(connection) as queries:
                response = self.client.get(reverse("notification_list"), **self.headers)
            self.assertEqual(response.status_code, 200)
            results = response.json()["results"]
            self.assertEqual(
                {(n["requester_access"], n["denied_by"]["username"]) for n in results}, {("read", "other_user")}
            )
            return len(queries)

        self.assertEqual(list_queries(1), list_queries(4))
