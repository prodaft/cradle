"""Tests for report templates: the registry, the management API and rendering with a template."""

import json
import re
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse

from notes.models import Note
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..models import DownloadStrategies, PublishedReport, ReportTemplate, ReportTemplateAsset
from ..report_templates import (
    BUILTIN_TEMPLATE_ID,
    STYLESHEET_STARTER,
    default_template_id,
    get_branding,
    list_templates,
)
from ..strategies.html import HTMLPublish
from ..strategies.pdf import PDFPublish

_SVG = b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'


def _write_pack(root: Path, pack_id: str, manifest: dict, files: dict[str, bytes] | None = None) -> Path:
    directory = root / pack_id
    directory.mkdir()
    (directory / "manifest.json").write_text(json.dumps(manifest))
    for name, data in (files or {}).items():
        (directory / name).parent.mkdir(parents=True, exist_ok=True)
        (directory / name).write_bytes(data)
    return directory


class ReportTemplateTestCase(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.admin = CradleUser.objects.create_user(
            username="admin",
            password="admin",
            email="admin@example.com",
            is_active=True,
            email_confirmed=True,
            role=UserRoles.ADMIN,
        )
        self.user = CradleUser.objects.create_user(
            username="user", password="user", email="user@example.com", is_active=True, email_confirmed=True
        )
        self.admin_headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.admin)}"}
        self.user_headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        self.packs = tempfile.TemporaryDirectory()
        self.packs_root = Path(self.packs.name)
        self.settings_override = override_settings(REPORT_TEMPLATES_DIRS=[self.packs.name])
        self.settings_override.enable()

    def tearDown(self):
        self.settings_override.disable()
        self.packs.cleanup()
        self.patcher.stop()
        super().tearDown()

    def set_default(self, template_id: str) -> None:
        with self.captureOnCommitCallbacks(execute=True):  # the settings cache is cleared on commit
            response = self.client.post(
                reverse("report_template_default", kwargs={"template_id": template_id}), **self.admin_headers
            )
        self.assertEqual(response.status_code, 200)

    def create_template(self, **values) -> dict:
        response = self.client.post(
            reverse("report_template_list"),
            {"name": "ACME", **values},
            content_type="application/json",
            **self.admin_headers,
        )
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()


