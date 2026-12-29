"""process_note_task runs every processing step of a saved note in one task."""

from unittest.mock import patch

from entries.enums import RelationReason
from entries.models import Entry
from user.models import UserRoles

from ..enums import NoteStatus
from ..pipeline.scheduler import TaskScheduler
from ..tasks import process_note_task
from .utils import NotesTestCase


class ProcessNoteTaskTest(NotesTestCase):
    @patch("entries.tasks.refresh_edges_materialized_view.apply_async")
    @patch("core.decorators.close_old_connections")  # would close the test transaction's connection
    def test_saved_note_is_processed_in_one_task(self, _close, refresh):
        self.user.role = UserRoles.ADMIN
        self.user.save(update_fields=["role"])
        case = Entry.objects.create(name="c1", entry_class=self.entryclass1)
        scheduler = TaskScheduler(self.user, content="---\ntitle: Plan\n---\n[[case:c1|harbor]] [[ip:1.1.1.1]]")
        with self.captureOnCommitCallbacks(execute=False):
            note = scheduler.run_pipeline()

        process_note_task(note.id, self.user.id, scheduler.steps_to_run)

        note.refresh_from_db()
        self.assertEqual(note.status, NoteStatus.HEALTHY)
        self.assertEqual(note.title, "Plan")
        ip = Entry.objects.get(name="1.1.1.1", entry_class=self.entryclass_ip)
        self.assertTrue(note.relations.filter(reason=RelationReason.NOTE, e1=case, e2=ip).exists())
        self.assertTrue(note.relations.filter(reason=RelationReason.ALIAS, e1=case).exists())
        refresh.assert_called_once_with()
