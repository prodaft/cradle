from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from entries.models import Entry
from knowledge_graph.views import MAX_DEPTH

from .utils import GraphTestCase


class GraphNeighborsTest(GraphTestCase):
    def chain(self, length):
        """Entities linked one after another, so that the i-th is i hops from the first."""
        entries = [self.entity(f"e{i}") for i in range(length)]
        for a, b in zip(entries, entries[1:]):
            self.link(a, b)
        self.refresh_edges()
        return entries

    def neighbors(self, src):
        self.refresh_edges()
        return self.get_json(reverse("graph_neighbors_query"), {"src": src.id, "depth": 1, "page_size": 50})

    def test_query_count_does_not_grow_with_neighbors(self):
        src = self.entity("src")
        self.link(src, self.entity("n0"))
        few, few_queries = self.neighbors(src)

        for i in range(1, 6):
            self.link(src, self.entity(f"n{i}"))
        many, many_queries = self.neighbors(src)

        self.assertGreater(len(many["results"]), len(few["results"]))
        self.assertEqual(few_queries, many_queries)

    def test_each_entry_comes_at_its_shortest_depth(self):
        a, b, c, d = (self.entity(name) for name in "abcd")
        for e1, e2 in ((a, b), (b, c), (c, d), (b, d)):
            self.link(e1, e2)
        self.refresh_edges()

        data, _ = self.get_json(reverse("graph_neighbors_query"), {"src": a.id, "depth": 3})

        self.assertEqual(
            {entry["id"]: entry["depth"] for entry in data["results"]}, {a.id: 0, b.id: 1, c.id: 2, d.id: 2}
        )

    def test_entry_deleted_since_the_edges_refresh_is_not_crossed(self):
        a, b, c = self.chain(3)
        Entry.objects.filter(id=b.id).delete()

        data, _ = self.get_json(reverse("graph_neighbors_query"), {"src": a.id, "depth": 2})

        self.assertEqual([entry["id"] for entry in data["results"]], [a.id])

    def test_sql_stays_small_at_the_greatest_depth(self):
        entries = self.chain(MAX_DEPTH + 2)

        with CaptureQueriesContext(connection) as queries:
            data, _ = self.get_json(
                reverse("graph_neighbors_query"), {"src": entries[0].id, "depth": MAX_DEPTH, "search": "no such entry"}
            )

        self.assertEqual(data["results"], [])
        self.assertLess(max(len(query["sql"]) for query in queries), 20_000)

    def test_first_page_reads_no_deeper_than_it_needs(self):
        src = self.entity("src")
        for i in range(3):
            neighbor = self.entity(f"n{i}")
            self.link(src, neighbor)
            self.link(neighbor, self.entity(f"m{i}"))
        self.refresh_edges()

        _, one_hop = self.get_json(reverse("graph_neighbors_query"), {"src": src.id, "depth": 1, "page_size": 2})
        _, two_hops = self.get_json(reverse("graph_neighbors_query"), {"src": src.id, "depth": 2, "page_size": 2})

        self.assertEqual(one_hop, two_hops)

    def test_inaccessible_skips_the_traversal_for_admins(self):
        entries = self.chain(MAX_DEPTH + 2)
        url = reverse("graph_inaccessible_query")

        one_hop, one_hop_queries = self.get_json(url, {"src": entries[0].id, "depth": 1})
        deepest, deepest_queries = self.get_json(url, {"src": entries[0].id, "depth": MAX_DEPTH})

        self.assertEqual(one_hop, {"inaccessible_ids": []})
        self.assertEqual(deepest, {"inaccessible_ids": []})
        self.assertEqual(one_hop_queries, deepest_queries)
