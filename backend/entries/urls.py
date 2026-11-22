"""URL routing for the entries app, mounted at the API root: entries, entry classes, entities and relations."""

from django.urls import include, path

from access.views.request_access_view import RequestEntitiesAccess

from .views import entity_views, entry_class_views, entry_views, relation_views, stream_views

urlpatterns = [
    path("entries/", entry_views.EntryView.as_view(), name="entry_create"),
    path("entries/<int:entry_id>/", entry_views.EntryDetailView.as_view(), name="entry_detail"),
    path(
        "entry-classes/stream/",
        stream_views.EntryClassListStreamView.as_view(),
        name="entry_class_list_stream",
    ),
    path(
        "entry-classes/",
        entry_class_views.EntryClassList.as_view(),
        name="entry_class_list",
    ),
    path(
        "entry-classes/<path:class_subtype>/next-name/",
        entry_class_views.NextName.as_view(),
        name="next_name",
    ),
    path(
        "entry-classes/<path:class_subtype>/",
        entry_class_views.EntryClassDetail.as_view(),
        name="entry_class_detail",
    ),
    path(
        "entities/stream/",
        stream_views.EntityListStreamView.as_view(),
        name="entity_list_stream",
    ),
    path("entities/", entity_views.EntityList.as_view(), name="entity_list"),
    path("entities/access/requests/", RequestEntitiesAccess.as_view(), name="request_entities_access"),
    path(
        "entities/<int:entity_id>/",
        entity_views.EntityDetail.as_view(),
        name="entity_detail",
    ),
    path("entities/<int:entity_id>/", include("access.entity_urls")),
    path("entities/<int:entity_id>/", include("teams.entity_urls")),
    path("relations/", relation_views.RelationListView.as_view(), name="relation_list"),
]
