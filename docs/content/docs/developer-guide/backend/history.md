+++
title = "History"
date = "2025-03-05T12:55:52+01:00"
draft = false
aliases = ["logging-observability"]
weight = 12
+++

CRADLE records key actions across the backend as history events. The `history`
app uses Django content types to attach an event to any object and propagates
events to related objects.

## Architecture overview

### HistoryEvent model

Each event includes the `CradleUser` who performed the action, the event type
(`create`, `delete`, `edit`, `fetch`, `login`, `publish`, `unpublish`, `share`), the content object the event
relates to, optional details, a timestamp, and an optional reference to the
event that triggered it (`src_event`).

### LoggableModelMixin

Models can use `LoggableModelMixin` to record create, delete, edit, and fetch
events through `log_create()`, `log_delete()`, `log_edit()`, and `log_fetch()`.
Create, edit, and delete events also propagate to related objects that use the
mixin; fetch events do not.

### API, filtering, and admin integration

`HistoryListView` exposes history at `/history/` with filtering
for event type, user, timestamp range, content type, and object ID. With
`object_id`, every event of that object is listed, and `source` narrows them to
its own events (`own`) or those copied from linked objects (`linked`). A copy
is saved as an `edit` with its source event in `src_event` and is shown as that
source, so `type` and `search` match it by the source's type, content type, and
object ID. With
`user` and no object, the user's original events are listed, not their copies.
Each event carries `object_label` (a note's title, an entry's or team's name, a
username, an entry class's subtype), `revision` (the note revision a note
create or edit made) and, when its details point at a note revision, `changes`
(lines added and removed). Notes from before revisions got a first revision
holding their content then, while their events kept patches; the last such
event of a note made that content, so its `revision` is the first revision and
it can be marked as the current version or restored. Events are
indexed on `(content_type, object_id)` for per-object history. A note's own
history is listed by `/history/` too (below). History events are read-only
in Django admin.

## Note history

A note's history page lists its events from `/history/` (`content_type=note`,
`object_id`), newest first: edits, opens, sharing changes, publishing and
unpublishing, searched like any other history. An edit expands to the diff of the version it made and,
with write access, can restore that version; the rows form a chain, on which
the edit that made the current version is highlighted. An entity's History section
shows the same chain.

Admins see all history. Other users can list one entry's or note's history when
they can read it, or their own actions (`user` set to their username); anything
else is refused. They see only events about notes and entries they can read (or
about themselves): a note's create or edit only when they may see the version it
made, older edits that hold a patch not at all, a draft-era open or sharing
change only while the note is still a draft or to whoever made it, and a copy
on a linked object only when its source passes too.

### Events recorded on notes

| Action                                                                | Event                                                                                                                                 | Propagated to linked entries                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Create (published or draft)                                           | `create`, details `{"revision": "<id>"}`                                                                                              | Yes (drafts link none)                                   |
| Edit: each user's first save in a version                             | `edit`, details `{"revision": "<id>"}`                                                                                                | Yes (drafts link none)                                   |
| Publish / unpublish                                                   | `publish` / `unpublish`                                                                                                               | Yes; unpublish is logged before the entries are unlinked |
| Delete (API and Django admin)                                         | `delete`                                                                                                                              | Yes, logged before the note is deleted                   |
| Open (published or draft)                                             | `fetch`, via `POST /notes/{note_id}/open/`, at most once per user per note and state every 30 minutes; details `fleeting` for a draft | No                                                       |
| Share a draft: create or revoke a link, join, change or remove access | `share`, details such as `created a read share link` or `stopped sharing with bob` (never a token)                                    | No                                                       |

The note page calls the open endpoint once when it shows a note. Everyone who
can read the note sees its opens and sharing changes in the history. Like a
draft's versions, though, opens made while the note was a draft and all sharing
changes show only while the note is still a draft, or to the user who made them.

### Note revisions

Note content history is kept separately from events, in the `NoteRevision`
model (`notes/revisions.py`). It follows git's model: each revision is a full
snapshot of the content with a pointer to its parent, and diffs are computed
when read, in unified diff format.

- Every content change is recorded with `record_revision(note, user)`: the
  processing pipeline, fleeting-note edits, live-editing saves and admin edits
  all call it.
- A save merges into the latest revision, up to an hour after the revision
  began, when it comes within 10 minutes of the previous save and the user is
  one of the revision's authors, or within 2 minutes when they are not. People
  typing in the same live session therefore share one revision, and each of
  them is listed in its `authors`. A later edit by someone else, a system edit,
  or a restore starts a new revision.
- Note create and edit events store `{"revision": "<id>"}` in `details`. Each
  user's first save in a revision logs one event; their later saves merged into
  it do not. Events from before revisions existed store a diff-match-patch patch
  instead. The history search therefore no longer matches the text of new note
  edits.
- Diffs and line counts come from git's diff engine (libgit2, via pygit2),
  which stays fast and accurate on notes that repeat lines (tables); difflib's
  heuristics report whole tables as changed there.
- Reading a note does not grant access to all of its revisions, because an old
  revision may link entities the note no longer links. Published revisions
  require the reader to cover the access vector the note had then; draft
  revisions are visible only while the note is a draft; users always see the
  revisions they wrote.

The API is under `/notes/{note_id}/revisions/`: list, detail (with content),
`diff/` (optionally against `?base=<revision id>`) and `restore/`, which needs
write access and saves the old content as a regular edit. The list filters by
`author` (username), `status` (`fleeting` or `published`),
`updated_at_gte`/`updated_at_lte` and `search` (the content, in the query
language of the other searches).

## Usage examples

### Recording an event

```python
def create_object(request):
    instance = MyModel.objects.create(...)
    instance.log_create(request.user)
```

### Recording an event with details

```python
instance.log_edit(request.user, details="changed the description")
```
