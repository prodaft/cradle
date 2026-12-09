"""Tests for reading frontmatter: only a note that starts with a "---" line has it, as in the UI's preview."""

from django.test import SimpleTestCase

from ..markdown.to_html import markdown_to_html
from ..markdown.to_links import build_reference_tree
from ..markdown.to_metadata import infer_metadata
from ..markdown.utils import split_frontmatter

TWO_RULES = "# Title\n\nIntro [[ip:1.1.1.1]]\n\n---\n\nMiddle [[ip:2.2.2.2]]\n\n---\n\nEnd [[ip:3.3.3.3]]"


def linked(md: str) -> set[str]:
    """Return the "class:name" of every entry the note links."""
    links = set()

    def walk(node):
        links.update(f"{link.key}:{link.value}" for link in node.links)
        for child in node.children:
            walk(child)

    walk(build_reference_tree(md))
    return links


def to_html(md: str) -> str:
    """Render a note that has no files."""
    return markdown_to_html(md, {}, lambda bucket, path: None)


class SplitFrontmatterTest(SimpleTestCase):
    def test_frontmatter_opens_the_note(self):
        cases = {
            "frontmatter": ("---\ntitle: T\n---\nbody", ("---\n", "title: T\n", "---\n", "body")),
            "crlf and bom": (
                "\ufeff---\r\ntitle: T\r\n---\r\nbody",
                ("\ufeff---\r\n", "title: T\r\n", "---\r\n", "body"),
            ),
            "unclosed": ("---\ntitle: T\nbody", ("---\n", "title: T\nbody", "", "")),
            "four dashes do not close it": ("---\ntitle: T\n----\nbody", ("---\n", "title: T\n----\nbody", "", "")),
            "rules further down": (TWO_RULES, ("", "", "", TWO_RULES)),
            "blank line first": ("\n---\ntitle: T\n---\nbody", ("", "", "", "\n---\ntitle: T\n---\nbody")),
        }
        for name, (md, parts) in cases.items():
            with self.subTest(name):
                self.assertEqual(tuple(split_frontmatter(md)), parts)


class FrontmatterReadersTest(SimpleTestCase):
    def test_rules_further_down_are_not_frontmatter(self):
        offset, metadata = infer_metadata(TWO_RULES)

        self.assertEqual(linked(TWO_RULES), {"ip:1.1.1.1", "ip:2.2.2.2", "ip:3.3.3.3"})
        self.assertIn("Intro", to_html(TWO_RULES))
        self.assertEqual(metadata["title"], "Title")
        self.assertEqual(offset, 0)

    def test_frontmatter_gives_entries_and_metadata_but_no_content(self):
        md = "---\ntitle: From frontmatter\nentries:\n  ip: [1.1.1.1]\n---\n\n# Heading\n\nBody [[ip:2.2.2.2]]."

        offset, metadata = infer_metadata(md)

        self.assertEqual(linked(md), {"ip:1.1.1.1", "ip:2.2.2.2"})
        self.assertNotIn("From frontmatter", to_html(md))
        self.assertEqual(metadata["title"], "From frontmatter")
        self.assertEqual(md[offset:], "# Heading\n\nBody [[ip:2.2.2.2]].")

    def test_frontmatter_that_is_invalid_or_not_a_mapping_gives_no_metadata(self):
        for frontmatter in ("just text", "- a list", "title: [unclosed"):
            md = f"---\n{frontmatter}\n---\n# Heading\n\nBody [[ip:1.1.1.1]]."
            with self.subTest(frontmatter):
                _, metadata = infer_metadata(md)

                self.assertEqual(linked(md), {"ip:1.1.1.1"})
                self.assertEqual(metadata, {"title": "Heading", "description": "Body [[ip:1.1.1.1]]."})

    def test_frontmatter_with_aliases_or_deep_nesting_gives_no_metadata(self):
        nested = ["l0: &l0 [aaaaaaaaaa]"] + [f"l{i}: &l{i} [{', '.join([f'*l{i - 1}'] * 10)}]" for i in range(1, 8)]
        cases = {
            "alias": "base: &b From alias\ntitle: *b",
            "nested aliases": "\n".join([*nested, "title: *l7"]),
            "deep nesting": "title: T\ndeep: " + "[" * 5000 + "]" * 5000,
        }
        for name, frontmatter in cases.items():
            md = f"---\n{frontmatter}\n---\n# Heading\n\nBody [[ip:1.1.1.1]]."
            with self.subTest(name):
                _, metadata = infer_metadata(md)

                self.assertEqual(linked(md), {"ip:1.1.1.1"})
                self.assertEqual(metadata, {"title": "Heading", "description": "Body [[ip:1.1.1.1]]."})

    def test_frontmatter_nested_99_levels_deep_loads(self):
        md = "---\ntitle: T\ndeep: " + "[" * 98 + "]" * 98 + "\n---\nBody [[ip:1.1.1.1]]."
        self.assertEqual(infer_metadata(md)[1]["title"], "T")

    def test_content_offset_is_not_moved_by_trailing_whitespace(self):
        for md in ("Body text\n", "---\ntitle: T\n---\nBody text\n\n\n"):
            with self.subTest(md):
                offset, _ = infer_metadata(md)
                self.assertTrue(md[offset:].startswith("Body text"))
