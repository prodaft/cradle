"""Tests for notes.markdown.to_markdown: re-linking and anonymizing change entry links and keep the rest of the note."""

import mistune
from django.test import SimpleTestCase

from entries.models import EntryClass

from ..markdown.to_markdown import Anonymizer, anonymize_markdown, remap_links

# Notes a re-link must give back exactly as they were written.
KEPT_AS_WRITTEN = {
    "blank lines after a heading": "# Title\n\n\nbody",
    "headings in a row": "# A\n\n## B\n\n\n### C\n\ntext",
    "fenced code": "```python\nx = 1\n\ny = 2\n```\n\n\nafter",
    "block quote": "> first\n> \n> second\n\nafter",
    "html block": "<div>x</div>\n\n\nafter",
    "loose list": "- a\n\n- b\n\nafter",
    "soft line break": "first line\nsecond line",
    "escaped link": "Literal \\[x\\](http://a) text.",
    "escaped markers": "\\# not a heading\n\n\\*not em\\* and \\~\\~not struck\\~\\~",
    "file image and link": "![shot\\]1.png][4cdc67a1-4f9e-4a51-9f3c-0d8a2e6c5b11] and [`x` <y> & z.txt][9f3c0d8a]",
}

# Notes a re-link may rewrite in an equivalent form, once.
REWRITTEN_ONCE = {
    "setext heading": "Title\n=====\n\ntext",
    "dashed rule": "a\n\n---\n\nb",
    "list item with two paragraphs": "- first\n\n  second\n- next",
    "backslash line break": "line\\\nbreak",
    "heading without a blank line after it": "# Title\nbody",
}


def relink(md: str) -> str:
    """Re-link with nothing renamed, so any change comes from the round-trip."""
    return remap_links(md, {}, {})


class RemapLinksTest(SimpleTestCase):
    def test_relink_keeps_the_note_as_written(self):
        for name, md in KEPT_AS_WRITTEN.items():
            with self.subTest(name):
                self.assertEqual(relink(md), md)

    def test_relink_rewrites_a_note_once_and_keeps_what_it_renders(self):
        for name, md in REWRITTEN_ONCE.items():
            with self.subTest(name):
                once = relink(md)
                self.assertEqual(relink(once), once)
                self.assertEqual(mistune.html(once), mistune.html(md))

    def test_renamed_entry_class_changes_only_its_links(self):
        md = "# Title\n\n\nSee [[ip:1.1.1.1|gw]] and ~[[ip:2.2.2.2]].\n\n- [[case:PTI-1]]"

        result = remap_links(md, {"ip": "ipv4"}, {})

        self.assertEqual(result, "# Title\n\n\nSee [[ipv4:1.1.1.1|gw]] and ~[[ipv4:2.2.2.2]].\n\n- [[case:PTI-1]]")

    def test_deleted_entry_leaves_its_name_as_text(self):
        md = "# Title\n\n\nSee [[ip:1.1.1.1]] and [[ip:2.2.2.2]]."

        result = remap_links(md, {}, {("ip", "1.1.1.1"): None})

        self.assertEqual(result, "# Title\n\n\nSee 1.1.1.1 and [[ip:2.2.2.2]].")


class AnonymizeMarkdownTest(SimpleTestCase):
    def test_anonymize_replaces_links_and_keeps_the_rest(self):
        md = "# Title\n\n\nSee [[ip:1.1.1.1|gw]].\n\n\\[x\\](http://a)\n\n- a\n\n- b"
        entry_classes = {"ip": EntryClass(subtype="ip", options="203.0.113.7")}

        result = anonymize_markdown(md, entry_classes, Anonymizer())

        self.assertEqual(result, "# Title\n\n\nSee [[ip:203.0.113.7]].\n\n\\[x\\](http://a)\n\n- a\n\n- b")
