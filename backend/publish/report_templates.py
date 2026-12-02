"""Report templates: the branding applied to HTML and PDF reports.

A template is branding only (texts, images, fonts and a stylesheet); the layout is always
``templates/report/report.html``. Typography, layout and colors are CSS variables of that
layout, which the stylesheet overrides (see ``STYLESHEET_STARTER``). Files the CSS references
with relative url()s are embedded as data: URIs, so they work in both HTML and PDF reports.

Templates come from three sources:

- ``builtin``: the default ``cradle`` template, configured by the ``REPORT_BRANDING`` setting.
- ``system``: read-only packs, one directory per template under ``REPORT_TEMPLATES_DIRS``, with a
  ``manifest.json`` holding the same keys as ``REPORT_BRANDING`` plus ``name``, ``description`` and
  ``contract_version``. Packs keep proprietary templates out of the repository.
- ``custom``: templates managed by admins in the app, stored in the database.
"""

import base64
import json
import logging
import mimetypes
import re
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path

import tinycss2
from django.conf import settings
from django.db import models
from tinycss2.serializer import serialize_string_value

logger = logging.getLogger(__name__)

BUILTIN_TEMPLATE_ID = "cradle"
# Bumped when the values a template provides change incompatibly; packs declaring another version are skipped.
CONTRACT_VERSION = 1

_PACK_ID_RE = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
_MANIFEST = "manifest.json"

FONT_FAMILY_RE = re.compile(r"[\w -]+")

# Where a new custom template's stylesheet starts: every CSS variable of templates/report/report.html
# with its default, except the font stacks (set from the uploaded fonts). Uncommenting a line
# overrides it, as the stylesheet comes after the default styles.
STYLESHEET_STARTER = """\
/* Uncomment and change any of these; each line shows the default. */
:root {
  /* Colors */
  /* --report-accent: #3d536e; */
  /* --report-accent-dark: #1b2a3a; */
  /* --report-text: #1f2328; */
  /* --report-muted: #6b7280; */
  /* --report-rule: #000000; */
  /* --report-tint: #f3f5f8; */
  /* --report-band: #dde3ea; */
  /* --report-callout: #f0903c; */
  /* --report-code-bg: #ebebeb; */
  /* --report-page-number: var(--report-accent); */
  /* --report-toc: var(--report-accent); */

  /* Typography (the font family comes from the uploaded fonts) */
  /* --report-font-size: 11pt; */
  /* --report-header-size: 11pt; */
  /* --report-weight: 400; */
  /* --report-weight-bold: 700; */
  /* --report-indent: 6mm; */

  /* Layout */
  /* --report-page-margin: 25mm; */

  /* Watermark: fitted into a square of this width, rotated, faded */
  /* --report-watermark-width: 120mm; */
  /* --report-watermark-angle: 0deg; */
  /* --report-watermark-opacity: 0.06; */
}
"""


# Font files are named <Family>-<Style>.<ext>, e.g. Brand-SemiBoldItalic.otf.
FONT_FORMATS = {".otf": "opentype", ".ttf": "truetype", ".woff": "woff", ".woff2": "woff2"}
_FONT_STYLE_WEIGHTS = {
    "thin": 100,
    "extralight": 200,
    "ultralight": 200,
    "light": 300,
    "": 400,
    "regular": 400,
    "book": 400,
    "medium": 500,
    "semibold": 600,
    "demibold": 600,
    "bold": 700,
    "extrabold": 800,
    "ultrabold": 800,
    "black": 900,
    "heavy": 900,
}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}
IMAGE_KINDS = ("logo", "cover_image", "watermark")
# CSS functions whose string arguments are URLs (url("...") is a function; url(...) a URL token).
_URL_FUNCTIONS = {"url", "src", "image-set", "-webkit-image-set"}
# References that are not template files: data: and other schemes, absolute paths, fragments.
_NOT_A_FILE_RE = re.compile(r"[a-z][a-z0-9+.-]*:|/|#", re.I)


