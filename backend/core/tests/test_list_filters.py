import json
from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from entries.enums import EntryType
from entries.models import Entry, EntryClass, Relation
from file_transfer.models import FileReference
from intelio.models import CradleDigest, EnrichmentRequest, FalconDigest
from notes.models import Note
from publish.models import DownloadStrategies, PublishedReport
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

OLD = timezone.now() - timedelta(days=10)
CUTOFF = (timezone.now() - timedelta(days=1)).isoformat()


def dated_relations(owner):
    """Eight relations of ``owner`` created an hour apart; returns their ids newest first."""
    ip = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
    case = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
    entity = Entry.objects.create(name="case one", entry_class=case)
    now = timezone.now()
    ids = []
    for hours in range(8):
        artifact = Entry.objects.create(name=f"10.0.0.{hours}", entry_class=ip)
        relation = Relation.objects.create(e1=artifact, e2=entity, content_object=owner, reason_context="X")
        Relation.objects.filter(pk=relation.pk).update(created_at=now - timedelta(hours=hours))
        ids.append(str(relation.id))
    return ids


class ListFilterTestCase(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.admin = CradleUser.objects.create_superuser(username="admin", password="pw", email="admin@x.y")

    def tearDown(self):
        self.patcher.stop()
        super().tearDown()

    def _get(self, name, params=None, user=None, **kwargs):
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(user or self.admin)}"}
        return self.client.get(reverse(name, kwargs=kwargs or None), params or {}, **headers)

    def _values(self, name, params, key, **kwargs):
        response = self._get(name, params, **kwargs)
        self.assertEqual(response.status_code, 200, response.content)
        return [row[key] for row in response.json()["results"]]


class UserListTest(ListFilterTestCase):
    def setUp(self):
        super().setUp()
        self.old = CradleUser.objects.create_user(username="old", password="pw", email="old@x.y")
        CradleUser.objects.filter(pk=self.old.pk).update(date_joined=OLD, is_active=False)
        self.recent = CradleUser.objects.create_user(
            username="recent", password="pw", email="recent@x.y", role=UserRoles.MANAGER
        )
        CradleUser.objects.filter(pk=self.recent.pk).update(last_active_at=timezone.now())

    def test_status(self):
        self.assertEqual(sorted(self._values("user_list", {"status": "inactive"}, "username")), ["old"])
        self.assertNotIn("old", self._values("user_list", {"status": "active"}, "username"))
        self.assertEqual(self._get("user_list", {"status": "gone"}).status_code, 400)

    def test_joined_range(self):
        self.assertEqual(self._values("user_list", {"date_joined_lte": CUTOFF}, "username"), ["old"])
        self.assertNotIn("old", self._values("user_list", {"date_joined_gte": CUTOFF}, "username"))

    def test_order_by(self):
        self.assertEqual(self._values("user_list", {}, "username"), ["admin", "old", "recent"])
        self.assertEqual(self._values("user_list", {"order_by": "-date_joined"}, "username")[-1], "old")
        self.assertEqual(self._values("user_list", {"order_by": "-last_active_at"}, "username")[0], "recent")
        self.assertEqual(self._values("user_list", {"order_by": "last_active_at"}, "username")[0], "recent")
        self.assertEqual(self._values("user_list", {"order_by": "-role"}, "username")[0], "recent")
        self.assertEqual(self._get("user_list", {"order_by": "password"}).status_code, 400)


