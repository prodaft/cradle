import base64
import hashlib
import time
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

from django.test import override_settings
from django.urls import reverse
from django_otp.oath import TOTP
from django_otp.plugins.otp_totp.models import TOTPDevice
from rest_framework.test import APIClient

from ..models import CradleUser, ExternalIdentity
from .utils import UserTestCase, session_access_token

PROVIDERS = {
    "idp": {
        "authorization_url": "https://idp.example/auth?client_id=cradle&response_type=code&resource=a&resource=b&state=x",
        "token_url": "https://idp.example/token",
        "userinfo_url": "https://idp.example/userinfo",
        "client_id": "cradle",
        "issuer": "https://idp.example",
    }
}
REDIRECT_URI = "http://localhost:5173/oauth/callback"


class FakeProvider:
    """An identity provider that issues codes for a subject and, like a real one, checks the PKCE verifier."""

    def __init__(self):
        self.codes = {}
        self.token_requests = []
        self.claims = {}

    def authorize(self, authorization_url: str | None, subject: str) -> str:
        """Sign ``subject`` in at ``authorization_url`` and return the code; without a URL, a code with no PKCE."""
        query = parse_qs(urlsplit(authorization_url).query) if authorization_url else {}
        code = f"code-{len(self.codes)}"
        self.codes[code] = (subject, query.get("code_challenge", [None])[0])
        return code

    def post(self, url, data, timeout):
        self.token_requests.append(data)
        subject, challenge = self.codes.pop(data["code"], (None, None))
        verifier = data.get("code_verifier", "")
        digest = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        ok = subject is not None and (challenge is None or challenge == digest)
        return MagicMock(ok=ok, json=lambda: {"access_token": subject})

    def get(self, url, headers, timeout):
        subject = headers["Authorization"].removeprefix("Bearer ")
        return MagicMock(ok=True, json=lambda: {"sub": subject, **self.claims})


