"""Markdown utilities: frontmatter, entry dates, image embedding, plugins."""

import base64
import datetime
import mimetypes
import re
from io import BytesIO
from typing import Any, Match, NamedTuple

import yaml
from django.utils.timezone import make_aware
from mistune import InlineParser, Markdown
from mistune.core import InlineState

from ..exceptions import InvalidDateFormatException
from .constants import ENTRY_LINK_REGEX, INLINE_FOOTNOTE, INLINE_FOOTNOTE_IMG


def parse_entry_date(v: str) -> datetime.datetime:
    """Parse date string (HH:MM dd-mm-yyyy or dd-mm-yyyy). Raises InvalidDateFormatException on invalid format."""
    if ":" in v and " " in v:
        time_part, _ = v.split(" ", 1)
        if ":" in time_part:
            try:
                return make_aware(datetime.datetime.strptime(v, "%H:%M %d-%m-%Y"))
            except ValueError:
                raise InvalidDateFormatException("")
    try:
        return make_aware(datetime.datetime.strptime(v, "%d-%m-%Y"))
    except ValueError:
        raise InvalidDateFormatException("")


def embed_image_as_data_url(img: BytesIO, path: str) -> str:
    """Encode image bytes as a data URL. Uses mimetypes for MIME detection."""
    data = img.read()
    img.close()
    mime, _ = mimetypes.guess_type(path)
    if not mime or not mime.startswith("image/"):
        mime = "image/png"
    return f"data:{mime};base64,{base64.b64encode(data).decode('utf-8')}"


_FRONTMATTER_OPEN = re.compile(r"\ufeff?---\r?\n")
_FRONTMATTER_CLOSE = re.compile(r"^---\r?$\n?", re.MULTILINE)


class SplitNote(NamedTuple):
    """A note split into its frontmatter and body; the parts join back into the note."""

    opening: str  # the first "---" line, or "" when the note has no frontmatter
    frontmatter: str  # the YAML between the "---" lines
    closing: str  # the closing "---" line, or "" when there is none
    body: str


def split_frontmatter(md: str) -> SplitNote:
    """Split off YAML frontmatter the way the UI's preview does.

    It opens with a "---" line at the very start of the note and closes at the next "---" line; left open, it runs to
    the end of the note. A "---" line anywhere else is a horizontal rule.
    """
    opening = _FRONTMATTER_OPEN.match(md)
    if opening is None:
        return SplitNote("", "", "", md)
    closing = _FRONTMATTER_CLOSE.search(md, opening.end())
    if closing is None:
        return SplitNote(opening.group(), md[opening.end() :], "", "")
    return SplitNote(opening.group(), md[opening.end() : closing.start()], closing.group(), md[closing.end() :])


class _FrontmatterLoader(yaml.SafeLoader):
    """SafeLoader that refuses aliases (``*name``) and nesting deeper than 100 levels, js-yaml's default limit.

    Each alias stands for a copy of its anchor's value, so a few hundred bytes of nested aliases expand to gigabytes
    once the metadata is turned into text or JSON; deep nesting would exhaust the recursion limit.
    """

    MAX_DEPTH = 100
    depth = 0

    def compose_node(self, parent, index):
        if self.check_event(yaml.AliasEvent):
            raise yaml.composer.ComposerError(None, None, "aliases are not allowed", self.peek_event().start_mark)
        if self.depth >= self.MAX_DEPTH:
            raise yaml.composer.ComposerError(None, None, "nesting is too deep", self.peek_event().start_mark)
        self.depth += 1
        try:
            return super().compose_node(parent, index)
        finally:
            self.depth -= 1


def load_frontmatter(text: str) -> dict[str, Any]:
    """Load frontmatter YAML; YAML that is invalid, has aliases, nests too deep or is not a mapping gives no metadata."""
    try:
        metadata = yaml.load(text, Loader=_FrontmatterLoader)
    except yaml.YAMLError:
        return {}
    return metadata if isinstance(metadata, dict) else {}


def parse_frontmatter(md: str) -> tuple[dict[str, Any], str]:
    """Return a note's frontmatter metadata and its body."""
    note = split_frontmatter(md)
    return load_frontmatter(note.frontmatter), note.body


def parse_entry_link(inline: InlineParser, m: Match[str], state: InlineState) -> int:
    """Parse an entry link of the form [[type:value|alias]] (HH:MM dd-mm-yyyy)."""
    time = m.group("el_time").strip() if m.group("el_time") else None
    date = m.group("el_date") if m.group("el_date") else None

    try:
        state.append_token(
            {
                "type": "entry_link",
                "attrs": {
                    "key": m.group("el_type").strip(),
                    "value": m.group("el_value").strip(),
                    "hidden": bool(m.group("el_hidden")),
                    "alias": m.group("el_alias").strip() if m.group("el_alias") else None,
                    "time": (make_aware(datetime.datetime.strptime(time, "%H:%M")) if time else None),
                    "date": (make_aware(datetime.datetime.strptime(date, "%d-%m-%Y")) if date else None),
                },
            }
        )
    except ValueError:
        raise InvalidDateFormatException("")
    return m.end()


def _parse_footnote_ref(
    m: Match[str],
    state: InlineState,
    token_type: str,
    key_group: str,
    value_group: str,
) -> int:
    """Parse footnote reference [text][key] or ![text][key]; fallback to plain text if ref missing."""
    key = m.group(key_group)
    value = m.group(value_group)
    ref = state.env.get("ref_footnotes")

    if ref and key in ref:
        state.append_token({"type": token_type, "raw": key, "attrs": {"key": key, "value": value, "ref": ref[key]}})
    else:
        state.append_token({"type": "text", "raw": m.group(0)})

    return m.end()


def parse_footnote(inline: InlineParser, m: Match[str], state: InlineState) -> int:
    """Parse a footnote reference of the form [text][key]."""
    return _parse_footnote_ref(m, state, "footnote_ref", "footnote_key", "footnote_value")


def parse_img_footnote(inline: InlineParser, m: Match[str], state: InlineState) -> int:
    """Parse an image footnote reference of the form ![text][key]."""
    return _parse_footnote_ref(m, state, "img_footnote_ref", "img_footnote_key", "img_footnote_value")


def entry_link_plugin(md: Markdown) -> None:
    """Plugin to enable entry link parsing."""
    md.inline.register("entry_link", ENTRY_LINK_REGEX, parse_entry_link, before="link")


def footnote_plugin(md: Markdown) -> None:
    """Plugin to enable footnote parsing ([text][key] and ![text][key])."""
    md.inline.register("footnote", INLINE_FOOTNOTE, parse_footnote, before="link")
    md.inline.register("img_footnote", INLINE_FOOTNOTE_IMG, parse_img_footnote, before="link")
