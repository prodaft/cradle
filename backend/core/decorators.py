"""Celery task decorators for distributed locking and debouncing.

Provides redis_lock (a Redis lock to hold with ``with``), distributed_lock (that lock around a task) and
debounce_task (debounce Celery task execution within a time window).
"""

import functools
import hashlib
import inspect
import json

import redis
from celery import current_task
from django.conf import settings
from django.db import close_old_connections


def redis_lock(lock_name, timeout=3600, expire=7200):
    """The Redis lock ``lock_name``, the one ``distributed_lock`` takes; ``with`` holds it for the block.

    Args:
        lock_name: Name of the lock.
        timeout: Seconds to wait for the lock; ``with`` then raises ``redis.exceptions.LockError``.
        expire: Seconds after which a held lock expires, so a crashed worker cannot hold it forever.
    """
    # The "lock:" prefix matches the keys of the python-redis-lock package used before.
    return redis.Redis.from_url(settings.REDIS_URL).lock(f"lock:{lock_name}", timeout=expire, blocking_timeout=timeout)


def distributed_lock(lock_name_template, timeout=3600, retry_countdown=60, expire=7200, max_retries=3):
    """Run the task under a Redis lock named from its arguments; retry the task if the lock stays taken.

    Args:
        lock_name_template: Lock name template filled from the task's arguments (e.g. "task_{arg_name}").
        timeout: Seconds to wait for the lock before scheduling a retry.
        retry_countdown: Delay in seconds before that retry.
        expire: Seconds after which a held lock expires, so a crashed worker cannot hold it forever.
        max_retries: Maximum number of retries if the lock cannot be acquired.
    """

    def decorator(task_func):
        signature = inspect.signature(task_func)

        @functools.wraps(task_func)
        def wrapper(*args, **kwargs):
            try:
                lock_name = lock_name_template.format(**signature.bind_partial(*args, **kwargs).arguments)
                lock = redis_lock(lock_name, timeout, expire)
                if lock.acquire():
                    try:
                        return task_func(*args, **kwargs)
                    finally:
                        lock.release()
                else:
                    retries = getattr(current_task.request, "retries", 0)
                    if retries < max_retries:
                        current_task.retry(countdown=retry_countdown)
                    else:
                        raise Exception("Max retries reached for distributed lock")
            finally:
                close_old_connections()

        return wrapper

    return decorator


def debounce_task(timeout):
    """A decorator for Celery tasks to debounce calls.

    Normally, the first call schedules the task for execution after `timeout` seconds.
    Later calls with the same arguments within the debounce window are ignored; calls with
    different arguments are debounced separately, so none of them is lost.

    Pass `force=True` as a keyword argument to bypass the debounce and schedule the task immediately.

    How it works:
      - On the first call, a unique key (based on the task name and arguments) is set in Redis with an expiration
        equal to `timeout`. The task is then scheduled to run after the delay.
      - Subsequent calls during the timeout period find the key already exists, and so the task is not re-scheduled.
      - If `force=True` is provided, the task executes immediately and the debounce check is skipped.

    Example usage:

        from celery import shared_task

        @shared_task
        @debounce_task(timeout=120)
        def my_task(param):
            # Task logic here
            print("Executing task with", param)

        # Example calls:
        my_task.delay("a")                 # Schedules execution after 120 seconds.
        my_task.delay("a")                 # Ignored if called within 120 seconds.
        my_task.delay("b")                 # Different arguments: scheduled separately.
        my_task.delay("forced call", force=True) # Bypasses debounce and executes immediately.
    """

    def decorator(task):
        original_apply_async = task.apply_async

        @functools.wraps(task.apply_async)
        def debounced_apply_async(args=None, kwargs=None, **options):
            redis_client = redis.Redis.from_url(settings.REDIS_URL)
            force = options.pop("force", False)
            if force:
                return original_apply_async(args, kwargs, **options)

            call = json.dumps([list(args or ()), kwargs or {}], sort_keys=True, default=str)
            key = f"debounce:{task.name}:{hashlib.sha256(call.encode()).hexdigest()}"
            if redis_client.set(key, "1", nx=True, ex=timeout):
                options.setdefault("countdown", timeout)
                return original_apply_async(args, kwargs, **options)
            else:
                # The key exists, so the task was already scheduled; ignore this call.
                return None

        task.apply_async = debounced_apply_async
        return task

    return decorator
