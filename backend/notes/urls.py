"""URL routing for notes app: notes, snippets, files, graph, history (revisions, opens), shares, links, access requests."""

from django.urls import path

from .views.note_access_view import RequestNoteAccess
from .views.note_history_view import (
    NoteOpen,
    NoteRevisionDetail,
    NoteRevisionDiff,
    NoteRevisionList,
    NoteRevisionRestore,
)
from .views.note_share_view import (
    NoteShareDetail,
    NoteShareJoin,
    NoteShareLinkDetail,
    NoteShareLinkList,
    NoteShareList,
)
from .views.note_view import (
    NoteDetail,
    NoteGraph,
    NoteList,
    NotePublish,
    NoteRelink,
    NoteRelinkAll,
    NoteUnpublish,
)
from .views.snippet_view import (
    AllAccessibleSnippetsListView,
    SnippetDetailView,
    SystemSnippetsView,
)

urlpatterns = [
    path("", NoteList.as_view(), name="note_list"),
    path("relink/", NoteRelinkAll.as_view(), name="note_relink_all"),
    # Snippet endpoints
    path("snippets/", AllAccessibleSnippetsListView.as_view(), name="snippets_accessible"),
    path("snippets/system/", SystemSnippetsView.as_view(), name="snippets_system"),
    path(
        "snippets/<uuid:snippet_id>/",
        SnippetDetailView.as_view(),
        name="snippet_detail",
    ),
    path("<uuid:note_id>/", NoteDetail.as_view(), name="note_detail"),
    path("<uuid:note_id>/publish/", NotePublish.as_view(), name="note_publish"),
    path("<uuid:note_id>/unpublish/", NoteUnpublish.as_view(), name="note_unpublish"),
    path("<uuid:note_id>/open/", NoteOpen.as_view(), name="note_open"),
    path("<uuid:note_id>/revisions/", NoteRevisionList.as_view(), name="note_revision_list"),
    path("<uuid:note_id>/revisions/<uuid:revision_id>/", NoteRevisionDetail.as_view(), name="note_revision_detail"),
    path("<uuid:note_id>/revisions/<uuid:revision_id>/diff/", NoteRevisionDiff.as_view(), name="note_revision_diff"),
    path(
        "<uuid:note_id>/revisions/<uuid:revision_id>/restore/",
        NoteRevisionRestore.as_view(),
        name="note_revision_restore",
    ),
    path("<uuid:note_id>/graph/", NoteGraph.as_view(), name="note_graph"),
    path("<uuid:note_id>/relink/", NoteRelink.as_view(), name="note_relink"),
    path("<uuid:note_id>/shares/", NoteShareList.as_view(), name="note_share_list"),
    path("<uuid:note_id>/shares/join/", NoteShareJoin.as_view(), name="note_share_join"),
    path("<uuid:note_id>/shares/<uuid:user_id>/", NoteShareDetail.as_view(), name="note_share_detail"),
    path("<uuid:note_id>/share-links/", NoteShareLinkList.as_view(), name="note_share_link_list"),
    path("<uuid:note_id>/share-links/<uuid:link_id>/", NoteShareLinkDetail.as_view(), name="note_share_link_detail"),
    path("<uuid:note_id>/access/requests/", RequestNoteAccess.as_view(), name="note_request_access"),
]
