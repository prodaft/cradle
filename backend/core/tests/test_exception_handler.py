import json

from django.test import Client, RequestFactory, override_settings
from rest_framework.exceptions import (
    ErrorDetail,
    MethodNotAllowed,
    NotAcceptable,
    ParseError,
    Throttled,
    UnsupportedMediaType,
    ValidationError,
)

from core.exception_handler import SERVER_ERROR_DETAIL, custom_exception_handler
from cradle.urls import server_error


def test_unhandled_exception_returns_json_500_generic_detail_when_debug_off():
    """Unhandled errors return RFC7807 JSON with generic detail when DEBUG is off."""
    request = RequestFactory().get("/api/entities/")
    with override_settings(DEBUG=False):
        response = custom_exception_handler(RuntimeError("sensitive internals"), {"request": request})
    assert response.status_code == 500
    assert response.data["code"] == "INTERNAL_SERVER_ERROR"
    assert response.data["type"] == "/errors/internal-server-error"
    assert response.data["title"] == "Internal Server Error"
    assert response.data["detail"] == SERVER_ERROR_DETAIL
    assert "sensitive" not in response.data["detail"]
    assert response.data["instance"] == "/api/entities/"
    assert "timestamp" in response.data


def test_unhandled_exception_includes_exception_message_when_debug_on():
    """When DEBUG is on, the response detail includes the exception message."""
    request = RequestFactory().get("/api/x/")
    with override_settings(DEBUG=True):
        response = custom_exception_handler(ValueError("debug hint"), {"request": request})
    assert response.status_code == 500
    assert response.data["detail"] == "debug hint"


def test_unhandled_exception_without_request_omits_instance():
    """Without a request in context, the payload omits the instance field."""
    with override_settings(DEBUG=False):
        response = custom_exception_handler(RuntimeError("x"), {})
    assert response.status_code == 500
    assert "instance" not in response.data


def test_drf_status_errors_get_their_own_codes():
    """405/406/415/429 are not reported as BAD_REQUEST; a throttled answer says when to retry."""
    request = RequestFactory().get("/api/x/")
    cases = {
        MethodNotAllowed("PATCH"): ("METHOD_NOT_ALLOWED", None),
        NotAcceptable(): ("NOT_ACCEPTABLE", None),
        UnsupportedMediaType("text/csv"): ("UNSUPPORTED_MEDIA_TYPE", None),
        Throttled(wait=0.2): ("TOO_MANY_REQUESTS", "Too many requests. Try again in 1 second."),
        Throttled(wait=41.5): ("TOO_MANY_REQUESTS", "Too many requests. Try again in 42 seconds."),
    }
    for exc, (code, detail) in cases.items():
        response = custom_exception_handler(exc, {"request": request})
        assert response.status_code == exc.status_code
        assert response.data["code"] == code
        if detail:
            assert response.data["detail"] == detail


def _validation_detail(errors) -> str:
    request = RequestFactory().post("/api/x/")
    response = custom_exception_handler(ValidationError(errors), {"request": request})
    assert response.data["code"] == "VALIDATION_ERROR"
    assert response.data["errors"] == errors
    return response.data["detail"]


def test_validation_detail_names_fields_by_label():
    """A missing value reads "<Label> is required."; other messages keep their text after the label."""
    errors = {
        "username": [ErrorDetail("This field may not be blank.", code="blank")],
        "entry_class": [ErrorDetail("This field is required.", code="required")],
        "email": [ErrorDetail("Enter a valid email address.", code="invalid")],
    }
    assert _validation_detail(errors) == (
        "Username is required. Entry class is required. Email: Enter a valid email address."
    )


def test_validation_detail_reads_nested_and_non_field_errors():
    """Non-field errors stand alone; nested list items are numbered from 1."""
    assert _validation_detail(["Select at least one enrichment."]) == "Select at least one enrichment."
    assert _validation_detail({"non_field_errors": ["Send the entry as a JSON object."]}) == (
        "Send the entry as a JSON object."
    )
    errors = {"relations": [{}, {"src_id": [ErrorDetail("A valid integer is required.", code="invalid")]}]}
    assert _validation_detail(errors) == "Relations 2 src id: A valid integer is required."
    assert _validation_detail({"files.upload_limit": ["Enter a whole number."]}) == (
        "Files upload limit: Enter a whole number."
    )
    errors = {
        "password": [
            ErrorDetail("This password is too short.", code="password_too_short"),
            ErrorDetail("This password is too common.", code="password_too_common"),
        ]
    }
    assert _validation_detail(errors) == "Password: This password is too short. This password is too common."


def test_validation_detail_counts_problems_past_three():
    """Only the first three fields are spelled out; the rest are counted."""
    errors = {f"field_{n}": [ErrorDetail("This field is required.", code="required")] for n in range(5)}
    assert _validation_detail(errors) == "Field 0 is required. Field 1 is required. Field 2 is required. (2 more)"


def test_json_parse_error_detail_says_the_body_is_not_json():
    """DRF's "JSON parse error - ..." becomes a sentence that keeps the parser's reason."""
    request = RequestFactory().post("/api/x/")
    exc = ParseError("JSON parse error - Expecting value: line 1 column 1 (char 0)")
    response = custom_exception_handler(exc, {"request": request})
    assert response.data["detail"] == "The request body is not valid JSON: Expecting value: line 1 column 1 (char 0)."


@override_settings(DEBUG=False)
def test_unknown_api_address_answers_with_problem_json():
    """Django's own 404 page is HTML; under /api/ the body has the API's error format."""
    response = Client().get("/api/does-not-exist/")
    assert response.status_code == 404
    body = json.loads(response.content)
    assert body["code"] == "NOT_FOUND"
    assert body["detail"] == "This API address does not exist."
    assert body["instance"] == "/api/does-not-exist/"

    outside = Client().get("/does-not-exist/")
    assert outside.status_code == 404
    assert not outside["Content-Type"].startswith("application/json")


def test_server_error_outside_drf_answers_with_problem_json_under_api():
    """A crash outside DRF (in middleware, say) under /api/ gets the API's error format."""
    response = server_error(RequestFactory().get("/api/x/"))
    assert response.status_code == 500
    body = json.loads(response.content)
    assert body["code"] == "INTERNAL_SERVER_ERROR"
    assert body["detail"] == SERVER_ERROR_DETAIL

    outside = server_error(RequestFactory().get("/admin/x/"))
    assert outside.status_code == 500
    assert not outside["Content-Type"].startswith("application/json")
