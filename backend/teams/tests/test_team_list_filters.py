from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from access.enums import AccessType
from access.models import Access
from entries.enums import EntryType
from entries.models import Entry, EntryClass
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..enums import TeamRole
from ..models import Team, TeamAccess, TeamMembership


class FilterTestCase(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()

        self.case_class = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        self.actor_class = EntryClass.objects.create(type=EntryType.ENTITY, subtype="actor")
        self.case = Entry.objects.create(name="case one", entry_class=self.case_class)
        self.actor = Entry.objects.create(name="actor one", entry_class=self.actor_class)
        self.public = Entry.objects.create(name="public one", entry_class=self.case_class, is_public=True)

        self.admin = CradleUser.objects.create_superuser(username="admin", password="pw", email="admin@x.y")
        self.manager = self._user("manager", UserRoles.MANAGER)
        self.lead = self._user("lead")
        self.member = self._user("member")

        self.red = Team.objects.create(name="Red")
        self.blue = Team.objects.create(name="Blue")
        self.green = Team.objects.create(name="Green")
        TeamMembership.objects.create(team=self.red, user=self.lead, role=TeamRole.LEAD)
        TeamMembership.objects.create(team=self.red, user=self.member)
        TeamMembership.objects.create(team=self.blue, user=self.member, role=TeamRole.LEAD)
        self.case.team = self.red
        self.case.save()

    def tearDown(self):
        self.patcher.stop()
        super().tearDown()

    def _user(self, name, role=UserRoles.USER):
        return CradleUser.objects.create_user(username=name, password="pw", email=f"{name}@x.y", role=role)

    def _get(self, user, name, params=None, **kwargs):
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(user)}"}
        return self.client.get(reverse(name, kwargs=kwargs or None), params or {}, **headers)

    def _names(self, response):
        self.assertEqual(response.status_code, 200, response.content)
        return sorted(row["name"] for row in response.json()["results"])


class TeamListEntityAccessTest(FilterTestCase):
    def setUp(self):
        super().setUp()
        TeamAccess.objects.create(team=self.red, entity=self.case, access_type=AccessType.READ_WRITE)
        TeamAccess.objects.create(team=self.blue, entity=self.case, access_type=AccessType.READ)

    def test_manager_filters_by_access(self):
        for access, expected in [("read-write", ["Red"]), ("read", ["Blue"]), ("none", ["Green"])]:
            with self.subTest(access=access):
                response = self._get(self.manager, "team_list", {"entity": self.case.id, "access": access})
                self.assertEqual(self._names(response), expected)

    def test_lead_of_owning_team_may_filter(self):
        response = self._get(self.lead, "team_list", {"entity": self.case.id, "access": "read-write"})
        self.assertEqual(self._names(response), ["Red"])

    def test_others_are_refused(self):
        response = self._get(self.member, "team_list", {"entity": self.case.id, "access": "read"})
        self.assertEqual(response.status_code, 403)
        response = self._get(self.lead, "team_list", {"entity": self.actor.id, "access": "read"})
        self.assertEqual(response.status_code, 403)

    def test_bad_input(self):
        self.assertEqual(self._get(self.manager, "team_list", {"entity": self.case.id}).status_code, 400)
        self.assertEqual(self._get(self.manager, "team_list", {"access": "read"}).status_code, 400)
        response = self._get(self.manager, "team_list", {"entity": self.case.id, "access": "owner"})
        self.assertEqual(response.status_code, 400)
        response = self._get(self.manager, "team_list", {"entity": "x", "access": "read"})
        self.assertEqual(response.status_code, 400)
        response = self._get(self.manager, "team_list", {"entity": 999999, "access": "read"})
        self.assertEqual(response.status_code, 404)


class TeamListMemberRoleTest(FilterTestCase):
    def test_admin_filters_by_role(self):
        for role, expected in [("lead", ["Blue"]), ("member", ["Red"]), ("none", ["Green"])]:
            with self.subTest(role=role):
                response = self._get(self.admin, "team_list", {"user": str(self.member.id), "role": role})
                self.assertEqual(self._names(response), expected)

    def test_non_admin_refused(self):
        response = self._get(self.manager, "team_list", {"user": str(self.member.id), "role": "lead"})
        self.assertEqual(response.status_code, 403)

    def test_bad_input(self):
        self.assertEqual(self._get(self.admin, "team_list", {"user": "nope", "role": "lead"}).status_code, 400)
        self.assertEqual(self._get(self.admin, "team_list", {"role": "lead"}).status_code, 400)
        response = self._get(self.admin, "team_list", {"user": str(self.member.id), "role": "owner"})
        self.assertEqual(response.status_code, 400)
        response = self._get(self.admin, "team_list", {"user": "00000000-0000-0000-0000-000000000000", "role": "lead"})
        self.assertEqual(response.status_code, 404)


