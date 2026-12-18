"""Convert markdown with entry links; supports remapping and anonymization."""

import random
import re
from typing import TYPE_CHECKING, Any, Dict, Tuple

import exrex
import mistune
import yaml
from mistune.block_parser import BlockParser
from mistune.core import BlockState, InlineState
from mistune.inline_parser import InlineParser
from mistune.plugins.table import table
from mistune.renderers.markdown import MarkdownRenderer as BaseMarkdownRenderer

from .utils import entry_link_plugin, footnote_plugin, load_frontmatter, split_frontmatter

if TYPE_CHECKING:
    from entries.models import EntryClass

# exrex 0.12.0 generates nothing for \S and \D; 0.13.0 adds these entries, so drop this once on 0.13.
for _category, _pattern in ((exrex.sre_parse.CATEGORY_NOT_SPACE, r"\S"), (exrex.sre_parse.CATEGORY_NOT_DIGIT, r"\D")):
    exrex.CATEGORIES.setdefault(_category, [chr(c) for c in range(256) if re.match(_pattern, chr(c))])


class BlankLinePreservingBlockParser(BlockParser):
    """Block parser that keeps each run of blank lines, so a markdown round-trip can write them back."""

    def parse_blank_line(self, m: re.Match[str], state: BlockState) -> int:
        """Store the blank lines as they were written."""
        state.append_token({"type": "blank_line", "content": m.group(0)})
        return m.end()


def _sample(pattern: str) -> str:
    """A random string matching ``pattern``, each repeat at most 15 longer than its minimum."""
    return exrex.getone(pattern, limit=16)


class Anonymizer:
    """Maps entry link values to anonymized replacements for reports."""

    def __init__(self):
        self.value_map = {}

    def anonymize(self, entry_class: "EntryClass", orig_value: str) -> str:
        """Generate anonymized value based on entry class rules."""
        key = (entry_class.subtype, orig_value)
        if key in self.value_map:
            return self.value_map[key]

        if entry_class.options:
            options = [opt.strip() for opt in entry_class.options.split("\n") if opt.strip()]
            if options:
                value = random.choice(options)
            else:
                value = _sample(r"\w{16}")
        elif entry_class.prefix:
            value = f"{entry_class.prefix}{random.randint(1, 1000)}"

        elif entry_class.generative_regex:
            value = _sample(entry_class.generative_regex)

        elif entry_class.regex:
            value = _sample(entry_class.regex)

        else:
            value = _sample(r"\w{16}")  # TODO: Pick random word instead

        self.value_map[key] = value
        return value


class MarkdownRenderer(BaseMarkdownRenderer):
    """A renderer for converting Markdown to markdown, with changes."""

    NAME = "markdown"

    def __init__(
        self,
        entryclass_remap: Dict[str, str | None] | None = None,
        entry_remap: Dict[Tuple[str, str], str | None] | None = None,
    ) -> None:
        self.entryclass_remap = entryclass_remap or {}
        self.entry_remap = entry_remap or {}
        super().__init__()

    def entry_link(self, token: Dict[str, Any], state: BlockState) -> str:
        orig_key, value, alias, date, time, hidden = (
            token["attrs"].get("key"),
            token["attrs"].get("value"),
            token["attrs"].get("alias"),
            token["attrs"].get("date"),
            token["attrs"].get("time"),
            token["attrs"].get("hidden", False),
        )

        date_suffix = ""
        if date:
            date_suffix = date.strftime("%d-%m-%Y")
            if time:
                date_suffix = f"{time.strftime('%H:%M')} {date_suffix}"
            date_suffix = f" ({date_suffix})"

        key = self.entryclass_remap.get(orig_key, orig_key)

        if (orig_key, value) in self.entry_remap:
            remapped = self.entry_remap[(orig_key, value)]
            if remapped is None:
                return ("~" if hidden else "") + value + date_suffix
            value = remapped

        prefix = "~" if hidden else ""
        if key is None:
            return prefix + (f"{value} ({alias})" + date_suffix if alias else value + date_suffix)

        link = f"[[{key}:{value}|{alias}]]" if alias else f"[[{key}:{value}]]"
        return prefix + link + date_suffix

    def escape(self, token: Dict[str, Any], state: BlockState) -> str:
        return token["raw"]

    def block_html(self, token: Dict[str, Any], state: BlockState) -> str:
        return token["raw"].rstrip("\n") + "\n\n"

    def blank_line(self, token: Dict[str, Any], state: BlockState) -> str:
        return token.get("content", "").partition("\n")[2]

    def footnote_ref(self, token: Dict[str, Any], state: BlockState) -> str:
        return self._render_footnote_ref(token, "")

    def img_footnote_ref(self, token: Dict[str, Any], state: BlockState) -> str:
        return self._render_footnote_ref(token, "!")

    def _render_footnote_ref(self, token: Dict[str, Any], prefix: str) -> str:
        key = token["attrs"]["key"]
        value = token["attrs"]["value"]
        return f"{prefix}[{value}][{key}]"

    def table(self, token: Dict[str, Any], state: BlockState) -> str:
        return self.render_children(token, state)

    def table_head(self, token: Dict[str, Any], state: BlockState) -> str:
        text = self.render_children(token, state) + "|\n"
        for _ in range(len(token["children"])):
            text += "|---"
        text += "|\n"
        return text

    def table_body(self, token: Dict[str, Any], state: BlockState) -> str:
        return self.render_children(token, state)

    def table_row(self, token: Dict[str, Any], state: BlockState) -> str:
        text = self.render_children(token, state) + "|\n"
        return text

    def table_cell(self, token: Dict[str, Any], state: BlockState) -> str:
        return "| " + self.render_children(token, state).replace("|", "\\|") + " "


