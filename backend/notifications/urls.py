"""URL configuration for notification endpoints."""

from django.urls import path

from .views import (
    NotificationDenyAccess,
    NotificationDetail,
    NotificationGrantAccess,
    NotificationList,
    NotificationMarkRead,
    NotificationUnread,
)

urlpatterns = [
    path("", NotificationList.as_view(), name="notification_list"),
    path("mark-read/", NotificationMarkRead.as_view(), name="notification_mark_read"),
    path("unread-count/", NotificationUnread.as_view(), name="notification_unread"),
    path(
        "<uuid:notification_id>/",
        NotificationDetail.as_view(),
        name="notification_detail",
    ),
    path("<uuid:notification_id>/grant/", NotificationGrantAccess.as_view(), name="notification_grant_access"),
    path("<uuid:notification_id>/deny/", NotificationDenyAccess.as_view(), name="notification_deny_access"),
]