@override_settings(OAUTH_PROVIDERS=PROVIDERS, OAUTH_REDIRECT_URI_WHITELIST=["http://localhost:5173"])
class OAuthTestCase(UserTestCase):
    def setUp(self):
        super().setUp()
        self.provider = FakeProvider()
        for method in ("post", "get"):
            patcher = patch(f"user.views.oauth.requests.{method}", getattr(self.provider, method))
            patcher.start()
            self.addCleanup(patcher.stop)

        self.victim = self._user("victim")

    def _user(self, username: str) -> CradleUser:
        return CradleUser.objects.create_user(
            username=username,
            password="Passw0rd!Passw0rd",
            email=f"{username}@example.com",
            is_active=True,
            email_confirmed=True,
        )

    def _browser(self, user: CradleUser | None = None) -> APIClient:
        client = APIClient()
        if user:
            client.cookies["access_token"] = str(session_access_token(user))
        return client

    def _start(self, browser: APIClient, action: str) -> str:
        name = "user_oauth_connect_start" if action == "connect" else "auth_oauth_login_start"
        response = browser.post(reverse(name), {"provider": "idp", "redirect_uri": REDIRECT_URI}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["authorization_url"]

    def _callback(self, browser: APIClient, action: str, code: str, authorization_url: str | None):
        state = parse_qs(urlsplit(authorization_url).query)["state"][0] if authorization_url else f"oauth_{action}:idp"
        name = "user_oauth_connect" if action == "connect" else "auth_oauth_login"
        body = {"provider": "idp", "code": code, "state": state, "redirect_uri": REDIRECT_URI}
        return browser.post(reverse(name), body, format="json")

    def _later(self, seconds: int):
        """Check the age of signed cookies as if ``seconds`` had passed."""
        now = time.time()
        return patch("django.core.signing.time", MagicMock(time=lambda: now + seconds))

    def _link(self, user: CradleUser, subject: str) -> None:
        browser = self._browser(user)
        url = self._start(browser, "connect")
        response = self._callback(browser, "connect", self.provider.authorize(url, subject), url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.cookies["oauth_flow"].value, "")


class OAuthFlowTest(OAuthTestCase):
    def test_start_adds_state_and_pkce_challenge_to_the_provider_url(self):
        url = urlsplit(self._start(self._browser(), "login"))
        query = parse_qs(url.query)

        self.assertEqual(f"{url.scheme}://{url.netloc}{url.path}", "https://idp.example/auth")
        self.assertEqual(query["client_id"], ["cradle"])
        self.assertEqual(query["response_type"], ["code"])
        self.assertEqual(query["resource"], ["a", "b"])
        self.assertEqual(query["redirect_uri"], [REDIRECT_URI])
        self.assertEqual(query["code_challenge_method"], ["S256"])
        self.assertEqual(len(query["code_challenge"][0]), 43)
        self.assertEqual(len(query["state"]), 1)
        self.assertGreaterEqual(len(query["state"][0]), 32)
        self.assertNotEqual(query["state"], parse_qs(urlsplit(self._start(self._browser(), "login")).query)["state"])

    def test_start_fills_in_client_id_and_code_flow_defaults(self):
        for authorization_url in ("https://idp.example/auth", "https://idp.example/auth?client_id=a&client_id=b"):
            providers = {"idp": {**PROVIDERS["idp"], "authorization_url": authorization_url}}
            with self.subTest(authorization_url), override_settings(OAUTH_PROVIDERS=providers):
                query = parse_qs(urlsplit(self._start(self._browser(), "login")).query)

                self.assertEqual(query["client_id"], ["cradle"])
                self.assertEqual(query["response_type"], ["code"])
                self.assertEqual(query["scope"], ["openid email profile"])

    def test_connect_then_login(self):
        self._link(self.victim, "victim-sub")
        self.assertTrue(ExternalIdentity.objects.filter(user=self.victim, subject="victim-sub").exists())

        browser = self._browser()
        url = self._start(browser, "login")
        response = self._callback(browser, "login", self.provider.authorize(url, "victim-sub"), url)

        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["user_id"], str(self.victim.id))
        self.assertIn("access_token", response.cookies)
        self.assertEqual(response.cookies["oauth_flow"].value, "")

    def test_connect_keeps_over_long_provider_claims_within_the_columns(self):
        long_email = "e" * 64 + "@" + ".".join(["d" * 63] * 3) + ".com"
        self.provider.claims = {"name": "n" * 600, "email": long_email, "email_verified": True}

        self._link(self.victim, "long-sub")

        identity = ExternalIdentity.objects.get(subject="long-sub")
        self.assertEqual(identity.display_name, "n" * 255)
        self.assertEqual((identity.email, identity.email_verified), (None, False))

    def test_connect_refuses_an_issuer_longer_than_the_column(self):
        self.provider.claims = {"iss": "https://idp.example/" + "x" * 300}
        browser = self._browser(self.victim)
        url = self._start(browser, "connect")

        response = self._callback(browser, "connect", self.provider.authorize(url, "sub-1"), url)

        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(response.data["code"], "OAUTH_CONNECT_FAILED")
        self.assertFalse(ExternalIdentity.objects.filter(subject="sub-1").exists())

    def test_a_callback_this_browser_did_not_start_is_refused(self):
        """The attack: the victim opens a callback link that carries a code for the attacker's account."""
        attacker_flow = self._start(self._browser(), "login")
        victim_with_flow = self._browser(self.victim)
        self._start(victim_with_flow, "connect")
        cases = {
            "no flow, a code without PKCE": (self._browser(self.victim), None),
            "the victim's own flow, the attacker's flow and code": (victim_with_flow, attacker_flow),
        }
        for label, (victim, flow) in cases.items():
            with self.subTest(label):
                response = self._callback(victim, "connect", self.provider.authorize(flow, "attacker-sub"), flow)

                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "OAUTH_CONNECT_FAILED")
                self.assertFalse(ExternalIdentity.objects.filter(subject="attacker-sub").exists())
                self.assertEqual(self.provider.token_requests, [])

    def test_a_code_for_another_flow_fails_even_with_the_state_of_this_one(self):
        """PKCE: had the victim's state leaked, the attacker's code still doesn't redeem with the victim's verifier."""
        victim = self._browser(self.victim)
        victim_flow = self._start(victim, "connect")
        attacker_code = self.provider.authorize(self._start(self._browser(), "login"), "attacker-sub")

        response = self._callback(victim, "connect", attacker_code, victim_flow)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "OAUTH_CONNECT_FAILED")
        self.assertEqual(len(self.provider.token_requests), 1)
        self.assertFalse(ExternalIdentity.objects.exists())

    def test_a_flow_expires_after_ten_minutes(self):
        browser = self._browser(self.victim)
        url = self._start(browser, "connect")
        code = self.provider.authorize(url, "victim-sub")

        with self._later(605):
            response = self._callback(browser, "connect", code, url)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "OAUTH_CONNECT_FAILED")
        self.assertEqual(self.provider.token_requests, [])

        with self._later(595):
            response = self._callback(browser, "connect", code, url)
        self.assertEqual(response.status_code, 200, response.data)

    def test_a_flow_finishes_only_as_the_action_and_user_that_started_it(self):
        other = self._user("other")
        cases = {
            "login flow at connect": (self._browser(), "login", "connect", self.victim),
            "connect flow at login": (self._browser(self.victim), "connect", "login", None),
            "another user's connect flow": (self._browser(other), "connect", "connect", self.victim),
        }
        for label, (browser, started, finished, finisher) in cases.items():
            with self.subTest(label):
                url = self._start(browser, started)
                if finisher:
                    browser.cookies["access_token"] = str(session_access_token(finisher))
                response = self._callback(browser, finished, self.provider.authorize(url, "victim-sub"), url)

                self.assertEqual(response.status_code, 400)
                expected = "OAUTH_CONNECT_FAILED" if finished == "connect" else "OAUTH_SIGN_IN_FAILED"
                self.assertEqual(response.data["code"], expected)
                self.assertFalse(ExternalIdentity.objects.exists())

    def test_config_lists_the_providers_a_sign_in_can_start_with(self):
        providers = {**PROVIDERS, "x": {"label": "X", "token_url": "https://x.example/token"}}
        with self.settings(OAUTH_PROVIDERS=providers):
            response = self.client.get(reverse("auth_config"))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["oauth_methods"], [{"id": "idp", "label": "idp"}])