class TeamListCreatedTest(FilterTestCase):
    def test_created_range(self):
        Team.objects.filter(pk=self.green.pk).update(created_at=timezone.now() - timedelta(days=10))
        cutoff = (timezone.now() - timedelta(days=1)).isoformat()
        self.assertEqual(self._names(self._get(self.admin, "team_list", {"created_at_lte": cutoff})), ["Green"])
        self.assertEqual(self._names(self._get(self.admin, "team_list", {"created_at_gte": cutoff})), ["Blue", "Red"])
        self.assertEqual(self._get(self.admin, "team_list", {"created_at_gte": "yesterday"}).status_code, 400)


class TeamMemberRoleTest(FilterTestCase):
    def _members(self, role):
        response = self._get(self.admin, "team_member_list", {"role": role}, team_id=self.red.id)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["user"]["username"] for row in response.json()["results"]]

    def test_role(self):
        self.assertEqual(self._members("lead"), ["lead"])
        self.assertEqual(self._members("member"), ["member"])
        response = self._get(self.admin, "team_member_list", {"role": "owner"}, team_id=self.red.id)
        self.assertEqual(response.status_code, 400)


class TeamAccessFilterTest(FilterTestCase):
    def setUp(self):
        super().setUp()
        TeamAccess.objects.create(team=self.red, entity=self.case, access_type=AccessType.READ_WRITE)
        TeamAccess.objects.create(team=self.red, entity=self.actor, access_type=AccessType.READ)

    def _entities(self, params):
        response = self._get(self.admin, "team_access_list", params, team_id=self.red.id)
        self.assertEqual(response.status_code, 200, response.content)
        return sorted(row["entity"]["name"] for row in response.json()["results"])

    def test_access_and_class(self):
        self.assertEqual(self._entities({"access": "read"}), ["actor one"])
        self.assertEqual(self._entities({"access": "read-write"}), ["case one"])
        self.assertEqual(self._entities({"subtype": "case"}), ["case one"])
        self.assertEqual(self._entities({"subtype": ["case", "actor"]}), ["actor one", "case one"])
        self.assertEqual(self._entities({"subtype": "case", "access": "read"}), [])

    def test_none_is_not_a_team_access(self):
        response = self._get(self.admin, "team_access_list", {"access": "none"}, team_id=self.red.id)
        self.assertEqual(response.status_code, 400)


class EffectiveAccessFilterTest(FilterTestCase):
    def setUp(self):
        super().setUp()
        Access.objects.create(user=self.member, entity=self.case, access_type=AccessType.READ)
        TeamAccess.objects.create(team=self.blue, entity=self.case, access_type=AccessType.READ_WRITE)
        TeamAccess.objects.create(team=self.blue, entity=self.actor, access_type=AccessType.READ)

    def test_user_access_list(self):
        def names(user, access):
            return self._names(self._get(self.admin, "user_access_list", {"access": access}, user_id=user.id))

        self.assertEqual(names(self.member, "read-write"), ["case one"])
        self.assertEqual(names(self.member, "read"), ["actor one", "public one"])
        self.assertEqual(names(self.member, "none"), [])
        self.assertEqual(names(self.lead, "read"), ["public one"])
        self.assertEqual(names(self.lead, "none"), ["actor one", "case one"])
        self.assertEqual(names(self.admin, "read-write"), ["actor one", "case one", "public one"])
        self.assertEqual(names(self.admin, "read"), [])
        response = self._get(self.admin, "user_access_list", {"access": "owner"}, user_id=self.member.id)
        self.assertEqual(response.status_code, 400)

    def test_entity_access_list(self):
        def usernames(entity, access):
            response = self._get(self.manager, "entity_access_list", {"access": access}, entity_id=entity.id)
            self.assertEqual(response.status_code, 200, response.content)
            return sorted(row["user"]["username"] for row in response.json()["results"])

        self.assertEqual(usernames(self.case, "read-write"), ["member"])
        self.assertEqual(usernames(self.actor, "read"), ["member"])
        self.assertEqual(usernames(self.actor, "none"), ["lead", "manager"])
        self.assertEqual(usernames(self.public, "read"), ["lead", "manager", "member"])
        response = self._get(self.manager, "entity_access_list", {"access": "owner"}, entity_id=self.case.id)
        self.assertEqual(response.status_code, 400)
