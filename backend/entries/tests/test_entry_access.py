from django.db import connection

from access.enums import AccessType
from access.models import Access
from user.models import CradleUser, UserRoles

from ..enums import RelationReason
from ..models import Entry, Relation
from .utils import EntriesTestCase


class EntryAccessibleTest(EntriesTestCase):
    def setUp(self):
        super().setUp()
        self.admin = CradleUser.objects.create_user(
            username="admin", password="pw", email="a@x.y", role=UserRoles.ADMIN, is_staff=True
        )
        self.reader = CradleUser.objects.create_user(username="reader", password="pw", email="r@x.y")
        self.outsider = CradleUser.objects.create_user(username="outsider", password="pw", email="o@x.y")
        self.case = Entry.objects.create(name="PTI-1", entry_class=self.entryclass1)
        self.other_case = Entry.objects.create(name="PTI-2", entry_class=self.entryclass1)
        self.username = Entry.objects.create(name="bob", entry_class=self.entryclass_username)
        self.password = Entry.objects.create(name="hunter2", entry_class=self.entryclass_password)
        self.orphan = Entry.objects.create(name="alice", entry_class=self.entryclass_username)
        Relation.objects.create(
            e1=self.username,
            e2=self.password,
            content_object=self.case,
            reason=RelationReason.NOTE,
            access_vector=self.case.get_acvec(),
        )
        Access.objects.create(user=self.reader, entity=self.case, access_type=AccessType.READ)
        with connection.cursor() as cursor:
            cursor.execute("REFRESH MATERIALIZED VIEW edges")

    def accessible(self, user):
        return set(Entry.objects.accessible(user).values_list("name", flat=True))

    def test_admin_sees_linked_artifacts_and_entities(self):
        self.assertEqual(self.accessible(self.admin), {"PTI-1", "PTI-2", "bob", "hunter2"})

    def test_artifacts_follow_the_relation_access_vector(self):
        self.assertEqual(self.accessible(self.reader), {"PTI-1", "PTI-2", "bob", "hunter2"})
        self.assertEqual(self.accessible(self.outsider), {"PTI-1", "PTI-2"})

    def test_edges_are_correlated_not_listed(self):
        # Postgres rescans an OR-ed IN (SELECT src FROM edges) for every entry once edges outgrow its hash memory.
        sql = str(Entry.objects.accessible(self.admin).query)
        self.assertIn('WHERE U0."src" = ("entries_entry"."id")', sql)
        self.assertNotIn('IN (SELECT U0."src"', sql)
