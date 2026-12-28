+++
title = "History"
date = "2025-03-05T12:55:52+01:00"
draft = false
aliases = ["monitoring-logs"]
weight = 7
+++

CRADLE keeps a history of actions in the system. Each history event captures
the **user** who performed the action, the **object** affected, and the
**action** itself (create, edit, delete, publish, unpublish, open, or share).
It is shown in the **History** section of an entity, entry class, team, or user;
only admins see the section on entry classes, teams, and users. Anyone who can
read an entity sees its **History** section, and anyone who can read a note can open that
note's **History** view; both leave out what they cannot read, such as notes
they have no access to, versions that linked entities they cannot see, and,
once a draft is published, other users' opens and sharing changes from while
it was a draft.

## Propagation

History propagates across affected entities. For example, when a note
referencing an entity is created, an edit event for that entity is recorded.
This provides a consistent audit trail across related objects.

On an entity or entry class, the **History** section lists both its own events and
those of the objects linked to it. Type `source:own` in the search bar to see
only the object's own events, or `source:linked` to see only those of linked
objects.
