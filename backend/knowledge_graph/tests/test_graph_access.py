"""Graph queries must respect each relation's access vector and treat only aliases as the same entry."""

from unittest.mock import patch

from django.contrib.contenttypes.models import ContentType
from django.urls import reverse

from access.enums import AccessType
from access.models import Access
from entries.enums import EntryType, RelationReason
from entries.models import Entry, EntryClass, Relation, calculate_acvec
from entries.tasks import update_accesses
from notes.models import Note
from user.models import CradleUser
from user.tests.utils import session_access_token

from .utils import GraphTestCase


class GraphAccessTest(GraphTestCase):
    def setUp(self):
        super().setUp()
        self.ip = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        self.user = CradleUser.objects.create_user(username="analyst", password="password", email="u@c.d")
        self.user_headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}

    def artifact(self, name):
        return Entry.objects.create(name=name, entry_class=self.ip)

    def grant(self, *entities):
        for entity in entities:
            Access.objects.create(user=self.user, entity=entity, access_type=AccessType.READ)

    def note_linking(self, artifact, *entities):
        """Relations a published note mentioning ``artifact`` and ``entities`` creates for its artifact."""
        note = Note.objects.create(
            content="x", author=self.admin, fleeting=False, access_vector=calculate_acvec(entities)
        )
        note.entries.add(artifact, *entities)
        for entity in entities:
            Relation.objects.create(
                e1=entity,
                e2=artifact,
                object_id=note.pk,
                content_type=ContentType.objects.get_for_model(Note),
                reason=RelationReason.NOTE,
                access_vector=note.access_vector,
            )

    def neighbor_ids(self, src, headers, depth=1):
        response = self.client.get(reverse("graph_neighbors_query"), {"src": src.id, "depth": depth}, **headers)
        self.assertEqual(response.status_code, 200, response.content)
        return {entry["id"] for entry in response.json()["results"]}

    def full_graph_ids(self, headers):
        data = self.client.get(reverse("knowledge_graph"), **headers).json()
        return {node["id"] for node in data["nodes"]}

    def linked_through_alias(self):
        """Entities x, y and c, with x linked to y and c linked to y's alias: c is two hops from x."""
        x, y, c = self.entity("x"), self.entity("y"), self.entity("c")
        alias = self.artifact("9.9.9.9")
        self.link(x, y)
        y.aliases.add(alias)
        y.reconnect_aliases()
        self.link(c, alias)
        self.refresh_edges()
        return x, alias, c

    def test_pair_seen_only_in_unreadable_notes_is_hidden(self):
        x, y, z = self.entity("x"), self.entity("y"), self.entity("z")
        ip = self.artifact("1.1.1.1")
        self.grant(x)
        self.note_linking(ip, x, y)
        self.note_linking(ip, x, z)
        self.refresh_edges()

        self.assertNotIn(ip.id, self.neighbor_ids(x, self.user_headers))
        self.assertNotIn(ip.id, self.full_graph_ids(self.user_headers))

    def test_pair_seen_in_one_readable_note_is_shown(self):
        x, y, z = self.entity("x"), self.entity("y"), self.entity("z")
        ip = self.artifact("1.1.1.1")
        self.grant(x, y)
        self.note_linking(ip, x, y)
        self.note_linking(ip, x, z)
        self.refresh_edges()

        self.assertIn(ip.id, self.neighbor_ids(x, self.user_headers))
        self.assertIn(ip.id, self.full_graph_ids(self.user_headers))

    def test_alias_of_restricted_entity_is_hidden(self):
        secret, known = self.entity("secret"), self.entity("known")
        alias = self.artifact("9.9.9.9")
        self.grant(known)
        self.note_linking(alias, known)
        secret.aliases.add(alias)
        secret.reconnect_aliases()
        self.refresh_edges()

        self.assertNotIn(secret.id, self.neighbor_ids(alias, self.user_headers))
        self.assertIn(secret.id, self.neighbor_ids(alias, self.headers))

    def test_alias_follows_entity_made_public(self):
        secret, known = self.entity("secret"), self.entity("known")
        alias = self.artifact("9.9.9.9")
        self.grant(known)
        self.note_linking(alias, known)
        secret.aliases.add(alias)
        secret.reconnect_aliases()
        secret.is_public = True
        secret.save()
        with patch("core.decorators.close_old_connections"):
            update_accesses(secret.id)
        self.refresh_edges()

        self.assertIn(secret.id, self.neighbor_ids(alias, self.user_headers))

    def test_alias_neighbors_are_followed_beyond_the_first_hop(self):
        x, _, c = self.linked_through_alias()

        self.assertIn(c.id, self.neighbor_ids(x, self.headers, depth=2))

    def test_alias_reached_through_its_entity_is_not_listed_again(self):
        x, alias, _ = self.linked_through_alias()

        self.assertNotIn(alias.id, self.neighbor_ids(x, self.headers, depth=3))

    def test_inaccessible_lists_unreadable_entities_within_depth(self):
        x, y, z = self.entity("x"), self.entity("y"), self.entity("z")
        self.grant(x)
        self.link(x, y)
        self.link(y, z)
        self.refresh_edges()

        def inaccessible(depth):
            response = self.client.get(
                reverse("graph_inaccessible_query"), {"src": x.id, "depth": depth}, **self.user_headers
            )
            self.assertEqual(response.status_code, 200, response.content)
            return set(response.json()["inaccessible_ids"])

        self.assertEqual(inaccessible(1), {y.id})
        self.assertEqual(inaccessible(2), {y.id, z.id})

    def test_full_graph_has_one_edge_per_pair(self):
        x, y = self.entity("x"), self.entity("y")
        ip = self.artifact("1.1.1.1")
        self.note_linking(ip, x)
        self.note_linking(ip, x, y)

        data = self.client.get(reverse("knowledge_graph"), **self.headers).json()

        ip_edges = [edge for edge in data["edges"] if {edge["src"], edge["dst"]} == {ip.id, x.id}]
        self.assertEqual(len(ip_edges), 1)
        self.assertEqual(next(node for node in data["nodes"] if node["id"] == ip.id)["degree"], 2)