class ReportTemplateRegistryTest(ReportTemplateTestCase):
    def test_lists_builtin_then_packs_then_custom(self):
        _write_pack(self.packs_root, "intel", {"name": "Intel pack", "description": "Ours"})
        ReportTemplate.objects.create(name="Custom")

        templates = list_templates()

        self.assertEqual([t.source for t in templates], ["builtin", "system", "custom"])
        self.assertEqual(templates[0].id, BUILTIN_TEMPLATE_ID)
        self.assertEqual((templates[1].id, templates[1].name), ("intel", "Intel pack"))

    def test_symlinked_pack_keeps_its_link_name_as_id(self):
        target = Path(self.packs.name).parent / f"{Path(self.packs.name).name}-target"
        target.mkdir()
        self.addCleanup(lambda: (target / "manifest.json").unlink() or target.rmdir())
        (target / "manifest.json").write_text("{}")
        (self.packs_root / "linked").symlink_to(target)

        self.assertEqual([t.id for t in list_templates()], [BUILTIN_TEMPLATE_ID, "linked"])
        self.assertIsNotNone(get_branding("linked", fallback=False))

    def test_skips_packs_with_another_contract_version_or_reserved_id(self):
        _write_pack(self.packs_root, "future", {"contract_version": 99})
        _write_pack(self.packs_root, BUILTIN_TEMPLATE_ID, {"name": "Shadow"})
        _write_pack(self.packs_root, "Bad Name", {})

        self.assertEqual([t.id for t in list_templates()], [BUILTIN_TEMPLATE_ID])

    def test_pack_files_cannot_point_outside_the_pack(self):
        _write_pack(
            self.packs_root,
            "intel",
            {"logo": "../../etc/hostname", "watermark": "mark.svg", "font_dir": "fonts"},
            {"mark.svg": _SVG, "fonts/Brand-Bold.otf": b"font"},
        )

        branding = get_branding("intel")

        self.assertNotIn("logo", branding.images)
        self.assertEqual(branding.images["watermark"].data, _SVG)
        self.assertEqual([font.filename for font in branding.fonts], ["Brand-Bold.otf"])

    def test_stylesheet_files_are_embedded_in_html_and_pdf(self):
        _write_pack(
            self.packs_root,
            "intel",
            {"stylesheet": "css/brand.css"},
            {
                "css/brand.css": b'.a { background: url("../img/mark.svg"); } .b { background: url(../../secret.png); }',
                "img/mark.svg": _SVG,
            },
        )
        (self.packs_root / "secret.png").write_bytes(b"x")
        note = Note.objects.create(author=self.user, content="Body", title="Note")
        report = PublishedReport.objects.create(
            user=self.user, title="R", strategy=DownloadStrategies.PDF, template="intel"
        )
        report.notes.add(note)

        for publisher in (HTMLPublish(anonymize=False), PDFPublish(anonymize=False)):
            html = publisher._build_report_html(report, publisher._branding(report.template))
            self.assertIn('.a { background: url("data:image/svg+xml;base64,', html)
            # Outside the pack, so not embedded (and the report's CSP blocks loading it).
            self.assertIn("url(../../secret.png)", html)
            self.assertEqual(html.count("data:image/png"), 0)
        self.assertTrue(PDFPublish(anonymize=False)._render(report).startswith(b"%PDF"))

    def test_custom_stylesheet_uses_uploaded_images(self):
        template = ReportTemplate.objects.create(name="Custom", stylesheet='.row { background: url("usta.png"); }')
        ReportTemplateAsset.objects.create(template=template, kind="image", filename="usta.png", data=b"png", size=3)

        css = get_branding(str(template.id)).embedded_stylesheet()

        self.assertEqual(css, '.row { background: url("data:image/png;base64,cG5n"); }')

    def test_stylesheet_names_may_contain_parentheses(self):
        template = ReportTemplate.objects.create(name="Custom", stylesheet=".a { background: url('logo (1).png'); }")
        ReportTemplateAsset.objects.create(
            template=template, kind="image", filename="logo (1).png", data=b"png", size=3
        )

        self.assertIn('url("data:image/png;base64,cG5n")', get_branding(str(template.id)).embedded_stylesheet())

    def test_stylesheet_rewrite_leaves_comments_strings_and_other_urls_alone(self):
        css = (
            '/* we never @import anything; */ a { content: "url(x.png)"; background: url(x.png); }'
            "\n.b { background: url(https://example.com/t.png); filter: url(#blur); }"
            '\n.c { background-image: image-set("x.png" 1x); } .d { src: u\\72l(x.png); }'
        )
        template = ReportTemplate.objects.create(name="Custom", stylesheet=css)
        ReportTemplateAsset.objects.create(template=template, kind="image", filename="x.png", data=b"png", size=3)

        embedded = get_branding(str(template.id)).embedded_stylesheet()

        self.assertTrue(embedded.startswith("/* we never @import anything; */"))
        self.assertIn('content: "url(x.png)"', embedded)
        self.assertEqual(embedded.count("data:image/png;base64,cG5n"), 3)
        self.assertIn("url(https://example.com/t.png)", embedded)
        self.assertIn("url(#blur)", embedded)

    def test_watermark_is_drawn_on_the_pages_cover_and_screen_sheet(self):
        template = ReportTemplate.objects.create(name="Custom")
        ReportTemplateAsset.objects.create(template=template, kind="watermark", filename="w.svg", data=_SVG, size=4)

        html = HTMLPublish(anonymize=False).preview_html(get_branding(str(template.id)))

        # One copy fixed on every PDF page, one on the cover, one on the screen sheet.
        self.assertEqual(html.count('<img class="watermark" src="data:image/svg+xml;base64,'), 3)
        self.assertIn("top: calc(148.5mm - 25mm);", html)  # the page centre, not the centre inside the margins
        self.assertIn("object-fit: contain;", html)  # a tall image gets the width as its height

    def test_no_watermark_without_an_image(self):
        html = HTMLPublish(anonymize=False).preview_html(get_branding(BUILTIN_TEMPLATE_ID))

        self.assertNotIn('<img class="watermark"', html)

    def test_html_reports_load_nothing_from_outside(self):
        html = HTMLPublish(anonymize=False).preview_html(get_branding(BUILTIN_TEMPLATE_ID))

        self.assertIn(
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; '
            "font-src data:; style-src 'unsafe-inline'\" />",
            html,
        )

    def test_html_reports_send_no_referrer(self):
        html = HTMLPublish(anonymize=False).preview_html(get_branding(BUILTIN_TEMPLATE_ID))

        self.assertIn('<meta name="referrer" content="no-referrer" />', html)

    def test_pack_fonts_cannot_link_outside_the_pack(self):
        outside = self.packs_root / "Brand-Black.otf"
        outside.write_bytes(b"secret")
        directory = _write_pack(self.packs_root, "intel", {"font_dir": "fonts"}, {"fonts/Brand-Bold.otf": b"font"})
        (directory / "fonts" / "Brand-Light.otf").symlink_to(outside)

        self.assertEqual([font.filename for font in get_branding("intel").fonts], ["Brand-Bold.otf"])

    def test_missing_template_falls_back_to_default(self):
        template = ReportTemplate.objects.create(name="Custom", organization="ACME")
        self.set_default(str(template.id))

        self.assertEqual(get_branding("gone").organization, "ACME")
        self.assertIsNone(get_branding("gone", fallback=False))

    def test_custom_template_renders_its_branding(self):
        template = ReportTemplate.objects.create(
            name="Custom",
            organization="ACME",
            stylesheet=":root { --report-accent: #7a1f1f; }",
        )
        ReportTemplateAsset.objects.create(template=template, kind="logo", filename="logo.svg", data=_SVG, size=4)
        ReportTemplateAsset.objects.create(
            template=template, kind="font", filename="Brand-Bold.otf", data=b"font", size=4
        )
        note = Note.objects.create(author=self.user, content="Body", title="Note")
        report = PublishedReport.objects.create(
            user=self.user, title="R", strategy=DownloadStrategies.HTML, template=str(template.id)
        )
        report.notes.add(note)

        publisher = HTMLPublish(anonymize=False)
        html = publisher._build_report_html(report, publisher._branding(report.template))

        self.assertIn('<span class="org">ACME</span>', html)
        self.assertIn('src="data:image/svg+xml;base64,', html)
        self.assertIn("<style>:root { --report-accent: #7a1f1f; }</style>", html)
        self.assertIn('--report-font: "Brand", "Roboto"', html)


