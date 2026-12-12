"""Custom exception handler for CRADLE API.

This module provides a custom exception handler that formats all errors according to
RFC 9457 (Problem Details for HTTP APIs) and integrates with DRF Spectacular for
automatic OpenAPI documentation.
"""

import logging

from django.conf import settings
from django.http import JsonResponse
from django.utils import timezone
from django.utils.text import capfirst
from rest_framework.exceptions import ParseError, Throttled
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.response import Response
from rest_framework.settings import api_settings
from rest_framework.views import exception_handler

from .exceptions import CoreErrorCodes, CradleAPIException, ErrorCode

logger = logging.getLogger(__name__)

SERVER_ERROR_DETAIL = (
    "Something went wrong on the server. Try again, and contact an administrator if it keeps happening."
)
_VALIDATION_ERROR_DETAIL = "Some values could not be accepted."
_MISSING_VALUE_CODES = frozenset({"required", "blank", "null"})
_MAX_VALIDATION_PROBLEMS = 3
_JSON_PARSE_ERROR_PREFIX = "JSON parse error - "


def problem_payload(error_code: ErrorCode, detail: str, request=None) -> dict:
    """RFC 9457 body for ``error_code``."""
    payload = {
        "type": error_code.type_uri,
        "title": error_code.title,
        "status": error_code.status_code,
        "code": error_code.code,
        "detail": detail,
        "timestamp": timezone.now().isoformat(),
    }
    if request:
        payload["instance"] = request.path
    return payload


def problem_response(request, error_code: ErrorCode, detail: str) -> JsonResponse:
    """RFC 9457 response for Django's own error handlers, which run outside DRF."""
    return JsonResponse(problem_payload(error_code, detail, request), status=error_code.status_code)


def custom_exception_handler(exc, context):
    """Custom exception handler for DRF that formats all errors according to RFC 9457.

    This handler processes all exceptions and returns a standardized error response format:
    {
        "type": "/errors/<kebab-case-type-suffix>",
        "title": "<ErrorCode.title>",
        "status": 400,
        "detail": "Detailed error message",
        "instance": "/api/endpoint",
        "timestamp": "<ISO 8601 datetime>",
        "code": "<ErrorCode.name>",  # UPPER_SNAKE_CASE, e.g. VALIDATION_ERROR
        "errors": {...}  # Only for validation errors
    }

    Args:
        exc: The exception that was raised.
        context: Context information about the request.

    Returns:
        Response: RFC 9457 JSON for handled DRF errors, or for unhandled exceptions a 500
        problem-details body (so clients do not receive Django's HTML error page).
    """
    # Call DRF's default exception handler first to get the standard error response
    response = exception_handler(exc, context)

    # If DRF didn't handle it, log and return JSON 500 (Django would otherwise return HTML).
    if response is None:
        request = context.get("request")
        logger.exception(
            "Unhandled exception in API",
            extra={
                "path": getattr(request, "path", None),
                "method": getattr(request, "method", None),
            },
        )
        err = CoreErrorCodes.INTERNAL_SERVER_ERROR
        payload = problem_payload(err, str(exc) if settings.DEBUG else SERVER_ERROR_DETAIL, request)
        return Response(payload, status=err.status_code)

    request = context.get("request")

    # Build the RFC 9457 compliant error response
    error_response = {
        "status": response.status_code,
        "timestamp": timezone.now().isoformat(),
    }

    # Handle CradleAPIException (our custom exceptions)
    if isinstance(exc, CradleAPIException):
        error_response.update(
            {
                "type": exc.get_error_type_uri(),
                "title": exc.get_error_title(),
                "code": exc.get_error_code(),
                "detail": _format_exception_detail(exc.detail, exc.get_error_title),
            }
        )

    # Handle DRF ValidationError
    elif isinstance(exc, DRFValidationError):
        error_response.update(
            {
                "type": CoreErrorCodes.VALIDATION_ERROR.type_uri,
                "title": CoreErrorCodes.VALIDATION_ERROR.title,
                "code": CoreErrorCodes.VALIDATION_ERROR.code,
                "detail": _validation_detail(exc.detail),
                "errors": response.data,
            }
        )

    # Handle other DRF exceptions
    else:
        # Map status codes to appropriate error types
        error_code = _get_error_code_for_status(response.status_code)
        error_response.update(
            {
                "type": error_code.type_uri,
                "title": error_code.title,
                "code": error_code.code,
                "detail": _status_error_detail(exc, response.data),
            }
        )

    # Add instance path if request is available
    if request:
        error_response["instance"] = request.path

    # Replace response data with our standardized format
    response.data = error_response

    return response