class AnonymizedMarkdownRenderer(MarkdownRenderer):
    """A renderer for creating anonymized Markdown with randomized entry links."""

    def __init__(self, entry_classes: Dict[str, "EntryClass"], anonymizer: Anonymizer):
        super().__init__()
        self.entry_classes = entry_classes
        self.anonymizer = anonymizer

    def entry_link(self, token: Dict[str, Any], state: BlockState) -> str:
        """Render anonymized entry links."""
        key = token["attrs"].get("key", "")
        value = token["attrs"].get("value", "")
        hidden = token["attrs"].get("hidden", False)
        eclass = self.entry_classes.get(key)
        if eclass is None:
            ks = str(key)
            label = (ks.replace("_", " ").strip() or ks) if key else "Unknown"
            raise ValueError(f'The entry class "{label}" could not be found.')

        anonymized_value = self.anonymizer.anonymize(eclass, value)
        prefix = "~" if hidden else ""
        return f"{prefix}[[{key}:{anonymized_value}]]"


def _parse_escape(inline: InlineParser, m: re.Match[str], state: InlineState) -> int:
    """Keep backslash escapes as their own tokens (mistune turns them into plain text), so they can be written back."""
    state.append_token({"type": "escape", "raw": m.group(0)})
    return m.end()


def _parse_reference(inline: InlineParser, m: re.Match[str], state: InlineState) -> int:
    """Keep a "[name][key]" or "![name][key]" (a file the UI links) as a reference, so it is written back as it was.

    The footnote plugin turns references it can't resolve into text, which the renderer would escape.
    """
    rule = m.lastgroup
    attrs = {"key": m.group(f"{rule}_key"), "value": m.group(f"{rule}_value")}
    state.append_token({"type": f"{rule}_ref", "attrs": attrs})
    return m.end()


def _create_markdown(renderer: BaseMarkdownRenderer) -> mistune.Markdown:
    """Create a mistune Markdown instance that parses entry links and keeps blank lines, escapes and file references."""
    md = mistune.create_markdown(
        renderer=renderer,
        plugins=[table, entry_link_plugin, footnote_plugin],
    )
    md.block = BlankLinePreservingBlockParser()
    md.inline.register("escape", None, _parse_escape)
    for rule in ("footnote", "img_footnote"):
        md.inline.register(rule, None, _parse_reference)
    return md


# The top-level "entries" key of the frontmatter.
_ENTRIES_KEY = re.compile(r"""^(?:entries|"entries"|'entries')[ \t]*:(?=\s|$)""", re.MULTILINE)
# The blank lines between the frontmatter and the body.
_BLANK_LINES = re.compile(r"(?:[ \t\r]*\n)*")
# Strings the UI's YAML 1.2 parser reads as numbers; PyYAML, which follows YAML 1.1, leaves some unquoted (1e3, 0o17).
_YAML12_NUMBER = re.compile(
    r"0o[0-7]+|0x[0-9a-fA-F]+|[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)"
)