class TemplateSource(models.TextChoices):
    """Where a report template is defined."""

    BUILTIN = "builtin", "Built-in"
    SYSTEM = "system", "System"
    CUSTOM = "custom", "Custom"


@dataclass(frozen=True)
class FontFile:
    """How a font file name reads: <Family>-<Style>.<ext>."""

    family: str
    weight: int
    italic: bool
    format: str


def parse_font_filename(filename: str) -> FontFile | None:
    """Family, weight and style of a font file, or None if its name does not follow the convention."""
    path = Path(filename)
    fmt = FONT_FORMATS.get(path.suffix.lower())
    if fmt is None:
        return None
    name, _, style = path.stem.rpartition("-")
    name = name or style
    style = "" if name == style else style.lower()
    italic = style.endswith("italic")
    weight = _FONT_STYLE_WEIGHTS.get(style.removesuffix("italic"))
    if weight is None or not FONT_FAMILY_RE.fullmatch(name):
        return None
    return FontFile(family=name, weight=weight, italic=italic, format=fmt)


def _url_slots(nodes: list) -> Iterator[tuple[list, int, str]]:
    """Every URL in parsed CSS as (containing list, index, URL): url() tokens and the strings of url-like functions.

    Comments and other strings are left out, so ``content: "url(x)"`` is not a URL.
    """
    for index, node in enumerate(nodes):
        if node.type == "url":
            yield nodes, index, node.value.strip()
        elif node.type == "function" and node.lower_name in _URL_FUNCTIONS:
            for arg_index, arg in enumerate(node.arguments):
                if arg.type == "string":
                    yield node.arguments, arg_index, arg.value.strip()
            yield from _url_slots(node.arguments)
        elif children := getattr(node, "content", None) or getattr(node, "arguments", None):
            yield from _url_slots(children)


def _css_urls(css: str) -> list[str]:
    """Every URL the stylesheet references."""
    return [url for _, _, url in _url_slots(tinycss2.parse_component_value_list(css))]


def _rewrite_css_urls(css: str, replace: Callable[[str], str | None]) -> str:
    """Replace each URL for which ``replace`` returns a new one; unchanged CSS is returned as is."""
    nodes = tinycss2.parse_component_value_list(css)
    changed = False
    for container, index, url in list(_url_slots(nodes)):
        new = replace(url)
        if new is None:
            continue
        old = container[index]
        quoted = f'"{serialize_string_value(new)}"'
        token = tinycss2.ast.URLToken if old.type == "url" else tinycss2.ast.StringToken
        container[index] = token(
            old.source_line, old.source_column, new, f"url({quoted})" if old.type == "url" else quoted
        )
        changed = True
    return tinycss2.serialize(nodes) if changed else css


def close_tags_neutralized(css: str) -> str:
    """CSS that cannot end its <style> element early."""
    return re.sub(r"</(style)", r"<\\/\1", css, flags=re.I)


def stylesheet_error(css: str) -> str | None:
    """Why custom CSS cannot be embedded in a <style> element, or None when it can."""
    if re.search(r"</style", css, re.I):
        return "The stylesheet must not contain </style>."
    return None


def content_type(filename: str) -> str:
    """Media type of a file, guessed from its name."""
    return mimetypes.guess_type(filename)[0] or "application/octet-stream"


@dataclass
class Asset:
    """An image or font embedded into reports."""

    filename: str
    data: bytes

    @property
    def content_type(self) -> str:
        return content_type(self.filename)


@dataclass
class TemplateInfo:
    """A report template as listed for selection."""

    id: str
    name: str
    description: str
    source: str


