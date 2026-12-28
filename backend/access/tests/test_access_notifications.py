"""Access requests and changes notify once, with one email per granter and wording that matches the change."""

from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient

from core.throttling import AccessRequestRateThrottle
from entries.enums import EntryType
from entries.models import Entry, EntryClass
from notifications.models import AccessGrantedNotification, AccessRequestNotification, MessageNotification
from teams.models import Team, TeamAccess, TeamMembership
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..enums import AccessRequestOutcome, AccessType
from ..models import Access


class AccessNotificationTestCase(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.client = APIClient()
        self.admin = CradleUser.objects.create_user(
            username="admin", password="pw", email="admin@x.y", role=UserRoles.ADMIN
        )
        self.user = CradleUser.objects.create_user(username="user", password="pw", email="user@x.y")
        case = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        self.first = Entry.objects.create(name="first", entry_class=case)
        self.second = Entry.objects.create(name="second", entry_class=case)

    def tearDown(self):
        self.patcher.stop()
        super().tearDown()

    def headers(self, user):
        return {"HTTP_COOKIE": f"access_token={session_access_token(user)}"}

    def request_read(self, *entities):
        """What a restricted note's access request does."""
        with self.captureOnCommitCallbacks(execute=True):
            return AccessRequestNotification.request_access(
                self.user,
                Entry.objects.filter(id__in=[e.id for e in entities]),
                {AccessType.READ, AccessType.READ_WRITE},
                lambda entity: "read please",
            )

    def request_access(self, *entities):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(
                reverse("request_entities_access"),
                {"entity_ids": [e.id for e in entities]},
                format="json",
                **self.headers(self.user),
            )


@patch("mail.models.send_email_task.delay")
class AccessRequestNotificationTest(AccessNotificationTestCase):
    def test_one_email_per_granter_for_several_entities(self, send):
        response = self.request_access(self.first, self.second)

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(AccessRequestNotification.objects.filter(user=self.admin).count(), 2)
        send.assert_called_once()
        self.assertIn("first", send.call_args.kwargs["body"])
        self.assertIn("second", send.call_args.kwargs["body"])

    def test_asking_again_before_it_is_read_answers_the_same_and_does_not_notify_again(self, send):
        self.assertEqual(self.request_access(self.first).data["detail"], "Access request sent.")
        response = self.request_access(self.first)

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.data["detail"], "Access request sent.")
        self.assertEqual(AccessRequestNotification.objects.filter(user=self.admin).count(), 1)
        send.assert_called_once()

    def test_bulk_request_for_one_entity_with_access_says_this_entity(self, send):
        Access.objects.create(user=self.user, entity=self.first, access_type=AccessType.READ_WRITE)

        response = self.request_access(self.first)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["detail"], "You already have read-write access to this entity.")

    def test_nobody_to_ask_says_so(self, send):
        self.admin.delete()

        response = self.request_access(self.first)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["detail"], "Nobody can grant this access yet.")
        send.assert_not_called()

    def test_asking_with_read_write_access_says_so(self, send):
        Access.objects.create(user=self.user, entity=self.first, access_type=AccessType.READ_WRITE)
        Access.objects.create(user=self.user, entity=self.second, access_type=AccessType.READ_WRITE)
        response = self.request_access(self.first, self.second)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["detail"], "You already have read-write access to these entities.")
        single = self.client.post(
            reverse("request_access", kwargs={"entity_id": self.first.id}), **self.headers(self.user)
        )
        self.assertEqual(single.status_code, 200, single.content)
        self.assertEqual(single.data["detail"], "You already have read-write access to this entity.")
        self.assertFalse(AccessRequestNotification.objects.exists())
        send.assert_not_called()

    def test_asking_again_after_it_was_read_notifies(self, send):
        self.request_access(self.first)
        AccessRequestNotification.objects.update(is_unread=False)
        self.request_access(self.first)

        self.assertEqual(AccessRequestNotification.objects.filter(user=self.admin).count(), 2)
        self.assertEqual(send.call_count, 2)

    def test_requests_record_the_lowest_access_that_satisfies_them(self, send):
        self.request_read(self.first)
        self.request_access(self.second)

        listed = self.client.get(reverse("notification_list"), **self.headers(self.admin)).json()["results"]
        self.assertEqual(
            {n["entity_id"]: n["requested_access"] for n in listed},
            {self.first.id: "read", self.second.id: "read-write"},
        )

    def test_asking_for_more_while_a_smaller_request_is_unread_notifies_again(self, send):
        self.request_read(self.first)
        self.request_access(self.first)
        again = self.request_read(self.first)

        self.assertEqual(
            sorted(
                AccessRequestNotification.objects.filter(user=self.admin).values_list("requested_access", flat=True)
            ),
            [AccessType.READ, AccessType.READ_WRITE],
        )
        self.assertEqual(again, AccessRequestOutcome.ALREADY_REQUESTED)

    def test_unknown_entity_is_not_found(self, send):
        response = self.client.post(
            reverse("request_entities_access"), {"entity_ids": [0]}, format="json", **self.headers(self.user)
        )

        self.assertEqual(response.status_code, 404, response.content)
        send.assert_not_called()