class _FrontmatterDumper(yaml.SafeDumper):
    """YAML dumper that also quotes the strings YAML 1.2 would read as numbers."""

    def represent_str(self, data: str) -> yaml.ScalarNode:
        if _YAML12_NUMBER.fullmatch(data):
            return self.represent_scalar("tag:yaml.org,2002:str", data, style="'")
        return super().represent_str(data)


_FrontmatterDumper.add_representer(str, _FrontmatterDumper.represent_str)


def _is_text(value: Any) -> bool:
    """Whether one entry class's frontmatter value is all text: no value, a name, names, or names with dates."""
    if isinstance(value, list):
        return all(isinstance(name, str) for name in value)
    if isinstance(value, dict):
        return all(isinstance(name, str) and isinstance(date, str) for name, date in value.items())
    return value is None or isinstance(value, str)


def _remap_entry_names(subtype: str, value: Any, entry_remap: Dict[Tuple[str, str], str | None]) -> Any:
    """Rename or drop the names in one entry class's frontmatter value: a name, a list of names, or names with dates."""

    def remap(name: str | None) -> str | None:
        return entry_remap.get((subtype, name), name)

    if isinstance(value, list):
        return [name for name in map(remap, value) if name is not None]
    if isinstance(value, dict):
        return {new: date for name, date in value.items() if (new := remap(name)) is not None}
    return remap(value)


def _remap_frontmatter(
    text: str,
    entryclass_remap: Dict[str, str | None],
    entry_remap: Dict[Tuple[str, str], str | None],
) -> str:
    """Remap the frontmatter's entries like the links in the body; the rest of the YAML stays as written.

    Only the "entries" block is rewritten, and only when it changes. A renamed entry class whose new name is already a
    key there keeps its old name, so nothing merges silently: the editor marks it as an unknown entry class.
    """
    metadata = load_frontmatter(text)
    entries = metadata.get("entries")
    if not isinstance(entries, dict) or not all(
        isinstance(key, str) and _is_text(value) for key, value in entries.items()
    ):
        return text

    remapped = {}
    for subtype, value in entries.items():
        new_subtype = entryclass_remap.get(subtype, subtype)
        if new_subtype is None:
            continue
        if new_subtype != subtype and (new_subtype in entries or new_subtype in remapped):
            new_subtype = subtype
        new_value = _remap_entry_names(subtype, value, entry_remap)
        if value and not new_value:
            continue
        remapped[new_subtype] = new_value

    key = _ENTRIES_KEY.search(text)
    if remapped == entries or key is None:
        return text

    start = end = block_end = key.start()
    for i, line in enumerate(text[start:].splitlines(keepends=True)):
        content = line.strip()
        if i and content and line[0] not in " \t" and not content.startswith("#"):
            break
        end += len(line)
        if content and not content.startswith("#"):
            block_end = end

    block = yaml.dump(
        {"entries": remapped}, Dumper=_FrontmatterDumper, sort_keys=False, allow_unicode=True, width=float("inf")
    )
    rewritten = text[:start] + block + text[block_end:]
    return rewritten if load_frontmatter(rewritten) == {**metadata, "entries": remapped} else text


def anonymize_markdown(
    md: str,
    entry_classes: Dict[str, "EntryClass"],
    anonymizer: Anonymizer,
) -> str:
    """Create anonymized markdown by replacing entry links with randomized values.

    The frontmatter is left out: it holds the note's title and its entries as written.
    """
    renderer = AnonymizedMarkdownRenderer(entry_classes, anonymizer)
    return _create_markdown(renderer)(split_frontmatter(md).body).strip()


def remap_links(
    md: str,
    entryclass_remap: Dict[str, str | None],
    entry_remap: Dict[Tuple[str, str], str | None],
) -> str:
    """Remap entry links, and the frontmatter's entries, by entry class and entry; returns the updated markdown."""
    renderer = MarkdownRenderer(entryclass_remap=entryclass_remap, entry_remap=entry_remap)
    note = split_frontmatter(md)
    frontmatter = note.opening + _remap_frontmatter(note.frontmatter, entryclass_remap, entry_remap) + note.closing
    blank_lines = _BLANK_LINES.match(note.body).group()
    return (frontmatter + blank_lines + _create_markdown(renderer)(note.body).strip()).strip()
