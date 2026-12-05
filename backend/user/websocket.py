"""Keep a WebSocket only as long as the login session and access token it was opened with."""

import asyncio

from channels.db import database_sync_to_async
from django.utils import timezone

from .authentication import WebSocketSession, websocket_session
from .realtime import session_group

CLOSE_UNAUTHENTICATED = 4401
AUTH_TIMEOUT = 10


class SessionBoundConsumerMixin:
    """For Channels consumers: closes with 4401 when the session is revoked or the access token expires.

    The client then refreshes its token and reconnects, or signs in again if the session is gone.

    The first message must authenticate: ``receive_json`` passes it to ``authenticate`` and later ones to
    ``receive_message``. Call ``start_auth_timeout`` in ``connect`` to close connections that never do.
    """

    user = None
    bound_session_id: str | None = None
    session_expiry: asyncio.TimerHandle | None = None
    auth_timeout: asyncio.Task | None = None

    def start_auth_timeout(self) -> None:
        """Close with 4401 unless the connection authenticates within ``AUTH_TIMEOUT`` seconds."""
        self.auth_timeout = asyncio.get_running_loop().create_task(self._close_if_unauthenticated())

    async def _close_if_unauthenticated(self) -> None:
        await asyncio.sleep(AUTH_TIMEOUT)
        if self.user is None:
            await self.close(code=CLOSE_UNAUTHENTICATED)

    async def receive_json(self, content, **kwargs) -> None:
        if not isinstance(content, dict):
            return
        if self.user is None:
            await self.authenticate(content)
            return
        await self.receive_message(content)

    async def authenticate(self, content: dict) -> None:
        """Handle the first message: ``open_session``, check access, then set ``self.user``."""
        raise NotImplementedError

    async def receive_message(self, content: dict) -> None:
        """Handle a message after authentication."""
        raise NotImplementedError

    async def open_session(self, content) -> WebSocketSession | None:
        """Authenticate the first message: return the cookie's session, or close with 4401 and return None."""
        session = None
        if content.get("type") == "auth":
            session = await database_sync_to_async(websocket_session)(self.scope)
        if session is None:
            await self.close(code=CLOSE_UNAUTHENTICATED)
        return session

    async def bind_session(self, session: WebSocketSession) -> None:
        self.bound_session_id = session.session_id
        await self.channel_layer.group_add(session_group(session.session_id), self.channel_name)
        loop = asyncio.get_running_loop()
        delay = max(0.0, (session.expires_at - timezone.now()).total_seconds())
        self.session_expiry = loop.call_later(delay, lambda: loop.create_task(self.close(code=CLOSE_UNAUTHENTICATED)))

    async def unbind_session(self) -> None:
        """Stop the auth timeout and session expiry and leave the session group; call from ``disconnect``."""
        timeout, self.auth_timeout = self.auth_timeout, None
        if timeout is not None and timeout is not asyncio.current_task():
            timeout.cancel()
        if self.session_expiry is not None:
            self.session_expiry.cancel()
            self.session_expiry = None
        if self.bound_session_id is not None:
            await self.channel_layer.group_discard(session_group(self.bound_session_id), self.channel_name)
            self.bound_session_id = None

    async def session_ended(self, event) -> None:
        await self.close(code=CLOSE_UNAUTHENTICATED)
