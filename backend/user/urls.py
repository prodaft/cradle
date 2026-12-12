"""User app URL configuration."""

from django.urls import include, path

from notes.views.snippets import UserMeSnippetsView, UserSnippetsView
from teams.views import UserMeTeamList, UserTeamList

from .views import users
from .views.oauth import OAuthConnectStartView, OAuthConnectView, OAuthDisconnectView
from .views.two_factor import Disable2FAView, Enable2FAView, Verify2FASetupView

urlpatterns = [
    path("", users.UserList.as_view(), name="user_list"),
    path("me/", users.UserMeDetail.as_view(), kwargs={"user_id": "me"}, name="user_detail_me"),
    path("<uuid:user_id>/", users.UserDetail.as_view(), name="user_detail"),
    path("<uuid:user_id>/access/", include("access.user_urls")),
    path("me/teams/", UserMeTeamList.as_view(), name="user_team_list_me"),
    path("<uuid:user_id>/teams/", UserTeamList.as_view(), name="user_team_list"),
    path("me/snippets/", UserMeSnippetsView.as_view(), kwargs={"user_id": "me"}, name="user_snippets_me"),
    path("<uuid:user_id>/snippets/", UserSnippetsView.as_view(), name="user_snippets"),
    path("<uuid:user_id>/api-key/", users.APIKey.as_view(), name="user_api_key"),
    path("<uuid:user_id>/password/", users.AdminSetPasswordView.as_view(), name="user_set_password"),
    path(
        "me/default-note-template/",
        users.UserMeDefaultNoteTemplateView.as_view(),
        kwargs={"user_id": "me"},
        name="user_default_note_template_me",
    ),
    path(
        "<uuid:user_id>/default-note-template/",
        users.DefaultNoteTemplateView.as_view(),
        name="user_default_note_template",
    ),
    path("<uuid:user_id>/simulate/", users.UserSimulateView.as_view(), name="user_simulate"),
    path(
        "<uuid:user_id>/email/confirmation/",
        users.UserConfirmationEmailView.as_view(),
        name="user_confirmation_email",
    ),
    path(
        "<uuid:user_id>/password/reset/",
        users.UserPasswordResetEmailView.as_view(),
        name="user_password_reset_email",
    ),
    path(
        "me/sessions/",
        users.UserMeSessionsListView.as_view(),
        kwargs={"user_id": "me"},
        name="user_sessions_list_me",
    ),
    path(
        "<uuid:user_id>/sessions/",
        users.UserSessionsListView.as_view(),
        name="user_sessions_list",
    ),
    path(
        "me/sessions/<uuid:session_id>/",
        users.UserMeSessionRevokeView.as_view(),
        kwargs={"user_id": "me"},
        name="user_session_revoke_me",
    ),
    path(
        "<uuid:user_id>/sessions/<uuid:session_id>/",
        users.UserSessionRevokeView.as_view(),
        name="user_session_revoke",
    ),
    path("me/password/", users.ChangePasswordView.as_view(), name="user_password_me"),
    path("me/2fa/enable/", Enable2FAView.as_view(), name="user_2fa_enable"),
    path("me/2fa/verify/", Verify2FASetupView.as_view(), name="user_2fa_verify"),
    path("me/2fa/disable/", Disable2FAView.as_view(), name="user_2fa_disable"),
    path("me/oauth/", OAuthConnectView.as_view(), name="user_oauth_connect"),
    path("me/oauth/start/", OAuthConnectStartView.as_view(), name="user_oauth_connect_start"),
    path("me/oauth/<str:provider>/", OAuthDisconnectView.as_view(), name="user_oauth_disconnect"),
]