class OAuthTwoFactorTest(OAuthTestCase):
    def setUp(self):
        super().setUp()
        self._link(self.victim, "victim-sub")
        self.device = TOTPDevice.objects.create(user=self.victim, name="default", confirmed=True)

    def _otp(self) -> str:
        device = self.device
        return TOTP(device.bin_key, device.step, device.t0, device.digits, device.drift).token()

    def _sign_in(self, browser: APIClient):
        url = self._start(browser, "login")
        return self._callback(browser, "login", self.provider.authorize(url, "victim-sub"), url)

    def _two_factor(self, browser: APIClient, otp: str):
        return browser.post(reverse("auth_oauth_login_2fa"), {"otp": otp}, format="json")

    def test_sign_in_asks_for_the_code_and_finishes_with_it(self):
        browser = self._browser()
        response = self._sign_in(browser)

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["code"], "TWO_FACTOR_REQUIRED")
        self.assertNotIn("access_token", response.cookies)

        wrong = self._two_factor(browser, "000000" if self._otp() != "000000" else "111111")
        self.assertEqual(wrong.data["code"], "INVALID_TWO_FACTOR_CODE")
        self.assertNotIn("access_token", wrong.cookies)

        TOTPDevice.objects.get(pk=self.device.pk).throttle_reset()
        response = self._two_factor(browser, self._otp())
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["user_id"], str(self.victim.id))
        self.assertIn("access_token", response.cookies)
        self.assertEqual(response.cookies["oauth_flow"].value, "")

    def test_the_code_step_expires_after_five_minutes(self):
        browser = self._browser()
        self._sign_in(browser)

        with self._later(305):
            response = self._two_factor(browser, self._otp())
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "OAUTH_SIGN_IN_FAILED")

        with self._later(295):
            response = self._two_factor(browser, self._otp())
        self.assertEqual(response.status_code, 200, response.data)

    def test_the_code_step_needs_the_pending_sign_in_of_this_browser(self):
        started = self._browser()
        self._start(started, "login")
        for label, browser in {"no sign-in": self._browser(), "a started flow, not a pending sign-in": started}.items():
            with self.subTest(label):
                response = self._two_factor(browser, self._otp())

                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "OAUTH_SIGN_IN_FAILED")
                self.assertNotIn("access_token", response.cookies)