@dataclass
class Branding:
    """Everything a template contributes to a rendered report."""

    id: str
    name: str
    description: str
    source: str
    # Empty shows CRADLE.
    organization: str = ""
    tagline: str = ""
    contact: str = ""
    disclaimer: str = ""
    font_family: str = ""
    stylesheet_css: str = ""
    images: dict[str, Asset] = field(default_factory=dict)
    fonts: list[Asset] = field(default_factory=list)
    # Files the stylesheet references with url(), by the reference as written; embedded when rendering.
    stylesheet_files: dict[str, Asset] = field(default_factory=dict)

    def embedded_stylesheet(self) -> str:
        """The stylesheet with each URL of a template file replaced by a data: URI.

        Other URLs stay as written but load nothing: the report's Content-Security-Policy allows
        only data: URIs in HTML, and the PDF renderer fetches nothing else.
        """

        def embed(url: str) -> str | None:
            asset = self.stylesheet_files.get(url)
            if asset is None:
                return None
            return f"data:{asset.content_type};base64,{base64.b64encode(asset.data).decode()}"

        return _rewrite_css_urls(self.stylesheet_css, embed)

    def copyable_stylesheet(self) -> tuple[str, list[Asset]]:
        """The stylesheet and its files as a custom template stores them.

        Files are named by their base name (made unique), the way uploads are, so an admin can
        replace them; the CSS is rewritten to match and cannot close its <style> element.
        """
        names: dict[str, str] = {}
        files: list[Asset] = []
        for reference, asset in self.stylesheet_files.items():
            stem, dot, ext = Path(reference).name.rpartition(".")
            name, n = Path(reference).name, 1
            while any(f.filename == name for f in files):
                n += 1
                name = f"{stem}-{n}{dot}{ext}" if dot else f"{ext}-{n}"
            names[reference] = name
            files.append(Asset(filename=name, data=asset.data))

        return close_tags_neutralized(_rewrite_css_urls(self.stylesheet_css, names.get)), files


# --- File-based templates (built-in and system packs) ---


def _read_file(path: Path) -> Asset | None:
    try:
        return Asset(filename=path.name, data=path.read_bytes())
    except OSError:
        logger.warning("Skipping unreadable report template file: %s", path)
        return None


def _file_branding(info: TemplateInfo, config: dict, base: Path | None) -> Branding:
    """Branding from a REPORT_BRANDING-shaped dict; paths are relative to ``base`` (and must stay inside it)."""

    def resolve(key: str) -> Path | None:
        value = str(config.get(key) or "")
        if not value:
            return None
        try:
            path = ((base / value) if base else Path(value)).resolve()
        except OSError, ValueError:  # e.g. a NUL character
            logger.warning("Report template %r: %s is not a usable path: %r", info.id, key, value)
            return None
        if base is not None and not path.is_relative_to(base):
            logger.warning("Report template %r: %s points outside the template: %s", info.id, key, value)
            return None
        return path

    branding = Branding(
        id=info.id,
        name=info.name,
        description=info.description,
        source=info.source,
        organization=str(config.get("organization") or ""),
        tagline=str(config.get("tagline") or ""),
        contact=str(config.get("contact") or ""),
        disclaimer=str(config.get("disclaimer") or ""),
        font_family=str(config.get("font_family") or ""),
    )
    for key in (*IMAGE_KINDS, "stylesheet"):
        path = resolve(key)
        if path is None:
            continue
        if not path.is_file():
            logger.warning("Report template %r: %s points to a missing file: %s", info.id, key, path)
            continue
        if key == "stylesheet":
            _load_stylesheet(branding, path, base or path.parent)
        elif asset := _read_file(path):
            branding.images[key] = asset

    font_dir = resolve("font_dir")
    if font_dir is not None:
        if not font_dir.is_dir():
            logger.warning("Report template %r: font_dir is not a directory: %s", info.id, font_dir)
        else:
            # Pack fonts must stay inside the pack; the built-in font_dir is the server's own
            # configuration, where symlinks (e.g. into mounted volumes) are fine.
            branding.fonts = [
                asset
                for path in sorted(font_dir.iterdir())
                if path.suffix.lower() in FONT_FORMATS
                and (base is None or path.resolve().is_relative_to(base))
                and path.is_file()
                and (asset := _read_file(path))
            ]
    return branding


