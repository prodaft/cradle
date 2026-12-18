import logging

from weasyprint import HTML
from weasyprint.urls import URLFetcher

from ..models import PublishedReport
from ..report_templates import Branding
from .html import HTMLPublish

logger = logging.getLogger(__name__)


def _data_only_fetcher() -> URLFetcher:
    """Load only data: URIs: template files are embedded, and notes must not pull in local or remote files."""
    return URLFetcher(allowed_protocols={"data"})


class PDFPublish(HTMLPublish):
    """Publish the report template as a paginated A4 PDF."""

    content_type = "application/pdf"

    def create_report(self, report: PublishedReport) -> bool:
        """Build a PDF report and upload it to S3."""
        pdf = self._render(report)
        if pdf is None:
            return False
        return self._save_report_file(pdf, f"{report.id}.pdf", report)

    def preview_pdf(self, branding: Branding) -> bytes:
        """A sample report rendered with a template, as the PDF report shows it."""
        return self._write_pdf(self.preview_html(branding))

    @staticmethod
    def _write_pdf(html: str) -> bytes:
        """Render HTML to PDF, loading only data: URIs."""
        return HTML(string=html, url_fetcher=_data_only_fetcher()).write_pdf()

    def _render(self, report: PublishedReport) -> bytes | None:
        """Render report notes to PDF bytes. Returns None on failure."""
        try:
            html = self._build_report_html(report, self._branding(report.template))
            pdf = self._write_pdf(html)
            if not pdf:
                raise RuntimeError("PDF renderer returned no bytes.")
        except Exception:
            logger.exception("Failed to render PDF report.")
            report.mark_error("The report could not be rendered. Please try again.")
            return None
        return pdf
