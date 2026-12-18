"""Every type of notification lives in one table: loaded as its type's class, and held to its type's links."""

from django.db import IntegrityError, transaction

from entries.models import Entry
from user.models import CradleUser

from ..models import (
    NOTIFICATION_CLASSES,
    REQUIRED_LINKS,
    AccessGrantedNotification,
    MessageNotification,
    NewUserNotification,
)
from .utils import NotificationsTestCase


class NotificationTypeTest(NotificationsTestCase):
    def setUp(self):
        super().setUp()
        self.user = CradleUser.objects.create_user(username="user", password="pw", email="u@x.y")
        self.entity = Entry.objects.create(name="Entity", entry_class=self.entryclass1)

    def test_every_type_has_a_class_and_its_links(self):
        self.assertEqual(set(NOTIFICATION_CLASSES), set(REQUIRED_LINKS))

    def test_rows_load_as_their_type(self):
        MessageNotification.objects.create(user=self.user, message="plain")
        AccessGrantedNotification.objects.create(user=self.user, message="granted", entity=self.entity)
        NewUserNotification.objects.create(user=self.user, message="new", new_user=self.user)

        loaded = {n.message: type(n) for n in MessageNotification.objects.all()}

        self.assertEqual(
            loaded, {"plain": MessageNotification, "granted": AccessGrantedNotification, "new": NewUserNotification}
        )
        self.assertEqual([n.message for n in AccessGrantedNotification.objects.all()], ["granted"])

    def test_type_without_its_link_is_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            AccessGrantedNotification.objects.create(user=self.user, message="no entity")
