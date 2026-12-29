+++
title = "Reports and Publishing"
date = "2025-03-05T12:55:52+01:00"
draft = false
weight = 8
+++

CRADLE generates reports from selected notes and stores results as
`PublishedReport` records.

## Strategies
Download formats include HTML, PDF, plaintext, and JSON.

## HTML and PDF reports
HTML and PDF reports share one template, `templates/report/report.html`. The PDF
strategy renders it with WeasyPrint as paginated A4 pages; the HTML strategy
saves it as a single self-contained file that shows the same pages as A4 sheets
in the browser (without page numbers). Each report has a cover page, numbered
sections, and a TLP label (`TLP:CLEAR` by default) on the cover and in the page
header. The table of contents (after the cover) and the entries appendix (at the
end) are optional; the publish request sets them with `include_toc` and
`include_entries`, which are stored in `extra_data`. Each note title becomes a
numbered section and the note's own headings become subsections. Anonymized
reports leave out note titles. Links in the report and note titles show as their
text; in anonymized reports they show the same fake values as the note bodies,
and the download file name says `[redacted]` in their place. An image that sits alone in a paragraph becomes a
numbered figure, captioned with its alt text.

## Report templates
A report template is the branding of HTML and PDF reports: cover and footer
texts, images, fonts and a stylesheet. The layout is always
`templates/report/report.html`; typography, layout, colors and the watermark's
look are CSS variables of it, which the stylesheet overrides (see
[Styling with CSS variables](#styling-with-css-variables)). Each HTML or PDF report stores the ID of its
template in `PublishedReport.template`; a publish request names one with
`template`, or gets the default template. Templates come from three sources:

| Source | ID | Where it is defined | Editable in the app |
|---|---|---|---|
| `builtin` | `cradle` | The `REPORT_BRANDING` setting (below). | No |
| `system` | Its directory name | A pack directory under `REPORT_TEMPLATES_DIRS`. | No |
| `custom` | A UUID | The database, managed by admins under **Manage > Report Templates**. | Yes |

Admins can duplicate any template into an editable custom one, make any
template the default (stored as the `reports.default_template` setting), and
preview a sample report rendered with it. Custom templates store their images
and fonts in the database; uploads are limited to 5 MB per file. Every file is
embedded into each report, so keep them small. Rendering a report whose
template was deleted, or whose system pack was removed, uses the default
template instead. `publish/report_templates.py` resolves templates; the API is
under `/reports/templates/`.

### System template packs
System packs keep templates out of the database and the repository, for example
proprietary branding kept in a private repository and mounted into the
deployment. Set `REPORT_TEMPLATES_DIRS` to a comma-separated list of
directories, readable by the backend's `cradle` user (uid 10001). Each
sub-directory holding a `manifest.json` is one template, and
its name (lowercase letters, digits, `-` and `_`) is the template ID:

```
/srv/report-templates/
  acme-intel/
    manifest.json
    style.css
    logo.svg
    fonts/Brand-Regular.otf
```

```json
{
  "contract_version": 1,
  "name": "ACME Intel",
  "description": "Client deliverables",
  "organization": "ACME",
  "logo": "logo.svg",
  "stylesheet": "style.css",
  "font_dir": "fonts",
  "font_family": "Brand"
}
```

A manifest takes the same keys as `REPORT_BRANDING` (without the
`REPORT_BRANDING_` prefix, in lowercase), with paths relative to the pack
directory; paths outside it are ignored. Mount the directories on both the
backend and the Celery worker, which renders reports. Packs whose
`contract_version` differs from the one the backend supports (currently `1`; a
manifest without one counts as `1`) are skipped with a warning, so a pack never
renders against values it was not written for.

### Files in stylesheets
A template's stylesheet can use images or fonts with relative `url()`s, for
example a second logo in the page footer. They are embedded into the report as
`data:` URIs, so they work in HTML and PDF reports alike. In a system pack or
the built-in template, the path is relative to the stylesheet and must stay
inside the pack (or the stylesheet's directory). In a custom template, upload the
file as a stylesheet file and reference it by its file name, for example
`url("partner.png")`. Duplicating a template copies these files with it, renamed
to their file names, and rewrites the stylesheet to match.

Reports load nothing from outside themselves. HTML reports carry a
Content-Security-Policy that allows only embedded (`data:`) images and fonts, so
a reader's browser fetches nothing when opening one: no remote `url()` or
`@import` in a stylesheet, and no remote image in a note. The PDF renderer
likewise loads only `data:` URIs, so both formats look the same.

Links in a report send no `Referer`, so a site opened from one doesn't learn
which Cradle instance the reader came from. HTML reports set the policy themselves, and
`docker/nginx.conf` sends `Referrer-Policy: no-referrer` with every file it
serves from storage, which also covers HTML reports published before the
template set it.

### The built-in template
The built-in template's branding comes from the `REPORT_BRANDING` setting,
which the Docker settings read from environment variables:

| Variable | Purpose |
|---|---|
| `REPORT_BRANDING_ORGANIZATION` | Name shown on the cover and in the footer. Defaults to `CRADLE`, which (with no logo set) shows the Cradle wordmark. |
| `REPORT_BRANDING_TAGLINE` | Line under the organization name on the cover. |
| `REPORT_BRANDING_CONTACT` | Contact line at the bottom of the cover. |
| `REPORT_BRANDING_LOGO` | Path to a logo image for the cover and footer. |
| `REPORT_BRANDING_COVER_IMAGE` | Path to the cover's hero image. Without it the cover uses a gradient in the accent color. |
| `REPORT_BRANDING_WATERMARK` | Path to an image drawn faintly in the middle of every page. |
| `REPORT_BRANDING_DISCLAIMER` | Text printed at the bottom of every page except the cover. |
| `REPORT_BRANDING_STYLESHEET` | Path to a CSS file loaded after the default styles; set the `--report-*` variables here. |
| `REPORT_BRANDING_FONT_DIR` | Directory of font files named `<Family>-<Style>.otf` (or `.ttf`, `.woff`, `.woff2`), for example `Brand-SemiBoldItalic.otf`. The fonts are embedded in both HTML and PDF reports. |
| `REPORT_BRANDING_FONT_FAMILY` | Which family in the font directory to use. Defaults to the first one found. |

Asset paths must be readable by the backend container's `cradle` user
(uid 10001). Images and fonts are
embedded in the report, so neither format depends on server paths. The PDF
renderer loads only `data:` URIs, so notes cannot pull in remote URLs or local
files. Embedded fonts can be extracted from HTML reports, so check that a font's
license allows embedding before using it. Load fonts through
`REPORT_BRANDING_FONT_DIR` (or a template's font uploads) rather than the
stylesheet, so the report gets the right `@font-face` weights and styles.

### Styling with CSS variables
`report.html` declares its typography, layout and colors as CSS variables on
`:root`. A template's stylesheet comes after the default styles, so it overrides
any of them:

```css
:root {
  --report-accent: #7a1f1f;
  --report-page-margin: 20mm;
  --report-watermark-angle: -45deg;
}
```

A new custom template without a stylesheet of its own (given, or copied from
the template it duplicates) starts with every variable listed, commented out
(`STYLESHEET_STARTER` in `publish/report_templates.py`).

| Variable | Default | Purpose |
|---|---|---|
| `--report-accent` | `#3d536e` | Headings, links, table headers, cover gradient. |
| `--report-accent-dark` | `#1b2a3a` | Cover organization name, tagline, gradient end and diagonal cut. |
| `--report-text` | `#1f2328` | Body text. |
| `--report-muted` | `#6b7280` | Cover date and empty-table text. |
| `--report-rule` | `#000000` | Header and footer rules. |
| `--report-tint` | `#f3f5f8` | Quote background and striped table rows. |
| `--report-band` | `#dde3ea` | Title band on the cover. |
| `--report-callout` | `#f0903c` | Quote border. |
| `--report-code-bg` | `#ebebeb` | Code background. |
| `--report-page-number` | `var(--report-accent)` | Page number in the footer. |
| `--report-toc` | `var(--report-accent)` | Contents page (title, entries and page numbers). |
| `--report-font` | The uploaded font, then Roboto, Liberation Sans, DejaVu Sans | Body font stack. |
| `--report-mono` | Liberation Mono, DejaVu Sans Mono | Code font stack. |
| `--report-font-size` | `11pt` | Body text size. |
| `--report-header-size` | `11pt` | Page header (TLP label and title). |
| `--report-weight` | `400` | Body text weight. |
| `--report-weight-bold` | `700` | Bold text, headings and labels. |
| `--report-indent` | `6mm` | First paragraph under each heading; `0` turns it off. |
| `--report-page-margin` | `25mm` | Left and right page margin. |
| `--report-watermark-width` | `120mm` | Watermark size: the image is fitted into a square of this width, so a tall one gets it as its height. |
| `--report-watermark-angle` | `0deg` | Watermark rotation, for example `-45deg` for a diagonal. |
| `--report-watermark-opacity` | `0.06` | Watermark opacity from `0` to `1`. |

If your font's regular and bold styles use other weights, set `--report-weight`
and `--report-weight-bold` to match (for example `300` and `600` for a
Light/SemiBold pair). An invalid value is not replaced by the default above: the
property falls back to the CSS initial value (for example 12pt text), so check
the template preview after changing one.

In PDF reports the watermark is centred on every page, cover included. The
content of an HTML report is one long sheet without page breaks, so it shows one
watermark centred on the cover and one centred on that sheet; it scrolls with
them instead of floating over them. The admin preview of a template is a PDF, so
it shows the real pages.

## Status lifecycle
Report generation moves through `Working`, `Done`, and `Error` states. `Working`
means the job is in progress, `Done` means the report is ready and stored, and
`Error` means the report failed and includes an error message.
