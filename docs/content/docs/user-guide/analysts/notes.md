+++
title = "Notes and Knowledge Capture"
date = "2025-03-05T12:55:52+01:00"
draft = false
weight = 2
+++

CRADLE notes capture analyst thinking and connect evidence as you write. As you
link entries, CRADLE builds a graph that appears in dashboards and the graph
explorer.

Notes are composed using extended markdown with syntax highlighting and
live preview.

## Note syntax

CRADLE extends standard markdown with features for linking entries.

### Basic markdown support
CRADLE supports headers (`#`, `##`, `###`), bulleted and numbered lists, text
formatting (bold, italic, strikethrough), inline and block code, links and
images, tables, and blockquotes.

### Entity and artifact linking
Use double brackets to link entries by subtype. A basic link looks like
`[[subtype:value]]`, for example `[[case:PTI-42]]` or `[[ip:1.1.1.1]]`. To
display an alias, use `[[subtype:value|alias]]`, for example
`[[ip:1.1.1.1|C2 IP]]`. Linking an entity with an alias also creates an `alias`
entry in the graph, and the entity is linked to that alias node. Aliases on
artifacts are shown in the note but not linked in the graph. When adding
links in tables, escape the alias separator, for example `[[ip:1.1.1.1\|C2 IP]]`.

### Link dates
If you need link dates to remain stable across note edits, add a date
suffix right after the link, with no space, in `(DD-MM-YYYY)` format. CRADLE
can add these dates automatically.

Example: `[[ip:1.1.1.1]](25-12-2025)`.

### Graph exclusions
Prefix a link with `~` to keep it out of the graph while still mentioning it
in the note.

Example: `~[[domain:example.com]]`.

### Best practices
Use aliases to improve readability, keep notes concise since CRADLE aggregates
them under related entries, and save work in progress as fleeting notes until
you are ready to publish.

## Adding and referencing files in notes

CRADLE supports multiple file attachments. Upload size is limited by system
settings and may be overridden per user by an administrator. Storage bucket
size also applies.

Files can be uploaded using the file selection button in the editor or by
pasting from the clipboard. Uploaded files are listed in the note's **Files**
section, which the paperclip button at the top of the note opens beside the
editor. From there you can insert references, copy references, or delete files.

If a file is an image, it renders in the note when you prepend its reference
with an exclamation mark, for example `![image][image.png]`.

## Role of notes in linking entries

Publishing a note triggers detection of entry links. Every artifact linked in
the note is connected to every entity linked in it, and the note itself appears
in the graph as a `note` node connected to those entities. Artifacts are not
connected to each other, and a note that links no entities adds no connections.

If an edit to a published note adds a link CRADLE can't use, such as an
unknown entry class or an entity that doesn't exist, the edit is still saved,
but the note is marked **Invalid**. Click **invalid links** in the editor's
bottom bar to open the **Issues** panel under the editor. It lists every problem
link with its line and what is wrong; filter it by kind of problem, step through
the links with the arrow buttons, or click one to jump to it. While editing, a
link can be fixed from its row: **Unlink** keeps only its text, and a mistyped
entry class offers **Change to** the class it most likely meant. Until the
problems are fixed, the note keeps the links it had at its last valid save.

## Fleeting notes

Fleeting notes are temporary drafts that auto-save as you type. They remain
private, are marked as drafts, and can be edited or deleted before publishing.
Fleeting notes support file attachments and sync across devices. Once you click
Publish, the note is added to the knowledge graph and becomes searchable.

The author of a published note can turn it back into a fleeting note with
Unpublish. The note is removed from the knowledge graph and becomes private to
its author until it is published again. A note cannot be unpublished while it
is still being processed.
