"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  FileText,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
} from "@/components/ui/StateViews";
import {
  fetchBootstrapData,
  getCachedBootstrapSnapshot,
} from "@/lib/cache/client-store";
import { CLASSIFICATION_META, formatBytes, formatRelativeDate } from "@/lib/utils";
import type {
  AIProfile,
  KnowledgeClassification,
  KnowledgeDocument,
  KnowledgeItem,
  KnowledgeItemType,
  RetrievedKnowledge,
} from "@/types/domain";

export default function KnowledgeBasePage() {
  const [profiles, setProfiles] = useState<AIProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Upload state
  const [uploadClass, setUploadClass] =
    useState<KnowledgeClassification>("confirmed_fact");
  const [uploading, setUploading] = useState(false);

  // Manual item form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [itemType, setItemType] = useState<KnowledgeItemType>("fact");
  const [itemClass, setItemClass] =
    useState<KnowledgeClassification>("confirmed_fact");
  const [itemTitle, setItemTitle] = useState("");
  const [itemContent, setItemContent] = useState("");
  const [itemUrl, setItemUrl] = useState("");
  const [savingItem, setSavingItem] = useState(false);

  // Filter & semantic search state
  const [filterClass, setFilterClass] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<RetrievedKnowledge[] | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const pickProfile = (list: AIProfile[]) => {
      setProfiles(list);
      const urlId =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("profileId")
          : null;
      const chosen =
        (urlId && list.find((p) => p.id === urlId)?.id) || list[0]?.id || "";
      setSelectedProfileId((prev) => prev || chosen);
      if (!chosen) setLoading(false);
    };

    const cached = getCachedBootstrapSnapshot();
    if (cached) pickProfile(cached.profiles);

    const loadProfiles = async () => {
      try {
        const boot = await fetchBootstrapData();
        pickProfile(boot.profiles);
      } catch (err) {
        if (!cached) {
          setError(err instanceof Error ? err.message : "Network error loading profiles.");
          setLoading(false);
        }
      }
    };
    void loadProfiles();
  }, []);

  const loadKnowledge = useCallback(async () => {
    if (!selectedProfileId) return;
    setLoading(true);
    setError(null);
    try {
      const [itemsRes, docsRes] = await Promise.all([
        fetch(`/api/knowledge/items?profileId=${selectedProfileId}`),
        fetch(`/api/knowledge/documents?profileId=${selectedProfileId}`),
      ]);
      const itemsData = (await itemsRes.json()) as {
        items?: KnowledgeItem[];
        error?: string;
      };
      const docsData = (await docsRes.json()) as {
        documents?: KnowledgeDocument[];
        error?: string;
      };
      if (!itemsRes.ok) throw new Error(itemsData.error || "Failed to load items.");
      if (!docsRes.ok) throw new Error(docsData.error || "Failed to load documents.");

      setItems(itemsData.items ?? []);
      setDocuments(docsData.documents ?? []);
      setSearchResults(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load knowledge base.");
    } finally {
      setLoading(false);
    }
  }, [selectedProfileId]);

  useEffect(() => {
    void loadKnowledge();
  }, [loadKnowledge]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !selectedProfileId) return;

    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("profileId", selectedProfileId);
      formData.append("classification", uploadClass);

      const res = await fetch("/api/knowledge/upload", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        document?: KnowledgeDocument;
        error?: string;
      };
      if (!res.ok || !data.document) {
        setError(data.error || "Document upload failed.");
        return;
      }
      setDocuments((prev) => [data.document!, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error uploading document.");
    } finally {
      setUploading(false);
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfileId) return;
    setSavingItem(true);
    setError(null);

    try {
      const res = await fetch("/api/knowledge/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: selectedProfileId,
          itemType,
          classification: itemClass,
          title: itemTitle,
          content: itemContent,
          sourceUrl: itemUrl || null,
        }),
      });
      const data = (await res.json()) as { item?: KnowledgeItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || "Failed to save knowledge item.");
        return;
      }
      setItems((prev) => [data.item!, ...prev]);
      setItemTitle("");
      setItemContent("");
      setItemUrl("");
      setShowAddForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error saving item.");
    } finally {
      setSavingItem(false);
    }
  };

  const handleUpdateItemClass = async (
    itemId: string,
    classification: KnowledgeClassification
  ) => {
    const res = await fetch(`/api/knowledge/items/${itemId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classification }),
    });
    if (res.ok) {
      const data = (await res.json()) as { item: KnowledgeItem };
      setItems((prev) => prev.map((i) => (i.id === itemId ? data.item : i)));
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    const res = await fetch(`/api/knowledge/items/${itemId}`, { method: "DELETE" });
    if (res.ok) {
      setItems((prev) => prev.filter((i) => i.id !== itemId));
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    const res = await fetch(`/api/knowledge/documents/${docId}`, { method: "DELETE" });
    if (res.ok) {
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim() || !selectedProfileId) return;
    setSearching(true);
    setError(null);
    try {
      const res = await fetch("/api/knowledge/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: selectedProfileId,
          query: searchQuery.trim(),
          limit: 8,
        }),
      });
      const data = (await res.json()) as {
        results?: RetrievedKnowledge[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Search failed.");
        return;
      }
      setSearchResults(data.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error searching knowledge.");
    } finally {
      setSearching(false);
    }
  };

  const filteredItems =
    filterClass === "all"
      ? items
      : items.filter((i) => i.classification === filterClass);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Base"
        description="Upload documents and organize verified facts, FAQs, and approved wording strictly scoped to each AI profile."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="input-field w-56"
              aria-label="Select AI Profile"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedProfileId}
              onClick={() => setShowAddForm((v) => !v)}
              className="btn-primary"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              Add knowledge item
            </button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadKnowledge} />}

      {!selectedProfileId && !loading ? (
        <EmptyState
          icon={BookOpen}
          title="Create a profile first"
          description="Knowledge documents and facts are isolated per profile so context never leaks between different meetings or organizations."
          action={
            <Link href="/profiles?new=1" className="btn-primary">
              Create profile
            </Link>
          }
        />
      ) : loading ? (
        <LoadingState label="Loading profile knowledge base..." />
      ) : (
        <>
          {/* Upload + Semantic Search Bar */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-[var(--text-primary)]">Upload document</h2>
                <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                  PDF, DOCX, TXT, MD, CSV, JSON (max 15 MB)
                </span>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <select
                  value={uploadClass}
                  onChange={(e) =>
                    setUploadClass(e.target.value as KnowledgeClassification)
                  }
                  className="input-field sm:w-52"
                  aria-label="Upload classification"
                >
                  {Object.entries(CLASSIFICATION_META).map(([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  ))}
                </select>
                <label className="btn-secondary cursor-pointer flex-1 justify-center">
                  {uploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                  ) : (
                    <Upload className="h-4 w-4" strokeWidth={1.5} />
                  )}
                  <span>{uploading ? "Parsing & indexing..." : "Choose & upload file"}</span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json"
                    disabled={uploading}
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <form onSubmit={handleSemanticSearch} className="card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-[var(--text-primary)]">Test semantic retrieval</h2>
                {searchResults !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchResults(null);
                      setSearchQuery("");
                    }}
                    className="text-xs text-[var(--accent-text)] hover:underline"
                  >
                    Clear results
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ask a test question"
                  aria-label="Test retrieval query"
                  className="input-field"
                />
                <button type="submit" disabled={searching} className="btn-secondary shrink-0">
                  {searching ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                  ) : (
                    <Search className="h-4 w-4" strokeWidth={1.5} />
                  )}
                  Search
                </button>
              </div>
            </form>
          </div>

          {searchResults !== null && (
            <div className="card p-5 space-y-3">
              <h3 className="text-sm font-medium text-[var(--text-primary)]">
                Retrieved context (<span className="tabular-nums">{searchResults.length}</span> matches)
              </h3>
              {searchResults.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  No matching chunks or facts found for this query.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {searchResults.map((res, idx) => {
                    const meta = CLASSIFICATION_META[res.classification];
                    return (
                      <div
                        key={`${res.source_id}-${idx}`}
                        className="rounded-lg border border-border-subtle bg-surface-3 p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[var(--text-primary)]">{res.title}</span>
                          <div className="flex items-center gap-2">
                            {meta && (
                              <span
                                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                              >
                                {meta.shortLabel}
                              </span>
                            )}
                            <span className="font-mono tabular-nums text-[11px] text-[var(--text-muted)]">
                              score {res.score.toFixed(2)}
                            </span>
                          </div>
                        </div>
                        <p className="mt-1.5 text-xs text-[var(--text-secondary)] whitespace-pre-wrap">
                          {res.content}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Add Manual Knowledge Item */}
          {showAddForm && (
            <form onSubmit={handleCreateItem} className="card p-5 space-y-4">
              <h3 className="text-sm font-medium text-[var(--text-primary)]">Add knowledge entry</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="knowledge-item-type"
                    className="mb-1 block text-xs text-[var(--text-secondary)]"
                  >
                    Type
                  </label>
                  <select
                    id="knowledge-item-type"
                    value={itemType}
                    onChange={(e) => setItemType(e.target.value as KnowledgeItemType)}
                    className="input-field"
                  >
                    <option value="fact">Confirmed fact</option>
                    <option value="faq">FAQ</option>
                    <option value="approved_answer">Approved answer</option>
                    <option value="statistic">Verified statistic</option>
                    <option value="note">Note</option>
                    <option value="link">Important link</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="knowledge-item-class"
                    className="mb-1 block text-xs text-[var(--text-secondary)]"
                  >
                    Classification
                  </label>
                  <select
                    id="knowledge-item-class"
                    value={itemClass}
                    onChange={(e) =>
                      setItemClass(e.target.value as KnowledgeClassification)
                    }
                    className="input-field"
                  >
                    {Object.entries(CLASSIFICATION_META).map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="knowledge-item-url"
                    className="mb-1 block text-xs text-[var(--text-secondary)]"
                  >
                    Source URL (optional)
                  </label>
                  <input
                    id="knowledge-item-url"
                    type="url"
                    value={itemUrl}
                    onChange={(e) => setItemUrl(e.target.value)}
                    placeholder="https://..."
                    className="input-field"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="knowledge-item-title"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  Title / Question *
                </label>
                <input
                  id="knowledge-item-title"
                  required
                  value={itemTitle}
                  onChange={(e) => setItemTitle(e.target.value)}
                  placeholder="Title or question"
                  className="input-field"
                />
              </div>

              <div>
                <label
                  htmlFor="knowledge-item-content"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  Details / Verified Answer *
                </label>
                <textarea
                  id="knowledge-item-content"
                  required
                  rows={3}
                  value={itemContent}
                  onChange={(e) => setItemContent(e.target.value)}
                  placeholder="Verified facts, numbers, or approved phrasing"
                  className="input-field"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingItem} className="btn-primary">
                  {savingItem && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
                  Save entry
                </button>
              </div>
            </form>
          )}

          {/* Uploaded Documents */}
          <section className="space-y-3">
            <h2 className="text-sm font-medium text-[var(--text-primary)]">
              Uploaded documents (<span className="tabular-nums">{documents.length}</span>)
            </h2>
            {documents.length === 0 ? (
              <div className="card-muted p-4 text-xs text-[var(--text-secondary)]">
                No documents uploaded for this profile yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {documents.map((doc) => {
                  const meta = CLASSIFICATION_META[doc.classification];
                  return (
                    <div
                      key={doc.id}
                      className="card flex items-center justify-between gap-3 p-4"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]" strokeWidth={1.5} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[var(--text-primary)]">{doc.file_name}</p>
                          <p className="tabular-nums text-xs text-[var(--text-muted)]">
                            {doc.file_type.toUpperCase()} · {formatBytes(doc.file_size)} ·{" "}
                            {doc.chunk_count} chunks · {doc.status}
                          </p>
                          {meta && (
                            <span
                              className={`mt-1.5 inline-block rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteDocument(doc.id)}
                        className="btn-ghost p-2 text-[var(--negative)] hover:bg-[var(--negative-muted)]"
                        aria-label={`Delete ${doc.file_name}`}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Manual Knowledge Items */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-[var(--text-primary)]">
                Classified facts &amp; notes (<span className="tabular-nums">{filteredItems.length}</span>)
              </h2>
              <select
                value={filterClass}
                onChange={(e) => setFilterClass(e.target.value)}
                className="input-field w-52 py-1.5 text-xs"
                aria-label="Filter by classification"
              >
                <option value="all">All classifications</option>
                {Object.entries(CLASSIFICATION_META).map(([key, meta]) => (
                  <option key={key} value={key}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </div>

            {filteredItems.length === 0 ? (
              <div className="card-muted p-6 text-center text-xs text-[var(--text-secondary)]">
                No knowledge entries match this filter.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredItems.map((item) => {
                  const meta = CLASSIFICATION_META[item.classification];
                  return (
                    <div key={item.id} className="card p-4 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">{item.title}</h3>
                            <span className="rounded-md border border-border-subtle bg-surface-3 px-1.5 py-0.5 text-[11px] capitalize text-[var(--text-muted)]">
                              {item.item_type.replaceAll("_", " ")}
                            </span>
                            {meta && (
                              <span
                                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                              >
                                {meta.label}
                              </span>
                            )}
                          </div>
                          <p className="tabular-nums text-[11px] text-[var(--text-muted)]">
                            Updated {formatRelativeDate(item.updated_at)}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <select
                            value={item.classification}
                            onChange={(e) =>
                              handleUpdateItemClass(
                                item.id,
                                e.target.value as KnowledgeClassification
                              )
                            }
                            className="input-field w-40 py-1 text-xs"
                            aria-label="Change classification"
                          >
                            {Object.entries(CLASSIFICATION_META).map(([key, m]) => (
                              <option key={key} value={key}>
                                {m.shortLabel}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(item.id)}
                            className="btn-ghost p-1.5 text-[var(--negative)] hover:bg-[var(--negative-muted)]"
                            aria-label={`Delete ${item.title}`}
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>

                      <p className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap">
                        {item.content}
                      </p>

                      {item.source_url && (
                        <a
                          href={item.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-xs text-[var(--accent-text)] hover:underline"
                        >
                          {item.source_url}
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