@patch("mail.models.send_email_task.delay")
class AccessUpdateNotificationTest(AccessNotificationTestCase):
    def set_access(self, access_type):
        url = reverse("update_access", kwargs={"entity_id": self.first.id, "user_id": self.user.id})
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.put(url, {"access_type": access_type}, format="json", **self.headers(self.admin))
        self.assertEqual(response.status_code, 200, response.content)

    def test_setting_the_same_access_again_does_not_notify(self, send):
        self.set_access(AccessType.READ)
        self.set_access(AccessType.READ)

        self.assertEqual(AccessGrantedNotification.objects.filter(user=self.user).count(), 1)
        send.assert_called_once()

    def test_removal_is_not_reported_as_a_grant(self, send):
        self.set_access(AccessType.READ)
        send.reset_mock()

        self.set_access(AccessType.NONE)

        self.assertEqual(AccessGrantedNotification.objects.filter(user=self.user).count(), 1)
        removed = MessageNotification.objects.filter(user=self.user, type=MessageNotification.notification_type)
        self.assertEqual([n.message for n in removed], ['Your access to "first" was removed.'])
        send.assert_not_called()

    def test_lowering_access_is_not_reported_as_a_grant(self, send):
        self.set_access(AccessType.READ_WRITE)
        send.reset_mock()

        self.set_access(AccessType.READ)

        self.assertEqual(AccessGrantedNotification.objects.filter(user=self.user).count(), 1)
        lowered = MessageNotification.objects.filter(user=self.user, type=MessageNotification.notification_type)
        self.assertEqual([n.message for n in lowered], ['Your access to "first" was lowered to Read access.'])
        send.assert_not_called()

    def test_change_hidden_by_team_access_is_not_notified(self, send):
        team = Team.objects.create(name="Red")
        TeamMembership.objects.create(team=team, user=self.user)
        TeamAccess.objects.create(team=team, entity=self.first, access_type=AccessType.READ_WRITE)

        self.set_access(AccessType.READ)
        self.set_access(AccessType.NONE)

        self.assertFalse(MessageNotification.objects.filter(user=self.user).exists())
        send.assert_not_called()


