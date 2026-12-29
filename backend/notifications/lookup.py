from uuid import UUID

from user.models import CradleUser

from .exceptions import NotificationNotFoundException
from .models import AccessRequestNotification, MessageNotification


def get_own_notification(user: CradleUser, notification_id: UUID) -> MessageNotification:
    """Return ``user``'s notification with ``notification_id``; anyone else's is reported as not found."""
    notification = MessageNotification.objects.filter(id=notification_id, user=user).first()
    if notification is None:
        raise NotificationNotFoundException(detail="That notification could not be found.")
    return notification


def get_own_access_request(user: CradleUser, notification_id: UUID) -> AccessRequestNotification:
    """Return the access request notification sent to ``user``, with its requester and entity, or raise not found."""
    notification = (
        AccessRequestNotification.objects.select_related("requesting_user", "entity")
        .filter(id=notification_id, user=user)
        .first()
    )
    if notification is None:
        raise NotificationNotFoundException(detail="That access request could not be found.")
    return notification