class EntryClassListTest(ListFilterTestCase):
    def setUp(self):
        super().setUp()
        EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        EntryClass.objects.filter(subtype="ip").update(created_at=OLD)

    def test_type_and_created(self):
        self.assertIn("ip", self._values("entry_class_list", {"type": "artifact"}, "subtype"))
        self.assertNotIn("ip", self._values("entry_class_list", {"type": "entity"}, "subtype"))
        self.assertEqual(self._values("entry_class_list", {"created_at_lte": CUTOFF}, "subtype"), ["ip"])
        self.assertNotIn("ip", self._values("entry_class_list", {"created_at_gte": CUTOFF}, "subtype"))
        self.assertEqual(self._get("entry_class_list", {"type": "note"}).status_code, 400)

    def test_newest_first_then_subtype(self):
        EntryClass.objects.create(type=EntryType.ENTITY, subtype="zeta")
        EntryClass.objects.create(type=EntryType.ENTITY, subtype="alpha")
        EntryClass.objects.update(created_at=OLD)
        EntryClass.objects.filter(subtype__in=["zeta", "alpha"]).update(created_at=timezone.now() - timedelta(hours=1))
        EntryClass.objects.filter(subtype="case").update(created_at=timezone.now())

        listed = self._values("entry_class_list", {"page_size": 200}, "subtype")
        self.assertEqual(listed[:3], ["case", "alpha", "zeta"])
        paged = [
            subtype
            for page in range(1, len(listed) + 1)
            for subtype in self._values("entry_class_list", {"page": page, "page_size": 1}, "subtype")
        ]
        self.assertEqual(paged, listed)

    def test_lsp_leaves_out_internal_classes(self):
        EntryClass.objects.internal("note")
        classes = self._get("lsp_entry_classes_view").json()["entry_classes"]
        self.assertIn("ip", classes)
        self.assertNotIn("note", classes)

    def test_stream_type(self):
        response = self._get("entry_class_list_stream", {"type": "artifact"})
        self.assertEqual(response.status_code, 200)
        rows = [json.loads(line) for line in b"".join(response.streaming_content).splitlines() if line]
        self.assertIn("ip", [row["subtype"] for row in rows])
        self.assertNotIn("case", [row["subtype"] for row in rows])
        self.assertEqual(self._get("entry_class_list_stream", {"type": "note"}).status_code, 400)


class EntityQueryTest(ListFilterTestCase):
    def setUp(self):
        super().setUp()
        case = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        Entry.objects.create(name="open", entry_class=case, is_public=True)
        old = Entry.objects.create(name="closed", entry_class=case)
        Entry.objects.filter(pk=old.pk).update(created_at=OLD)

    def _names(self, params):
        return sorted(self._values("query_list", {"type": "entity", **params}, "name"))

    def test_public_and_created(self):
        self.assertEqual(self._names({"is_public": "true"}), ["open"])
        self.assertEqual(self._names({"is_public": "false"}), ["closed"])
        self.assertEqual(self._names({"created_at_lte": CUTOFF}), ["closed"])
        self.assertEqual(self._names({"created_at_gte": CUTOFF}), ["open"])


class DigestListTest(ListFilterTestCase):
    def test_digest_type(self):
        FalconDigest.objects.create(user=self.admin, title="falcon", digest_type="FalconDigest")
        CradleDigest.objects.create(user=self.admin, title="cradle", digest_type="CradleDigest")
        self.assertEqual(self._values("digest_list", {"digest_type": "FalconDigest"}, "title"), ["falcon"])
        self.assertEqual(self._values("digest_list", {"digest_type": "CradleDigest"}, "title"), ["cradle"])
        self.assertEqual(self._get("digest_list", {"digest_type": "BaseDigest"}).status_code, 400)

    def test_relations_newest_first(self):
        digest = CradleDigest.objects.create(user=self.admin, title="cradle", digest_type="CradleDigest")
        newest_first = dated_relations(digest)
        self.assertEqual(self._values("digest_relations", {}, "id", digest_id=digest.id), newest_first)


class ReportListTest(ListFilterTestCase):
    def setUp(self):
        super().setUp()
        PublishedReport.objects.create(user=self.admin, title="pdf", strategy=DownloadStrategies.PDF)
        PublishedReport.objects.create(user=self.admin, title="html", strategy=DownloadStrategies.HTML, anonymized=True)
        PublishedReport.objects.filter(title="html").update(created_at=OLD)

    def _titles(self, params):
        return sorted(self._values("report_list", params, "title"))

    def test_strategy_anonymized_created(self):
        self.assertEqual(self._titles({"strategy": "pdf"}), ["pdf"])
        self.assertEqual(self._titles({"anonymized": "true"}), ["html"])
        self.assertEqual(self._titles({"anonymized": "false"}), ["pdf"])
        self.assertEqual(self._titles({"anonymized": " "}), ["html", "pdf"])
        self.assertEqual(self._titles({"created_at_lte": CUTOFF}), ["html"])
        self.assertEqual(self._titles({"created_at_gte": CUTOFF}), ["pdf"])
        self.assertEqual(self._get("report_list", {"strategy": "docx"}).status_code, 400)
        self.assertEqual(self._get("report_list", {"anonymized": "maybe"}).status_code, 400)
        self.assertEqual(self._get("report_list", {"created_at_gte": "last week"}).status_code, 400)


