"""URL routing for publish app: reports (list/create, formats, detail, retry) and report templates."""

from django.urls import path

from .views.formats import ReportFormatsAPIView
from .views.reports import (
    ReportDetailAPIView,
    ReportListAPIView,
    ReportRetryAPIView,
)
from .views.templates import (
    ReportTemplateAssetDetailAPIView,
    ReportTemplateAssetListAPIView,
    ReportTemplateDefaultAPIView,
    ReportTemplateDetailAPIView,
    ReportTemplateListAPIView,
    ReportTemplatePreviewAPIView,
)

urlpatterns = [
    path("", ReportListAPIView.as_view(), name="report_list"),
    path("formats/", ReportFormatsAPIView.as_view(), name="report_formats"),
    path("templates/", ReportTemplateListAPIView.as_view(), name="report_template_list"),
    path("templates/<str:template_id>/", ReportTemplateDetailAPIView.as_view(), name="report_template_detail"),
    path(
        "templates/<str:template_id>/default/",
        ReportTemplateDefaultAPIView.as_view(),
        name="report_template_default",
    ),
    path(
        "templates/<str:template_id>/preview/",
        ReportTemplatePreviewAPIView.as_view(),
        name="report_template_preview",
    ),
    path(
        "templates/<str:template_id>/assets/",
        ReportTemplateAssetListAPIView.as_view(),
        name="report_template_assets",
    ),
    path(
        "templates/<str:template_id>/assets/<uuid:asset_id>/",
        ReportTemplateAssetDetailAPIView.as_view(),
        name="report_template_asset_detail",
    ),
    path("<uuid:report_id>/", ReportDetailAPIView.as_view(), name="report_detail"),
    path("<uuid:report_id>/retry/", ReportRetryAPIView.as_view(), name="report_retry"),
]