def _format_exception_detail(detail, fallback):
    """Format exception detail for RFC 9457 response.

    Handles None (uses fallback), list (takes first element), and string.
    """
    if detail is None:
        return fallback()
    if isinstance(detail, list):
        return str(detail[0]) if detail else fallback()
    return str(detail)


_STATUS_TO_ERROR_CODE = {
    400: CoreErrorCodes.BAD_REQUEST,
    401: CoreErrorCodes.UNAUTHENTICATED,
    403: CoreErrorCodes.PERMISSION_DENIED,
    404: CoreErrorCodes.NOT_FOUND,
    405: CoreErrorCodes.METHOD_NOT_ALLOWED,
    406: CoreErrorCodes.NOT_ACCEPTABLE,
    415: CoreErrorCodes.UNSUPPORTED_MEDIA_TYPE,
    429: CoreErrorCodes.TOO_MANY_REQUESTS,
}


def _get_error_code_for_status(status_code: int):
    """Map HTTP status code to appropriate CoreErrorCode. 5xx uses INTERNAL_SERVER_ERROR."""
    if status_code >= 500:
        return CoreErrorCodes.INTERNAL_SERVER_ERROR
    return _STATUS_TO_ERROR_CODE.get(status_code, CoreErrorCodes.BAD_REQUEST)


def _validation_detail(detail) -> str:
    """One sentence per field, naming it by its label, so the message reads on its own."""
    problems = [_validation_sentence(path, messages) for path, messages in _validation_problems(detail, ())]
    if not problems:
        return _VALIDATION_ERROR_DETAIL
    shown = " ".join(problems[:_MAX_VALIDATION_PROBLEMS])
    hidden = len(problems) - _MAX_VALIDATION_PROBLEMS
    return f"{shown} ({hidden} more)" if hidden > 0 else shown


def _validation_problems(detail, path: tuple):
    """Each field's path with its messages; list items of nested serializers get their index in the path."""
    if isinstance(detail, dict):
        for key, value in detail.items():
            yield from _validation_problems(value, (*path, key))
    elif isinstance(detail, list):
        if messages := [item for item in detail if not isinstance(item, (dict, list))]:
            yield path, messages
        for index, item in enumerate(detail):
            if isinstance(item, (dict, list)):
                yield from _validation_problems(item, (*path, index))
    elif detail is not None:
        yield path, [detail]


def _validation_sentence(path: tuple, messages: list) -> str:
    label = _field_label(path)
    text = " ".join(str(message) for message in messages)
    if not label:
        return text
    if all(getattr(message, "code", None) in _MISSING_VALUE_CODES for message in messages):
        return f"{label} is required."
    return f"{label}: {text}"


def _field_label(path: tuple) -> str:
    """``("relations", 0, "src_id")`` -> ``"Relations 1 src id"``; ``"files.upload_limit"`` -> ``"Files upload limit"``."""
    parts = []
    for segment in path:
        if isinstance(segment, int):
            parts.append(str(segment + 1))
        elif segment != api_settings.NON_FIELD_ERRORS_KEY:
            parts.extend(name.replace("_", " ").strip() for name in str(segment).split("."))
    return capfirst(" ".join(part for part in parts if part))


def _status_error_detail(exc, data) -> str:
    if isinstance(exc, Throttled):
        return _throttled_detail(exc)
    detail = _get_detail_from_response(data)
    if isinstance(exc, ParseError) and detail.startswith(_JSON_PARSE_ERROR_PREFIX):
        return f"The request body is not valid JSON: {detail.removeprefix(_JSON_PARSE_ERROR_PREFIX)}."
    return detail


def _throttled_detail(exc: Throttled) -> str:
    """Say how long to wait; DRF has already rounded ``wait`` up to whole seconds."""
    if exc.wait is None:
        return "Too many requests. Try again later."
    seconds = max(1, exc.wait)
    return f"Too many requests. Try again in {seconds} second{'' if seconds == 1 else 's'}."


def _get_detail_from_response(data):
    """Extract detail message from response data.

    Args:
        data: Response data (can be string, dict, list, or None).

    Returns:
        str: Detail message.
    """
    if isinstance(data, str):
        return data
    elif isinstance(data, dict):
        for key in ("detail", "error"):
            if key in data:
                val = data[key]
                if isinstance(val, list):
                    return str(val[0]) if val else "An error occurred"
                return str(val) if val is not None else "An error occurred"
        for value in data.values():
            if isinstance(value, str):
                return value
            if isinstance(value, list) and len(value) > 0:
                return str(value[0])
        return "An error occurred"
    elif isinstance(data, list) and len(data) > 0:
        return str(data[0])
    return "An error occurred"
