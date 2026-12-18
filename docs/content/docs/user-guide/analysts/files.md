+++
title = "Files and Evidence"
date = "2025-03-05T12:55:52+01:00"
draft = false
weight = 5
+++

CRADLE lets you attach evidence directly to notes and treat it as first-class
graph data. Files you upload become entries, so they can be linked,
searched, and connected to related artifacts.

## Add files to a note
Use the file picker in the editor or paste directly from the clipboard. Uploaded
files are listed in the note's **Files** section, which the paperclip button at
the top of the note opens beside the editor. There you can insert a reference
into the note, copy a reference, or delete the file. All uploaded files can also
be browsed in the `Files` panel.

## File dashboards
Click a file in the `Files` panel, or in a dashboard's `Files` tab, to open its
dashboard. It shows the file's size, type and hashes, and has a download button.
The `Notes` tab lists the notes holding the file or a copy of it (same SHA-256),
and `Entries` lists the entities and artifacts referenced in those notes.
To jump straight to the note a file was uploaded to, use `Open note` in the
row's actions menu.

## Files in the graph
Every uploaded file is automatically added to the graph as an entry, linked to
the entities referenced in its note. Files below a configured size threshold
are also hashed, and their hash entries are linked to the same entities.

## Render images inline
If a file is an image, it renders in the note when you prepend its reference
with an exclamation mark, for example `![image][image.png]`.

## Storage and limits
Upload limits and total storage are set by system configuration and are the same
for every user except administrators, who have no limit. If you hit a limit,
contact an administrator to adjust settings.
