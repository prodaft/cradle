"""Role-based permissions for user, entity, and entry class views."""

from rest_framework.permissions import SAFE_METHODS, BasePermission

from .authentication import APIKeyAuthentication


class HasAdminRole(BasePermission):
    """Allow only users with admin role."""

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_admin)


class HasManagerRole(BasePermission):
    """Allow users with manager or admin role."""

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_manager)


class APIKeyReadOnly(BasePermission):
    """API keys may read; changing anything needs a signed-in session.

    For org-wide configuration that a leaked key must not be able to tamper with silently.
    """

    message = "API keys can only read this. Sign in to change it."

    def has_permission(self, request, view):
        return request.method in SAFE_METHODS or not isinstance(request.successful_authenticator, APIKeyAuthentication)


class EntryClassListPermission(BasePermission):
    """GET: any authenticated user. POST: requires HasManagerRole."""

    message = "You do not have permission to perform this action."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method == "GET":
            return True
        return HasManagerRole().has_permission(request, view)


class EntityListPermission(BasePermission):
    """GET: HasManagerRole. POST: any authenticated user; EntitySerializer limits it to admins and team leads."""

    message = "You do not have permission to perform this action."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method == "GET":
            return HasManagerRole().has_permission(request, view)
        return request.method == "POST"


class EntityDetailPermission(BasePermission):
    """GET: any authenticated user; the view answers 404 for entities they cannot read. PATCH/DELETE: HasManagerRole.

    The DELETE admin check is enforced in the view.
    """

    message = "You do not have permission to perform this action."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method == "GET":
            return True
        return HasManagerRole().has_permission(request, view)


class EntryClassDetailPermission(BasePermission):
    """GET: any authenticated. DELETE: HasAdminRole. PUT: HasManagerRole."""

    message = "You do not have permission to perform this action."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method == "GET":
            return True
        if request.method == "DELETE":
            return HasAdminRole().has_permission(request, view)
        return HasManagerRole().has_permission(request, view)