class EnrichmentListTest(ListFilterTestCase):
    def test_created(self):
        artifact = {"entry_class": "ip", "name": "1.1.1.1"}
        EnrichmentRequest.objects.bulk_create(
            [EnrichmentRequest(user=self.admin, title=title, artifact=artifact) for title in ("new", "old")]
        )
        EnrichmentRequest.objects.filter(title="old").update(created_at=OLD)
        self.assertEqual(self._values("enrichment_requests", {"created_at_lte": CUTOFF}, "title"), ["old"])
        self.assertEqual(self._values("enrichment_requests", {"created_at_gte": CUTOFF}, "title"), ["new"])
        self.assertEqual(self._get("enrichment_requests", {"created_at_lte": "soon"}).status_code, 400)

    def test_relations_created(self):
        ip = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        case = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        artifact = Entry.objects.create(name="1.1.1.1", entry_class=ip)
        entity = Entry.objects.create(name="case one", entry_class=case)
        [request] = EnrichmentRequest.objects.bulk_create(
            [EnrichmentRequest(user=self.admin, title="lookup", artifact={"entry_class": "ip", "name": "1.1.1.1"})]
        )
        new = Relation.objects.create(e1=artifact, e2=entity, content_object=request, reason_context="X")
        old = Relation.objects.create(e1=entity, e2=artifact, content_object=request, reason_context="X")
        Relation.objects.filter(pk=old.pk).update(created_at=OLD)

        def ids(params):
            response = self._get("enrichment_relations", params, enrichment_id=request.id)
            self.assertEqual(response.status_code, 200, response.content)
            return [row["id"] for row in response.json()["results"]]

        self.assertEqual(ids({"created_at_lte": CUTOFF}), [str(old.id)])
        self.assertEqual(ids({"created_at_gte": CUTOFF}), [str(new.id)])

    def test_relations_newest_first(self):
        [request] = EnrichmentRequest.objects.bulk_create(
            [EnrichmentRequest(user=self.admin, title="lookup", artifact={"entry_class": "ip", "name": "10.0.0.0"})]
        )
        newest_first = dated_relations(request)
        self.assertEqual(self._values("enrichment_relations", {}, "id", enrichment_id=request.id), newest_first)

    def test_entry_filters(self):
        linked, _ = EnrichmentRequest.objects.bulk_create(
            [
                EnrichmentRequest(user=self.admin, title=title, artifact={"entry_class": "ip", "name": "10.0.0.0"})
                for title in ("linked", "other")
            ]
        )
        newest_first = dated_relations(linked)
        entity = Entry.objects.get(name="case one")
        artifact = Entry.objects.get(name="10.0.0.3")

        def relations(params):
            return self._values("enrichment_relations", params, "id", enrichment_id=linked.id)

        self.assertEqual(self._values("enrichment_requests", {"entry_id": artifact.id}, "title"), ["linked"])
        self.assertEqual(self._values("enrichment_requests", {"entry_id": 999999}, "title"), [])
        self.assertEqual(relations({"entry_id": entity.id}), newest_first)
        self.assertEqual(relations({"entry_id": artifact.id}), [newest_first[3]])
        self.assertEqual(relations({"query": "ip:10.0.0.3"}), [newest_first[3]])


class FileListTest(ListFilterTestCase):
    def test_upload_range_ignores_the_note_date(self):
        old_note = Note.objects.create(author=self.admin, title="old", content="old")
        new_note = Note.objects.create(author=self.admin, title="new", content="new")
        Note.objects.filter(pk=old_note.pk).update(created_at=timezone.now() - timedelta(days=30))
        FileReference.objects.create(file_name="today.txt", user=self.admin, note=old_note)
        earlier = FileReference.objects.create(file_name="earlier.txt", user=self.admin, note=new_note)
        FileReference.objects.filter(pk=earlier.pk).update(created_at=OLD)

        self.assertEqual(self._values("note_files", {"created_at_gte": CUTOFF}, "name"), ["today.txt"])
        self.assertEqual(self._values("note_files", {"created_at_lte": CUTOFF}, "name"), ["earlier.txt"])
        self.assertEqual(self._get("note_files", {"created_at_gte": "today"}).status_code, 400)