class ReportTemplateApiTest(ReportTemplateTestCase):
    def test_default_set_by_any_id_form_shows_as_default(self):
        template = ReportTemplate.objects.create(name="Custom")
        self.set_default(str(template.id).upper())

        listed = self.client.get(reverse("report_template_list"), **self.user_headers).json()["results"]

        self.assertEqual([t["id"] for t in listed if t["is_default"]], [str(template.id)])

    def test_list_is_paged_in_order(self):
        _write_pack(self.packs_root, "intel", {"name": "Intel pack"})
        custom = [ReportTemplate.objects.create(name=name) for name in ("B custom", "A custom")]

        response = self.client.get(reverse("report_template_list"), {"page": 2, "page_size": 2}, **self.user_headers)

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual((body["page"], body["count"], body["total_pages"]), (2, 4, 2))
        self.assertEqual([t["id"] for t in body["results"]], [str(custom[1].id), str(custom[0].id)])

    def test_list_searches_name_and_description(self):
        _write_pack(self.packs_root, "intel", {"name": "Intel pack", "description": "Client deliverables"})
        ReportTemplate.objects.create(name="Client brief")
        ReportTemplate.objects.create(name="Internal", description="Not for clients")

        def search(query: str) -> list[str]:
            response = self.client.get(reverse("report_template_list"), {"search": query}, **self.user_headers)
            self.assertEqual(response.status_code, 200, response.content)
            return [t["name"] for t in response.json()["results"]]

        self.assertEqual(search("client"), ["Intel pack", "Client brief", "Internal"])
        self.assertEqual(search("client -internal"), ["Intel pack", "Client brief"])
        self.assertEqual(search("=intel pack"), [])
        self.assertEqual(search('="Intel pack"'), ["Intel pack"])
        self.assertEqual(
            self.client.get(reverse("report_template_list"), {"search": "("}, **self.user_headers).status_code, 400
        )

    def test_any_user_lists_but_only_admins_manage(self):
        response = self.client.get(reverse("report_template_list"), **self.user_headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"][0]["id"], BUILTIN_TEMPLATE_ID)
        self.assertTrue(response.json()["results"][0]["is_default"])

        response = self.client.post(
            reverse("report_template_list"), {"name": "X"}, content_type="application/json", **self.user_headers
        )
        self.assertEqual(response.status_code, 403)
        response = self.client.get(
            reverse("report_template_detail", kwargs={"template_id": BUILTIN_TEMPLATE_ID}), **self.user_headers
        )
        self.assertEqual(response.status_code, 403)

    def test_create_validates_values(self):
        response = self.client.post(
            reverse("report_template_list"),
            {
                "name": "ACME",
                "stylesheet": "p {}</STYLE><script>",
                "font_family": 'Brand"; x',
            },
            content_type="application/json",
            **self.admin_headers,
        )

        self.assertEqual(response.status_code, 400)
        errors = json.dumps(response.json())
        self.assertIn("stylesheet", errors)
        self.assertIn("font_family", errors)

    def test_new_templates_start_with_the_css_variables(self):
        blank = self.create_template()
        copied = self.create_template(name="Copy", copy_from=BUILTIN_TEMPLATE_ID)
        given = self.create_template(name="Given", stylesheet="")

        self.assertEqual(blank["stylesheet"], STYLESHEET_STARTER)
        self.assertEqual(copied["stylesheet"], STYLESHEET_STARTER)  # the built-in template has no stylesheet
        self.assertEqual(given["stylesheet"], "")

    def test_stylesheet_starter_lists_every_variable_with_its_default(self):
        layout = (Path(settings.BASE_DIR) / "templates" / "report" / "report.html").read_text()
        root = re.search(r"\n    :root \{\n(.*?)\n    \}\n", layout, re.S)[1]  # {{ }} placeholders inside
        defaults = dict(re.findall(r"(--report-[\w-]+): ([^;]+);", root))
        listed = dict(re.findall(r"/\* (--report-[\w-]+): ([^;]+); \*/", STYLESHEET_STARTER))

        # The font stacks depend on the uploaded fonts, so the starter leaves them out.
        self.assertEqual(listed, {k: v for k, v in defaults.items() if k not in ("--report-font", "--report-mono")})

    def test_update_changes_given_fields_and_rejects_duplicate_names(self):
        ReportTemplate.objects.create(name="Taken")
        created = self.create_template(organization="ACME")
        url = reverse("report_template_detail", kwargs={"template_id": created["id"]})

        response = self.client.patch(
            url,
            {"stylesheet": ":root { --report-toc: #123456; }"},
            content_type="application/json",
            **self.admin_headers,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["stylesheet"], ":root { --report-toc: #123456; }")
        self.assertEqual(response.json()["organization"], "ACME")

        response = self.client.patch(url, {"name": "taken"}, content_type="application/json", **self.admin_headers)
        self.assertEqual(response.status_code, 400)

    def test_builtin_and_system_templates_are_read_only(self):
        _write_pack(self.packs_root, "intel", {"organization": "Intel"})
        for template_id in (BUILTIN_TEMPLATE_ID, "intel"):
            url = reverse("report_template_detail", kwargs={"template_id": template_id})
            self.assertEqual(self.client.get(url, **self.admin_headers).json()["editable"], False)
            response = self.client.patch(url, {"name": "X"}, content_type="application/json", **self.admin_headers)
            self.assertEqual(response.status_code, 409)
            self.assertEqual(self.client.delete(url, **self.admin_headers).status_code, 409)

    def test_copy_from_a_pack_copies_values_and_assets(self):
        _write_pack(
            self.packs_root,
            "intel",
            {
                "organization": "Intel",
                "contact": "c" * 600,
                "font_family": "Brand; }",
                "logo": "logo.svg",
                "font_dir": "fonts",
                "stylesheet": "brand.css",
            },
            {
                "logo.svg": _SVG,
                "fonts/Brand-Bold.otf": b"font",
                "brand.css": b'.x { background: url("img/a.svg"); } /* </style> */',
            },
        )
        (self.packs_root / "intel" / "img").mkdir()
        (self.packs_root / "intel" / "img" / "a.svg").write_bytes(_SVG)

        created = self.create_template(copy_from="intel", tagline="Copied")
        copied_css = get_branding(created["id"]).embedded_stylesheet()

        self.assertEqual(created["organization"], "Intel")
        self.assertEqual(created["tagline"], "Copied")
        self.assertEqual(created["font_family"], "")
        self.assertEqual(len(created["contact"]), 512)
        # Stylesheet files are stored by base name, like uploads, with the CSS rewritten to match.
        self.assertEqual(sorted(a["filename"] for a in created["assets"]), ["Brand-Bold.otf", "a.svg", "logo.svg"])
        self.assertIn('url("a.svg")', created["stylesheet"])
        self.assertNotIn("</style", created["stylesheet"])
        self.assertIn('url("data:image/svg+xml;base64,', copied_css)
        self.assertTrue(all(a["id"] for a in created["assets"]))

    def test_assets_replace_by_kind_or_font_name(self):
        created = self.create_template()
        url = reverse("report_template_assets", kwargs={"template_id": created["id"]})

        def upload(kind, name, data=_SVG):
            return self.client.post(url, {"kind": kind, "file": SimpleUploadedFile(name, data)}, **self.admin_headers)

        self.assertEqual(upload("logo", "a.svg").status_code, 201)
        self.assertEqual(upload("logo", "b.svg").status_code, 201)
        self.assertEqual(upload("font", "Brand-Bold.otf", b"1").status_code, 201)
        self.assertEqual(upload("font", "Brand-Bold.otf", b"2").status_code, 201)
        self.assertEqual(upload("font", "brand.txt").status_code, 400)
        self.assertEqual(upload("image", "usta.png").status_code, 201)
        self.assertEqual(upload("image", "usta.png", b"2").status_code, 201)
        self.assertEqual(upload("image", "Brand-Bold.woff2").status_code, 201)
        self.assertEqual(upload("image", "notes.txt").status_code, 400)
        self.assertEqual(upload("watermark", "mark.exe").status_code, 400)

        assets = ReportTemplate.objects.get(id=created["id"]).assets.all()
        self.assertEqual(
            sorted(a.filename for a in assets), ["Brand-Bold.otf", "Brand-Bold.woff2", "b.svg", "usta.png"]
        )
        self.assertEqual(bytes(assets.get(kind="font").data), b"2")

        logo = assets.get(kind="logo")
        detail = reverse("report_template_asset_detail", kwargs={"template_id": created["id"], "asset_id": logo.id})
        self.assertEqual(self.client.delete(detail, **self.admin_headers).status_code, 204)
        self.assertEqual(self.client.delete(detail, **self.admin_headers).status_code, 404)

    def test_default_template_is_used_by_new_reports_and_cleared_on_delete(self):
        created = self.create_template()
        self.set_default(created["id"])
        self.assertEqual(default_template_id(), created["id"])
        note = Note.objects.create(author=self.user, content="Body", title="Note")

        def publish(**extra):
            with patch("publish.views.reports.generate_report.delay"):
                return self.client.post(
                    reverse("report_list"),
                    {"note_ids": [str(note.id)], "title": "R", "strategy": "pdf", **extra},
                    content_type="application/json",
                    **self.user_headers,
                )

        self.assertEqual(publish().json()["template"], created["id"])
        self.assertEqual(publish(template=BUILTIN_TEMPLATE_ID).json()["template"], BUILTIN_TEMPLATE_ID)
        self.assertEqual(publish(strategy="json").json()["template"], "")
        self.assertEqual(publish(template="nope").status_code, 400)

        with self.captureOnCommitCallbacks(execute=True):  # the settings cache is cleared on commit
            self.client.delete(
                reverse("report_template_detail", kwargs={"template_id": created["id"].upper()}), **self.admin_headers
            )
        self.assertEqual(default_template_id(), BUILTIN_TEMPLATE_ID)

    def test_preview_renders_a_sample_report(self):
        created = self.create_template(organization="Preview Org")

        rendered = []
        preview_html = HTMLPublish.preview_html

        def capture(publisher, branding):
            rendered.append(preview_html(publisher, branding))
            return rendered[-1]

        with patch.object(HTMLPublish, "preview_html", capture):
            response = self.client.get(
                reverse("report_template_preview", kwargs={"template_id": created["id"]}), **self.admin_headers
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertIn("Preview Org", rendered[0])
        self.assertIn("Sample report", rendered[0])
        self.assertIn("TLP:AMBER", rendered[0])
        self.assertTrue(response.content.startswith(b"%PDF"))
