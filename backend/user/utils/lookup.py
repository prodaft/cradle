"""Look up a user by the id in a URL, as seen by the requesting user."""

from uuid import UUID

from ..exceptions import ActionNotAllowedException, UserNotFoundException
from ..models import CradleUser


def resolve_visible_user(initiator: CradleUser, user_id: str | UUID) -> CradleUser:
    """Return ``initiator`` for "me", else the user with ``user_id``.

    Users the initiator may not view are reported as not found, so the response does not reveal that they exist.
    """
    if user_id == "me":
        return initiator
    user = CradleUser.objects.filter(id=user_id).first()
    if user is None or not initiator.can_view(user):
        raise UserNotFoundException(detail="That user could not be found.")
    return user


def resolve_managed_user(initiator: CradleUser, user_id: str | UUID, detail: str) -> CradleUser:
    """:func:`resolve_visible_user`, then require that ``initiator`` may manage that user.

    *detail* is the message for the ``ActionNotAllowedException`` raised when they may not.
    """
    user = resolve_visible_user(initiator, user_id)
    if not initiator.can_manage(user):
        raise ActionNotAllowedException(detail=detail)
    return user