def _load_stylesheet(branding: Branding, path: Path, root: Path) -> None:
    """Read a stylesheet and the files its relative url()s reference inside ``root``."""
    try:
        branding.stylesheet_css = path.read_text()
    except OSError, UnicodeDecodeError:
        logger.warning("Report template %r: unreadable stylesheet: %s", branding.id, path)
        return
    for reference in _css_urls(branding.stylesheet_css):
        if not reference or reference in branding.stylesheet_files or _NOT_A_FILE_RE.match(reference):
            continue
        try:
            target = (path.parent / reference).resolve()
        except OSError, ValueError:  # e.g. a NUL character
            target = None
        if target is None or not target.is_relative_to(root) or not target.is_file():
            logger.warning("Report template %r: stylesheet url() not found in the template: %s", branding.id, reference)
            continue
        if asset := _read_file(target):
            branding.stylesheet_files[reference] = asset


def _builtin_info() -> TemplateInfo:
    return TemplateInfo(
        id=BUILTIN_TEMPLATE_ID,
        name="Cradle",
        description="The default report template.",
        source=TemplateSource.BUILTIN,
    )


def _builtin_branding() -> Branding:
    return _file_branding(_builtin_info(), settings.REPORT_BRANDING, None)


def _load_manifest(directory: Path) -> dict | None:
    try:
        manifest = json.loads((directory / _MANIFEST).read_text())
    except OSError, ValueError:
        logger.warning("Skipping report template with an unreadable %s: %s", _MANIFEST, directory)
        return None
    if not isinstance(manifest, dict):
        logger.warning("Skipping report template whose %s is not an object: %s", _MANIFEST, directory)
        return None
    version = manifest.get("contract_version", CONTRACT_VERSION)
    if version != CONTRACT_VERSION:
        logger.warning(
            "Skipping report template %s: contract_version %r, expected %s.", directory, version, CONTRACT_VERSION
        )
        return None
    return manifest


def _system_packs() -> dict[str, tuple[Path, dict]]:
    """System packs by id (their directory name); the first directory listed wins on duplicate ids."""
    packs: dict[str, tuple[Path, dict]] = {}
    for root in getattr(settings, "REPORT_TEMPLATES_DIRS", []) or []:
        root_path = Path(root).resolve()
        if not root_path.is_dir():
            logger.warning("REPORT_TEMPLATES_DIRS entry is not a directory: %s", root)
            continue
        try:
            entries = sorted(root_path.iterdir())
        except OSError:
            logger.warning("REPORT_TEMPLATES_DIRS entry cannot be read: %s", root)
            continue
        for directory in entries:
            if not (directory / _MANIFEST).is_file():
                continue
            # The ID is the name under the root, even when that entry is a symlink.
            pack_id = directory.name
            directory = directory.resolve()
            if not _PACK_ID_RE.fullmatch(pack_id) or pack_id == BUILTIN_TEMPLATE_ID or pack_id in packs:
                logger.warning("Skipping report template with an unusable or duplicate id: %s", directory)
                continue
            manifest = _load_manifest(directory)
            if manifest is not None:
                packs[pack_id] = (directory, manifest)
    return packs


def _pack_info(pack_id: str, manifest: dict) -> TemplateInfo:
    return TemplateInfo(
        id=pack_id,
        name=str(manifest.get("name") or pack_id),
        description=str(manifest.get("description") or ""),
        source=TemplateSource.SYSTEM,
    )


# --- Templates managed in the app ---


def _custom_templates(template_id: str):
    """Custom templates with this ID (none for built-in and system IDs)."""
    from .models import ReportTemplate  # the models import this module

    try:
        return ReportTemplate.objects.filter(id=uuid.UUID(template_id))
    except ValueError:
        return ReportTemplate.objects.none()