@patch("mail.models.send_email_task.delay")
class AccessRequestDenyTest(AccessNotificationTestCase):
    def setUp(self):
        super().setUp()
        self.manager = CradleUser.objects.create_user(
            username="manager", password="pw", email="manager@x.y", role=UserRoles.MANAGER
        )

    def deny(self, denier, entity):
        notification = AccessRequestNotification.objects.get(user=denier, entity=entity, denied_at__isnull=True)
        return self.client.post(
            reverse("notification_deny_access", kwargs={"notification_id": notification.id}), **self.headers(denier)
        )

    def requester_messages(self):
        return list(
            MessageNotification.objects.filter(user=self.user, type=MessageNotification.notification_type).values_list(
                "message", flat=True
            )
        )

    def test_deny_closes_the_request_for_every_recipient_and_tells_the_requester(self, send):
        self.request_access(self.first, self.second)

        response = self.deny(self.admin, self.first)

        self.assertEqual(response.status_code, 204, response.content)
        first = AccessRequestNotification.objects.filter(entity=self.first)
        self.assertEqual({n.user for n in first}, {self.admin, self.manager})
        self.assertTrue(all(n.denied_by == self.admin and n.denied_at for n in first))
        self.assertFalse(AccessRequestNotification.objects.filter(entity=self.second, denied_at__isnull=False).exists())
        self.assertEqual(self.requester_messages(), ["Your request for access to an entity was denied."])
        listed = self.client.get(reverse("notification_list"), **self.headers(self.manager)).json()["results"]
        denied = {n["entity_id"]: n["denied_by"] and n["denied_by"]["username"] for n in listed}
        self.assertEqual(denied, {self.first.id: "admin", self.second.id: None})

    def test_denying_again_changes_nothing(self, send):
        self.request_access(self.first)
        self.deny(self.admin, self.first)
        notification = AccessRequestNotification.objects.get(user=self.manager, entity=self.first)

        response = self.client.post(
            reverse("notification_deny_access", kwargs={"notification_id": notification.id}),
            **self.headers(self.manager),
        )

        self.assertEqual(response.status_code, 204)
        self.assertEqual(len(self.requester_messages()), 1)
        notification.refresh_from_db()
        self.assertEqual(notification.denied_by, self.admin)

    def test_requester_who_can_read_the_entity_learns_its_name(self, send):
        Access.objects.create(user=self.user, entity=self.first, access_type=AccessType.READ)
        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(reverse("request_access", kwargs={"entity_id": self.first.id}), **self.headers(self.user))

        self.deny(self.admin, self.first)

        self.assertEqual(self.requester_messages(), ['Your request for access to "first" was denied.'])

    def test_requester_with_read_write_access_cannot_be_denied(self, send):
        self.request_access(self.first)
        Access.objects.create(user=self.user, entity=self.first, access_type=AccessType.READ_WRITE)

        response = self.deny(self.admin, self.first)

        self.assertEqual(response.status_code, 409)
        self.assertFalse(AccessRequestNotification.objects.filter(denied_at__isnull=False).exists())
        self.assertEqual(self.requester_messages(), [])

    def test_requester_who_has_the_access_asked_for_cannot_be_denied(self, send):
        self.request_read(self.first)
        Access.objects.create(user=self.user, entity=self.first, access_type=AccessType.READ)

        response = self.deny(self.admin, self.first)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.requester_messages(), [])

    def test_request_without_a_recorded_level_counts_as_asking_for_read_write(self, send):
        AccessRequestNotification.objects.create(
            user=self.admin, requesting_user=self.user, entity=self.first, message="old request"
        )
        Access.objects.create(user=self.user, entity=self.first, access_type=AccessType.READ)

        response = self.deny(self.admin, self.first)

        self.assertEqual(response.status_code, 204, response.content)

    def test_requester_can_ask_again_after_a_denial(self, send):
        self.request_access(self.first)
        self.deny(self.admin, self.first)

        response = self.request_access(self.first)

        self.assertEqual(response.status_code, 201)
        self.assertEqual(
            AccessRequestNotification.objects.filter(
                user=self.admin, entity=self.first, denied_at__isnull=True
            ).count(),
            1,
        )

    def test_only_someone_who_may_grant_access_can_deny(self, send):
        self.request_access(self.first)
        analyst = CradleUser.objects.create_user(username="analyst", password="pw", email="analyst@x.y")
        own = AccessRequestNotification.objects.create(
            user=analyst, requesting_user=self.user, entity=self.first, message="m"
        )
        others = AccessRequestNotification.objects.get(user=self.admin, entity=self.first)

        forbidden = self.client.post(
            reverse("notification_deny_access", kwargs={"notification_id": own.id}), **self.headers(analyst)
        )
        not_found = self.client.post(
            reverse("notification_deny_access", kwargs={"notification_id": others.id}), **self.headers(self.manager)
        )

        self.assertEqual(forbidden.status_code, 403)
        self.assertEqual(not_found.status_code, 404)
        self.assertFalse(AccessRequestNotification.objects.filter(denied_at__isnull=False).exists())
        self.assertEqual(self.requester_messages(), [])


