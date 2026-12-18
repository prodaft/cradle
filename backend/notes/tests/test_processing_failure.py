"""A note must not stay PROCESSING after its processing task fails."""

import uuid
from unittest.mock import Mock, patch

from notifications.models import MessageNotification

from ..enums import NoteStatus
from ..models import Note
from ..pipeline.scheduler import TaskScheduler
from ..tasks import NOTE_PROCESSING_STEPS, note_processing_failed_task, process_note_task
from .utils import NotesTestCase


class NoteProcessingFailureTest(NotesTestCase):
    def test_failure_callback_marks_processing_note_invalid(self):
        note = Note.objects.create(author=self.user, content="x", status=NoteStatus.PROCESSING)

        note_processing_failed_task(note.id)

        note.refresh_from_db()
        self.assertEqual(note.status, NoteStatus.INVALID)
        self.assertTrue(note.status_message)

    def test_failure_callback_tells_who_saved_the_note(self):
        note = Note.objects.create(
            author=self.user, editor=self.user, title="Plan", content="x", status=NoteStatus.PROCESSING
        )

        note_processing_failed_task(note.id)

        self.assertEqual(
            list(MessageNotification.objects.filter(user=self.user).values_list("message", flat=True)),
            ['The note "Plan" could not be processed. Save it again to retry.'],
        )

    def test_failure_callback_keeps_other_statuses(self):
        note = Note.objects.create(author=self.user, content="x", status=NoteStatus.INVALID, status_message="kept")

        note_processing_failed_task(note.id)
        note_processing_failed_task(uuid.uuid4())  # deleted note: no error

        note.refresh_from_db()
        self.assertEqual(note.status_message, "kept")

    @patch("notes.pipeline.scheduler.process_note_task")
    def test_save_queues_one_processing_task_with_failure_callback(self, task):
        with self.captureOnCommitCallbacks(execute=True):
            note = TaskScheduler(self.user, content="hello").run_pipeline(validate=False)

        task.si.assert_called_once_with(note.id, self.user.id, list(NOTE_PROCESSING_STEPS))
        task.si.return_value.on_error.assert_called_once_with(note_processing_failed_task.si(note.id))
        task.si.return_value.apply_async.assert_called_once_with()

    @patch("core.decorators.close_old_connections")  # would close the test transaction's connection
    def test_deleted_note_is_not_retried(self, _close):
        for step in NOTE_PROCESSING_STEPS:
            with self.subTest(step=step), patch.object(process_note_task, "retry") as retry:
                with self.assertRaises(Note.DoesNotExist):
                    process_note_task(uuid.uuid4(), None, [step])
                retry.assert_not_called()

    @patch("core.decorators.close_old_connections")
    def test_transient_failure_is_retried(self, _close):
        with (
            patch.dict(NOTE_PROCESSING_STEPS, link_note_entities=Mock(side_effect=ConnectionError)),
            patch.object(process_note_task, "retry", side_effect=RuntimeError("retried")) as retry,
        ):
            with self.assertRaisesMessage(RuntimeError, "retried"):
                process_note_task(uuid.uuid4(), None, ["link_note_entities"])

        self.assertIsInstance(retry.call_args.kwargs["exc"], ConnectionError)
