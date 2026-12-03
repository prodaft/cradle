"""Tests for the per-user notification WebSocket signal."""

from datetime import timedelta
from unittest.mock import patch

from asgiref.sync import sync_to_async
from channels.testing import WebsocketCommunicator
from django.db import transaction
from django.test import TransactionTestCase

from cradle.asgi import application
from entries.enums import EntryType
from entries.models import Entry, EntryClass
from user.models import CradleUser, UserSession
from user.tests.utils import session_access_token
from user.websocket import CLOSE_UNAUTHENTICATED

from ..models import AccessRequestNotification, MessageNotification


class NotificationSocketTest(TransactionTestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.user = CradleUser.objects.create_user(username="notify", password="pass", email="n@x.y", is_active=True)
        self.other = CradleUser.objects.create_user(username="other", password="pass", email="o@x.y", is_active=True)
        entry_class = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        self.entity = Entry.objects.create(name="Entity", entry_class=entry_class)

    def tearDown(self):
        self.patcher.stop()

    async def _communicator(self, user=None, token="garbage"):
        if user is not None:
            token = str(await sync_to_async(session_access_token)(user))  # writes a session row
        return WebsocketCommunicator(
            application,
            "/api/ws/notifications/",
            headers=[
                (b"origin", b"http://localhost"),
                (b"cookie", f"access_token={token}".encode()),
            ],
        )

    async def _connect(self, user):
        comm = await self._communicator(user)
        connected, _ = await comm.connect()
        self.assertTrue(connected)
        await comm.send_json_to({"type": "auth"})
        self.assertEqual(await comm.receive_json_from(timeout=5), {"type": "ready"})
        return comm

    async def test_rejects_invalid_token(self):
        comm = await self._communicator()
        await comm.connect()
        await comm.send_json_to({"type": "auth"})
        self.assertEqual((await comm.receive_output(timeout=5))["code"], CLOSE_UNAUTHENTICATED)

    async def test_closes_without_auth(self):
        from user import websocket

        with patch.object(websocket, "AUTH_TIMEOUT", 0.05):
            comm = await self._communicator(self.user)
            await comm.connect()
            self.assertEqual((await comm.receive_output(timeout=5))["code"], CLOSE_UNAUTHENTICATED)

    async def test_ping(self):
        comm = await self._connect(self.user)
        await comm.send_json_to({"type": "ping"})
        self.assertEqual(await comm.receive_json_from(timeout=5), {"type": "pong"})
        await comm.disconnect()

    async def test_signals_only_the_recipient(self):
        mine = await self._connect(self.user)
        second = await self._connect(self.user)
        other = await self._connect(self.other)

        created = await sync_to_async(MessageNotification.objects.create)(user=self.user, message="hello")
        hello = {
            "type": "notification",
            "id": str(created.id),
            "message": "hello",
            "notificationType": "message_notification",
        }
        self.assertEqual(await mine.receive_json_from(timeout=5), hello)
        self.assertEqual(await second.receive_json_from(timeout=5), hello)
        self.assertTrue(await mine.receive_nothing(timeout=0.3))
        self.assertTrue(await other.receive_nothing(timeout=0.3))

        access = await sync_to_async(AccessRequestNotification.objects.create)(
            user=self.user,
            requesting_user=self.other,
            entity=self.entity,
            message="access",
        )
        access_signal = {
            "type": "notification",
            "id": str(access.id),
            "message": "access",
            "notificationType": "access_request_notification",
        }
        self.assertEqual(await mine.receive_json_from(timeout=5), access_signal)
        self.assertEqual(await second.receive_json_from(timeout=5), access_signal)
        self.assertTrue(await mine.receive_nothing(timeout=0.3))
        self.assertTrue(await other.receive_nothing(timeout=0.3))

        await mine.disconnect()
        await second.disconnect()
        await other.disconnect()

    async def test_rolled_back_create_is_not_signaled(self):
        comm = await self._connect(self.user)

        def create_and_rollback():
            with transaction.atomic():
                MessageNotification.objects.create(user=self.user, message="nope")
                raise RuntimeError("rollback")

        with self.assertRaises(RuntimeError):
            await sync_to_async(create_and_rollback)()
        self.assertTrue(await comm.receive_nothing(timeout=0.3))
        await comm.disconnect()

    async def test_revoking_the_session_closes_the_socket(self):
        comm = await self._connect(self.user)
        session = await sync_to_async(UserSession.objects.get)(user=self.user)

        await sync_to_async(session.delete)()  # autocommit here, so the after-commit signal fires at once

        self.assertEqual((await comm.receive_output(timeout=5))["code"], CLOSE_UNAUTHENTICATED)

    async def test_socket_closes_when_its_access_token_expires(self):
        def short_lived_token():
            access = session_access_token(self.user)
            access.set_exp(lifetime=timedelta(seconds=1))
            return str(access)

        comm = await self._communicator(token=await sync_to_async(short_lived_token)())
        await comm.connect()
        await comm.send_json_to({"type": "auth"})
        self.assertEqual(await comm.receive_json_from(timeout=5), {"type": "ready"})

        self.assertEqual((await comm.receive_output(timeout=5))["code"], CLOSE_UNAUTHENTICATED)
