"""URL routing for the entries app, mounted at the API root: entries, entry classes, entities and relations."""

from django.urls import include, path

from access.views.request_access import RequestEntitiesAccess

from .views import entities, entries, entry_classes, relations, streams

urlpatterns = [
    path("entries/", entries.EntryView.as_view(), name="entry_create"),
    path("entries/<int:entry_id>/", entries.EntryDetailView.as_view(), name="entry_detail"),
    path(
        "entry-classes/stream/",
        streams.EntryClassListStreamView.as_view(),
        name="entry_class_list_stream",
    ),
    path(
        "entry-classes/",
        entry_classes.EntryClassList.as_view(),
        name="entry_class_list",
    ),
    path(
        "entry-classes/<path:class_subtype>/next-name/",
        entry_classes.NextName.as_view(),
        name="next_name",
    ),
    path(
        "entry-classes/<path:class_subtype>/",
        entry_classes.EntryClassDetail.as_view(),
        name="entry_class_detail",
    ),
    path(
        "entities/stream/",
        streams.EntityListStreamView.as_view(),
        name="entity_list_stream",
    ),
    path("entities/", entities.EntityList.as_view(), name="entity_list"),
    path("entities/access/requests/", RequestEntitiesAccess.as_view(), name="request_entities_access"),
    path(
        "entities/<int:entity_id>/",
        entities.EntityDetail.as_view(),
        name="entity_detail",
    ),
    path("entities/<int:entity_id>/", include("access.entity_urls")),
    path("entities/<int:entity_id>/", include("teams.entity_urls")),
    path("relations/", relations.RelationListView.as_view(), name="relation_list"),
]