@patch("mail.models.send_email_task.delay")
class AccessRequestGrantTest(AccessNotificationTestCase):
    def grant(self, granter, access_type, user=None):
        notification = AccessRequestNotification.objects.get(user=granter, entity=self.first)
        return self.client.post(
            reverse("notification_grant_access", kwargs={"notification_id": notification.id}),
            {"access_type": access_type},
            format="json",
            **self.headers(user or granter),
        )

    def access(self):
        return Access.objects.get(user=self.user, entity=self.first).access_type

    def test_grant_raises_access_and_tells_the_requester(self, send):
        self.request_access(self.first)

        response = self.grant(self.admin, AccessType.READ)

        self.assertEqual(response.status_code, 204, response.content)
        self.assertEqual(self.access(), AccessType.READ)
        self.assertEqual(
            list(AccessGrantedNotification.objects.filter(user=self.user).values_list("message", flat=True)),
            ['Your access to "first" was changed to Read access.'],
        )

    def test_grant_never_lowers_access(self, send):
        self.request_access(self.first)
        Access.objects.create(user=self.user, entity=self.first, access_type=AccessType.READ_WRITE)

        response = self.grant(self.admin, AccessType.READ)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"], "That user already has read-write access to this entity.")
        self.assertEqual(self.access(), AccessType.READ_WRITE)
        self.assertFalse(MessageNotification.objects.filter(user=self.user).exists())

    def test_grant_follows_the_access_rules(self, send):
        self.request_access(self.first)
        analyst = CradleUser.objects.create_user(username="analyst", password="pw", email="analyst@x.y")
        AccessRequestNotification.objects.create(
            user=analyst, requesting_user=self.user, entity=self.first, message="m"
        )
        notification = AccessRequestNotification.objects.get(user=analyst)

        forbidden = self.client.post(
            reverse("notification_grant_access", kwargs={"notification_id": notification.id}),
            {"access_type": AccessType.READ},
            format="json",
            **self.headers(analyst),
        )
        not_found = self.grant(self.admin, AccessType.READ, user=analyst)
        invalid = self.grant(self.admin, AccessType.NONE)

        self.assertEqual(forbidden.status_code, 403)
        self.assertEqual(not_found.status_code, 404)
        self.assertEqual(invalid.status_code, 400)
        self.assertFalse(Access.objects.filter(user=self.user).exists())


@patch.object(AccessRequestRateThrottle, "rate", "2/hour", create=True)
@patch("mail.models.send_email_task.delay")
class AccessRequestThrottleTest(AccessNotificationTestCase):
    def setUp(self):
        super().setUp()
        # Throttle counters live in the local-memory cache, which outlives each test's transaction.
        cache.clear()
        self.addCleanup(cache.clear)

    def test_requests_past_the_limit_are_refused(self, send):
        answers = [self.request_access(self.first) for _ in range(3)]

        self.assertEqual([a.status_code for a in answers], [201, 201, 429])
        self.assertEqual(answers[2].json()["code"], "TOO_MANY_REQUESTS")
        self.assertTrue(answers[2].json()["detail"].startswith("Too many requests. Try again in "))

    def test_the_limit_is_per_user_and_shared_between_endpoints(self, send):
        self.request_access(self.first)
        self.request_access(self.second)

        single = self.client.post(
            reverse("request_access", kwargs={"entity_id": self.first.id}), **self.headers(self.user)
        )
        other = CradleUser.objects.create_user(username="other", password="pw", email="other@x.y")
        others = self.client.post(
            reverse("request_entities_access"),
            {"entity_ids": [self.first.id]},
            format="json",
            **self.headers(other),
        )

        self.assertEqual(single.status_code, 429)
        self.assertEqual(others.status_code, 201, others.content)
