"""URL routing for LSP API (types, completion trie)."""

from django.urls import path

from .views import CompletionTrie, LspEntryClasses

urlpatterns = [
    path("entry-classes/", LspEntryClasses.as_view(), name="lsp_entry_classes_view"),
    path("trie/", CompletionTrie.as_view(), name="completion_trie_view"),
]