def get_custom_template(template_id: str):
    """The custom template with this ID, or None."""
    return _custom_templates(template_id).first()


def custom_branding(template, *, with_files: bool = True) -> Branding:
    """Branding of a template stored in the database; without ``with_files``, no images or fonts are loaded."""
    branding = Branding(
        id=str(template.id),
        name=template.name,
        description=template.description,
        source=TemplateSource.CUSTOM,
        organization=template.organization,
        tagline=template.tagline,
        contact=template.contact,
        disclaimer=template.disclaimer,
        font_family=template.font_family,
        stylesheet_css=template.stylesheet,
    )
    for asset in template.assets.all() if with_files else ():
        item = Asset(filename=asset.filename, data=bytes(asset.data))
        if asset.kind == "font":
            branding.fonts.append(item)
        elif asset.kind == "image":
            branding.stylesheet_files[asset.filename] = item
        else:
            branding.images[asset.kind] = item
    branding.fonts.sort(key=lambda font: font.filename)
    return branding


# --- Lookup ---


def default_template_id() -> str:
    """The template used when a report does not name one; the built-in one unless an admin chose another."""
    from management.settings import system_settings

    chosen = system_settings.reports.default_template
    return (canonical_template_id(chosen) if chosen else None) or BUILTIN_TEMPLATE_ID


_DEFAULT_SETTING_KEY = "reports.default_template"


def set_default_template(template_id: str) -> None:
    """Make a template the default; the built-in one is the default when none is set."""
    from management.models import Setting

    if template_id == BUILTIN_TEMPLATE_ID:
        clear_default_template()
    else:
        Setting.objects.update_or_create(key=_DEFAULT_SETTING_KEY, defaults={"value": template_id})


def clear_default_template(template_id: str | None = None) -> None:
    """Go back to the built-in default; with ``template_id``, only if that template is the default."""
    from management.models import Setting

    settings_rows = Setting.objects.filter(key=_DEFAULT_SETTING_KEY)
    if template_id is not None:
        settings_rows = settings_rows.filter(value=template_id)
    for setting in settings_rows:  # one by one, so each clears its cache
        setting.delete()


def canonical_template_id(template_id: str) -> str | None:
    """The ID as templates are listed (custom IDs as lowercase UUIDs), or None when no template has it."""
    if template_id == BUILTIN_TEMPLATE_ID or template_id in _system_packs():
        return template_id
    custom_id = _custom_templates(template_id).values_list("id", flat=True).first()
    return str(custom_id) if custom_id else None


def template_exists(template_id: str) -> bool:
    """Whether a template with this ID exists in any source."""
    return canonical_template_id(template_id) is not None


def list_templates() -> list[TemplateInfo]:
    """Every template: built-in first, then system packs, then custom ones, each by name."""
    from .models import ReportTemplate

    packs = sorted((_pack_info(i, m) for i, (_, m) in _system_packs().items()), key=lambda t: t.name.lower())
    custom = [
        TemplateInfo(id=str(t.id), name=t.name, description=t.description, source=TemplateSource.CUSTOM)
        for t in ReportTemplate.objects.order_by("name")
    ]
    return [_builtin_info(), *packs, *custom]


def get_branding(template_id: str | None, *, fallback: bool = True) -> Branding | None:
    """Branding of a template. A missing one falls back to the default template, or is None without ``fallback``."""
    if template_id == BUILTIN_TEMPLATE_ID:
        return _builtin_branding()
    if template_id:
        packs = _system_packs()
        if template_id in packs:
            directory, manifest = packs[template_id]
            return _file_branding(_pack_info(template_id, manifest), manifest, directory)
        if (template := get_custom_template(template_id)) is not None:
            return custom_branding(template)
    if not fallback:
        return None
    if template_id:
        logger.warning("Report template %r no longer exists; using the default.", template_id)
    return get_branding(default_template_id(), fallback=False) or _builtin_branding()
