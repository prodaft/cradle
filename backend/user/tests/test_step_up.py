import json

from django.urls import reverse
from django_otp.oath import TOTP
from django_otp.plugins.otp_totp.models import TOTPDevice

from ..models import CradleUser
from .utils import UserTestCase, session_access_token


class StepUpAuthTest(UserTestCase):
    def setUp(self):
        super().setUp()

        self.user = CradleUser.objects.create_user(username="user", password="userR1#1234112", email="a@b.c")
        self.token = str(session_access_token(self.user))
        self.headers = {"HTTP_COOKIE": f"access_token={self.token}"}

    def test_delete_own_account_requires_password(self):
        response = self.client.delete(
            reverse("user_detail_me"),
            data=json.dumps({}),
            content_type="application/json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "PASSWORD_REQUIRED")

    def test_delete_own_account_wrong_password(self):
        response = self.client.delete(
            reverse("user_detail_me"),
            data=json.dumps({"password": "wrong-password"}),
            content_type="application/json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "CURRENT_PASSWORD_INCORRECT")

    def test_delete_own_account_with_password(self):
        response = self.client.delete(
            reverse("user_detail_me"),
            data=json.dumps({"password": "userR1#1234112"}),
            content_type="application/json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 204)
        self.assertFalse(CradleUser.objects.filter(username="user").exists())

    def test_generate_api_key_requires_password(self):
        response = self.client.post(
            reverse("user_api_key", kwargs={"user_id": self.user.id}),
            data=json.dumps({}),
            content_type="application/json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "PASSWORD_REQUIRED")

    def test_fake_api_key_header_does_not_skip_step_up(self):
        for method, url in (
            (self.client.post, reverse("user_api_key", kwargs={"user_id": self.user.id})),
            (self.client.delete, reverse("user_detail_me")),
        ):
            response = method(
                url, data=json.dumps({}), content_type="application/json", HTTP_API_KEY="fake", **self.headers
            )
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.data["code"], "PASSWORD_REQUIRED")
        self.assertTrue(CradleUser.objects.filter(pk=self.user.pk).exists())

    def test_real_api_key_cannot_delete_own_account(self):
        key = self.user.generate_api_key()

        response = self.client.delete(
            reverse("user_detail_me"),
            data=json.dumps({}),
            content_type="application/json",
            HTTP_API_KEY=key,
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["code"], "ACTION_NOT_ALLOWED")
        self.assertTrue(CradleUser.objects.filter(pk=self.user.pk).exists())

    def test_generate_api_key_with_password(self):
        response = self.client.post(
            reverse("user_api_key", kwargs={"user_id": self.user.id}),
            data=json.dumps({"password": "userR1#1234112"}),
            content_type="application/json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 201)
        self.assertIn("api_key", response.data)

    def test_enable_2fa_requires_password(self):
        response = self.client.post(
            reverse("user_2fa_enable"),
            data=json.dumps({}),
            content_type="application/json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "PASSWORD_REQUIRED")

    def test_enable_2fa_with_password(self):
        response = self.client.post(
            reverse("user_2fa_enable"),
            data=json.dumps({"password": "userR1#1234112"}),
            content_type="application/json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("config_url", response.data)


class TwoFactorCodeWhileSignedInTest(UserTestCase):
    """A wrong code from a signed-in user is a 400, not a 401 that clients treat as an expired session."""

    def test_wrong_code_is_400(self):
        user = CradleUser.objects.create_user(username="tfa", password="tfaR1#1234112", email="t@b.c")
        device = TOTPDevice.objects.create(user=user, name="default", confirmed=False)
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(user)}"}

        for name, confirmed in (("user_2fa_verify", False), ("user_2fa_disable", True)):
            device.confirmed = confirmed
            device.save(update_fields=["confirmed"])
            with self.subTest(name=name):
                response = self.client.post(
                    reverse(name),
                    data=json.dumps({"otp": "000000", "password": "tfaR1#1234112"}),
                    content_type="application/json",
                    **headers,
                )
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.json()["code"], "TWO_FACTOR_CODE_INCORRECT")


class TwoFactorFlowTest(UserTestCase):
    """2FA is on exactly while the user has a confirmed TOTP device."""

    def setUp(self):
        super().setUp()
        self.password = "tfaR1#1234112"
        self.user = CradleUser.objects.create_user(username="tfa", password=self.password, email="t@b.c")
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}

    def _post(self, name, body):
        return self.client.post(reverse(name), data=json.dumps(body), content_type="application/json", **self.headers)

    def _otp(self):
        device = TOTPDevice.objects.get(user=self.user)
        device.last_t = -1  # let tests reuse a code within one time step
        device.save(update_fields=["last_t"])
        return TOTP(device.bin_key, device.step, device.t0, device.digits, device.drift).token()

    def _login(self, **extra):
        body = {"username": "tfa", "password": self.password, **extra}
        return self.client.post(reverse("auth_login"), data=json.dumps(body), content_type="application/json")

    def test_enable_verify_login_disable(self):
        self.assertEqual(self._post("user_2fa_enable", {"password": self.password}).status_code, 200)
        self.assertFalse(self.user.two_factor_enabled)
        self.assertEqual(self._login().status_code, 200)

        self.assertEqual(self._post("user_2fa_verify", {"otp": self._otp()}).status_code, 200)
        self.assertTrue(self.user.two_factor_enabled)
        self.assertEqual(self._post("user_2fa_enable", {"password": self.password}).status_code, 409)
        self.assertEqual(self._login().json()["code"], "TWO_FACTOR_REQUIRED")
        self.assertEqual(self._login(otp=self._otp()).status_code, 200)

        response = self._post("user_2fa_disable", {"otp": self._otp(), "password": self.password})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(self.user.two_factor_enabled)
        self.assertEqual(self._login().status_code, 200)

    def test_verify_says_why_it_cannot_enable(self):
        response = self._post("user_2fa_verify", {"otp": "123456"})
        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(response.json()["code"], "TWO_FACTOR_NOT_ENABLED")

        self._post("user_2fa_enable", {"password": self.password})
        self.assertEqual(self._post("user_2fa_verify", {"otp": self._otp()}).status_code, 200)

        response = self._post("user_2fa_verify", {"otp": self._otp()})
        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(response.json()["code"], "TWO_FACTOR_ALREADY_ENABLED")
