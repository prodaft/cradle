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

    def test_renamed_entry_class_is_renamed_in_the_frontmatter(self):
        md = (
            "---\n# kept\nentries:\n  ip:\n    - 1.1.1.1\n  case: PTI-1\n\n# kept\ntitle: Report\n---\n\n[[ip:2.2.2.2]]"
        )

        result = remap_links(md, {"ip": "ipv4"}, {})

        self.assertEqual(
            result,
            "---\n# kept\nentries:\n  ipv4:\n  - 1.1.1.1\n  case: PTI-1\n\n# kept\ntitle: Report\n---\n\n[[ipv4:2.2.2.2]]",
        )
        self.assertEqual(relink(result), result)

    def test_deleted_entries_leave_the_frontmatter(self):
        md = "---\nentries:\n  ip: [1.1.1.1, 2.2.2.2]\n  case:\n    PTI-1: 01-02-2024\n---\nbody"
        cases = {
            "entry": (
                {},
                {("ip", "1.1.1.1"): None},
                "---\nentries:\n  ip:\n  - 2.2.2.2\n  case:\n    PTI-1: 01-02-2024\n---\nbody",
            ),
            "dated entry": ({}, {("case", "PTI-1"): None}, "---\nentries:\n  ip:\n  - 1.1.1.1\n  - 2.2.2.2\n---\nbody"),
            "entry class": ({"ip": None}, {}, "---\nentries:\n  case:\n    PTI-1: 01-02-2024\n---\nbody"),
        }
        for name, (entryclass_remap, entry_remap, expected) in cases.items():
            with self.subTest(name):
                self.assertEqual(remap_links(md, entryclass_remap, entry_remap), expected)

    def test_entry_class_without_a_value_stays_when_the_block_is_rewritten(self):
        md = "---\nentries:\n  ip: 1.1.1.1\n  case:\n---\nbody"

        result = remap_links(md, {"ip": "ipv4"}, {})

        self.assertEqual(result, "---\nentries:\n  ipv4: 1.1.1.1\n  case: null\n---\nbody")

    def test_frontmatter_without_the_renamed_entries_is_kept_as_written(self):
        md = "---\nentries:\n    case:   PTI-1   # spacing kept\n---\nbody [[ip:1.1.1.1]]"

        result = remap_links(md, {"ip": "ipv4"}, {})

        self.assertEqual(result, "---\nentries:\n    case:   PTI-1   # spacing kept\n---\nbody [[ipv4:1.1.1.1]]")

    def test_frontmatter_the_rename_cannot_apply_safely_is_kept_as_written(self):
        cases = {
            "new name already a key": "---\nentries:\n  ip: a\n  ipv4: b\n---\nbody",
            "anchor used further down": "---\nentries: &e\n  ip: a\ncopy: *e\n---\nbody",
            "flow mapping": "---\n{entries: {ip: a}}\n---\nbody",
        }
        for name, md in cases.items():
            with self.subTest(name):
                self.assertEqual(remap_links(md, {"ip": "ipv4"}, {}), md)

    def test_frontmatter_with_entries_yaml_does_not_read_as_text_is_kept_as_written(self):
        # Unquoted, YAML reads NO as false, 12:30 as 750 and 2024-01-02T10:00:00Z as a time; rewritten, they change.
        cases = {
            "names": "  country: [NO, 12:30]",
            "a name": "  country: NO",
            "a dated name": "  case:\n    NO: 01-02-2024",
            "a date": "  case:\n    PTI-1: 2024-01-02T10:00:00Z",
            "an entry class": "  on: b",
        }
        for name, entries in cases.items():
            md = f"---\nentries:\n  ip: a\n{entries}\n---\nbody"
            with self.subTest(name):
                self.assertEqual(remap_links(md, {"ip": "ipv4"}, {}), md)

    def test_names_the_ui_would_read_as_numbers_stay_quoted(self):
        md = "---\nentries:\n  ip: ['1e3', '0o17', '443']\n---\nbody"

        result = remap_links(md, {"ip": "ipv4"}, {})

        self.assertEqual(result, "---\nentries:\n  ipv4:\n  - '1e3'\n  - '0o17'\n  - '443'\n---\nbody")


class AnonymizeMarkdownTest(SimpleTestCase):
    def test_anonymize_replaces_links_and_keeps_the_rest(self):
        md = "# Title\n\n\nSee [[ip:1.1.1.1|gw]].\n\n\\[x\\](http://a)\n\n- a\n\n- b"
        entry_classes = {"ip": EntryClass(subtype="ip", options="203.0.113.7")}

        result = anonymize_markdown(md, entry_classes, Anonymizer())

        self.assertEqual(result, "# Title\n\n\nSee [[ip:203.0.113.7]].\n\n\\[x\\](http://a)\n\n- a\n\n- b")

    def test_anonymize_leaves_out_the_frontmatter(self):
        md = "---\ntitle: Secret op\nentries:\n  ip: 198.51.100.23\n---\n\nSee [[ip:1.1.1.1]]."
        entry_classes = {"ip": EntryClass(subtype="ip", options="203.0.113.7")}

        result = anonymize_markdown(md, entry_classes, Anonymizer())

        self.assertEqual(result, "See [[ip:203.0.113.7]].")

    def test_anonymized_values_match_the_entry_class_pattern(self):
        cases = {
            "generative regex": (EntryClass(subtype="email", generative_regex=r"\S+@\D{3}\.com"), r"\S+@\D{3}\.com"),
            "regex": (EntryClass(subtype="sha1", regex=r"[a-f0-9]{40}"), r"[a-f0-9]{40}"),
            "neither": (EntryClass(subtype="alias"), r"\w{16}"),
        }
        anonymizer = Anonymizer()
        for name, (entry_class, pattern) in cases.items():
            with self.subTest(name):
                for i in range(50):
                    self.assertRegex(anonymizer.anonymize(entry_class, f"value {i}"), f"^(?:{pattern})$")
