'use client';
import { AnimatedDialog } from '@/components/AnimatedDialog';
import { copyText } from '@/lib/clipboard';
import { useRetained } from '@/lib/useRetained';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import type { Editor as TiptapEditor } from '@tiptap/react';
import { AllSelection } from '@tiptap/pm/state';
import { onBackButtonPress } from '@tauri-apps/api/app';
import {
  ChevronRight,
  Info,
  History,
  GitCompareArrows,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  Heart,
  Import,
  RefreshCw,
  Trash2,
  UserRound,
  Settings2,
  X,
} from 'lucide-react';
import { TitleBar } from '@/components/TitleBar';
import type { MenuAction } from '@/components/AppMenuBar';
import { DocumentExplorerTree } from '@/components/DocumentExplorerTree';
import { DocumentMoveDialog } from '@/components/DocumentMoveDialog';
import { DocumentNavigation } from '@/components/DocumentNavigation';
import { DocumentHistoryModal } from '@/components/DocumentHistoryModal';
import { DocumentConflictsModal } from '@/components/DocumentConflictsModal';
import { documentPath } from '@/lib/documentNavigation';
import { ContextMenu, dismissContextMenu, type ContextMenuItem } from '@/components/ContextMenu';
import { InputModal } from '@/components/InputModal';
import { SearchModal } from '@/components/SearchModal';
import { WritingFontDialog } from '@/components/WritingFontDialog';
import { parseMarkdownLists, textParagraphs } from '@/lib/markdownLists';
import { useTheme } from '@/components/ThemeProvider';
import { useToast } from '@/components/ToastProvider';
import {
  createDocument,
  ensureWorkspaceInitialized,
  getAppState,
  getCachedAccountScope,
  getDocument,
  importLegacyWorkspace,
  listDocuments,
  listTags,
  moveDocument,
  saveDocument,
  permanentlyDeleteDocument,
  setDocumentStatus,
  toggleFavorite,
  type AppState,
  type DocumentRecord,
  type DocumentSummary,
  type TagRecord,
} from '@/lib/api';
import { exportToDOCX, exportToMarkdown, exportToPDF, saveMarkdownExport, shareExportFile } from '@/lib/export';
import { runSupabaseSync } from '@/lib/supabaseSync';
import { documentDrafts } from '@/lib/documentDrafts';
import {
  getThemeAccentBgColor,
  getThemeAccentColor,
  getThemeBgColor,
  getThemeBorderColor,
  getThemeMutedColor,
  getThemeSurfaceColor,
  getThemeTextColor,
} from '@/lib/themeStyles';
import { AppLink, useRouter } from '@/lib/router';
import type { ThemeId } from '@/lib/themes';
import { isMobile } from '@/lib/platform';
import { isTauriRuntime } from '@/lib/tauriWindow';
import { DesktopHomeShell } from './home/DesktopHomeShell';
import { MobileHomeShell } from './home/MobileHomeShell';
import { MobileSheet } from '@/components/MobileSheet';
import { MobileDocumentEditor } from './home/MobileDocumentEditor';
import { DesktopDocumentEditor } from './home/DesktopDocumentEditor';
import { letterNode, letterText, readLetter, type LetterpressRequest } from '@/lib/letterpress/document';
import { createLetter, parseLetter, type LetterDesign } from '@/lib/letterpress/model';
import { createDialogue, dialogueText } from '@/lib/dialogue/model';
import { createStoryRoll, storyRollNode, storyRollText } from '@/lib/storyRoll/model';

const LetterpressStudio = React.lazy(() => import('@/components/LetterpressStudio'));

type StatusFilter = 'active' | 'favorites' | 'trashed';

function parseContent(raw: string): JSONContent {
  try {
    return JSON.parse(raw) as JSONContent;
  } catch {
    return { type: 'doc', content: [{ type: 'paragraph', content: [] }] };
  }
}

function extractPlainText(node?: JSONContent): string {
  if (!node) return '';
  if (node.type === 'storyRoll') return storyRollText(node) + '\n';
  if (node.type === 'dialogue' || node.type === 'dialogueLine') return dialogueText(node);
  if (node.type === 'letterpress') return letterText(readLetter(node));
  if (node.type === 'text') return node.text ?? '';
  return (node.content ?? []).map(extractPlainText).join('');
}

function replaceTextInContent(node: JSONContent, findValue: string, replaceValue: string): JSONContent {
  if (node.type === 'text' && node.text) {
    return {
      ...node,
      text: node.text.split(findValue).join(replaceValue),
    };
  }

  if (!node.content) {
    return node;
  }

  return {
    ...node,
    content: node.content.map((child) => replaceTextInContent(child, findValue, replaceValue)),
  };
}

function documentDisplaySegments(document: DocumentSummary | DocumentRecord | null): string[] {
  if (!document) return [];
  return [document.title].map((segment) => segment.trim()).filter(Boolean);
}

function documentLeafTitle(document: DocumentSummary | DocumentRecord | null): string {
  const segments = documentDisplaySegments(document);
  return segments[segments.length - 1] ?? document?.title ?? 'Untitled';
}

function formatTimestamp(value?: string | null): string {
  if (!value) return '尚未记录';
  return new Date(value).toLocaleString();
}

function buildTaggedTreeScope(
  documents: DocumentSummary[],
  selectedTag: string | null,
  selectedStatus: StatusFilter
): DocumentSummary[] {
  const statusMatchedDocuments = documents.filter((document) => {
    if (selectedStatus === 'active') {
      return document.status === 'active';
    }
    if (selectedStatus === 'trashed') {
      return document.status === 'trashed' || document.status === 'archived';
    }
    return document.node_kind === 'document' && document.status === 'active' && document.is_favorite;
  });

  if (selectedStatus === 'favorites') {
    return statusMatchedDocuments
      .filter(document => !selectedTag || document.tags.includes(selectedTag))
      .sort((left, right) => left.title.localeCompare(right.title, 'zh-Hans-CN'));
  }
  if (!selectedTag) return statusMatchedDocuments;

  const byId = new Map(documents.map((document) => [document.id, document]));
  const includedIds = new Set<string>();

  for (const document of statusMatchedDocuments) {
    if (document.node_kind !== 'document' || !document.tags.includes(selectedTag)) {
      continue;
    }

    includedIds.add(document.id);
    let parentId = document.parent_id;
    let guard = 0;
    while (parentId && guard < 16) {
      includedIds.add(parentId);
      parentId = byId.get(parentId)?.parent_id ?? null;
      guard += 1;
    }
  }

  return statusMatchedDocuments.filter((document) => includedIds.has(document.id));
}

function ExplorerSection({
  title,
  count,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const accent = getThemeAccentColor(theme);
  const accentBg = getThemeAccentBgColor(theme);
  const muted = getThemeMutedColor(theme);

  return (
    <section className="border-b px-2 py-2" style={{ borderColor: `${getThemeBorderColor(theme)}80` }}>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left"
        style={{ color: muted }}
      >
        <div className="flex items-center gap-2">
          <ChevronRight size={12} className={`transition-transform ${expanded ? 'rotate-90' : ''}`} />
          <span className={`text-[10px] uppercase tracking-[0.24em] opacity-60 ${theme.uiFont}`}>{title}</span>
        </div>
        <span
          className="rounded-full px-1.5 py-0.5 text-[10px] opacity-70"
          style={{ backgroundColor: `${accentBg}55`, color: accent }}
        >
          {count}
        </span>
      </button>
      {expanded && <div className="mt-1">{children}</div>}
    </section>
  );
}

export default function HomePage() {
  const { theme, setTheme } = useTheme();
  const { navigate } = useRouter();
  const toast = useToast();
  const accent = getThemeAccentColor(theme);
  const border = getThemeBorderColor(theme);
  const surface = getThemeSurfaceColor(theme);
  const background = getThemeBgColor(theme);
  const accentBg = getThemeAccentBgColor(theme);
  const text = getThemeTextColor(theme);
  const muted = getThemeMutedColor(theme);

  const [appState, setAppState] = useState<AppState | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [selectedStatus, setSelectedStatus] = useState<StatusFilter>('active');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [currentDocument, setCurrentDocument] = useState<DocumentRecord | null>(null);
  const [content, setContent] = useState<JSONContent>({ type: 'doc', content: [{ type: 'paragraph', content: [] }] });
  const [documentTags, setDocumentTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isMobileLayout, setIsMobileLayout] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [explorerFolderId, setExplorerFolderId] = useState<string | null>(null);
  const [historyDocument, setHistoryDocument] = useState<DocumentRecord | null>(null);
  const [conflictsScope, setConflictsScope] = useState<string | null>(null);
  const [letterStudio, setLetterStudio] = useState<{ scope: string; id: string; design: LetterDesign; open: boolean; blockId: string; updating: boolean; position: number } | null>(null);
  const letterBusy = useRef(false);
  const letterSourceSnapshot = useRef('');
  const setLetterBusy = useCallback((busy: boolean) => { letterBusy.current = busy; }, []);
  const closeLetterStudio = useCallback((design: LetterDesign) => {
    if (!letterBusy.current) setLetterStudio(previous => previous ? { ...previous, design, open: false } : null);
  }, []);
  const historyBusy = useRef(false);
  const setHistoryBusy = useCallback((busy: boolean) => { historyBusy.current = busy; }, []);
  useEffect(() => {
    if (!appState) return;
    setHistoryDocument(current => current?.account_scope === appState.account_scope ? current : null);
    setConflictsScope(current => current === appState.account_scope ? current : null);
    setLetterStudio(current => current?.scope === appState.account_scope ? current : null);
  }, [appState?.account_scope]);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    explorer: true,
  });
  const [sidebarMenu, setSidebarMenu] = useState<{ x: number; y: number; items: ContextMenuItem[]; action: (action: string) => void } | null>(null);
  const [renameTarget, setRenameTarget] = useState<DocumentSummary | null>(null);
  const moveBusy = useRef(false);
  const [moveTarget, setMoveTarget] = useState<DocumentSummary | null>(null);
  const [editorInstance, setEditorInstance] = useState<TiptapEditor | null>(null);
  const letterSelection = useRef('');
  useEffect(() => {
    letterSelection.current = '';
    if (!editorInstance) return;
    // Read-only ProseMirror selections may exist only in the DOM. Preserve them
    // while a creation menu takes focus, and invalidate them on other actions.
    const capture = () => {
      if (editorInstance.isDestroyed) return;
      const selection = window.getSelection();
      const root = editorInstance.view.dom;
      if (selection?.anchorNode && selection.focusNode
        && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
        if (!selection.isCollapsed) letterSelection.current = selection.toString();
        else if (root.contains(document.activeElement)) letterSelection.current = '';
      }
    };
    const pointer = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-letterpress-menu]')) capture();
      else letterSelection.current = '';
    };
    document.addEventListener('selectionchange', capture);
    document.addEventListener('pointerdown', pointer, true);
    return () => {
      document.removeEventListener('selectionchange', capture);
      document.removeEventListener('pointerdown', pointer, true);
    };
  }, [editorInstance, currentDocument?.id, currentDocument?.account_scope]);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [showWritingFonts, setShowWritingFonts] = useState(false);
  const [replaceDialogOpen, setReplaceDialogOpen] = useState(false);
  const [replaceFindValue, setReplaceFindValue] = useState('');
  const [replaceNextValue, setReplaceNextValue] = useState('');
  const [mobilePropertyOpen, setMobilePropertyOpen] = useState(false);
  const [mobileTagEditorOpen, setMobileTagEditorOpen] = useState(false);
  const [mobileTagDeleteTarget, setMobileTagDeleteTarget] = useState<string | null>(null);
  const [mobileExportOpen, setMobileExportOpen] = useState(false);
  const shownHistory = useRetained(historyDocument), shownConflicts = useRetained(conflictsScope);
  const [mobileExportStatus, setMobileExportStatus] = useState<{
    format: 'pdf' | 'docx' | 'md';
    stage: 'generating' | 'sharing' | 'failed';
    message: string;
  } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMenuCloseSignal, setMobileMenuCloseSignal] = useState(0);
  const syncInFlightRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  const selectionIntentRef = useRef<string | null>(null);

  useEffect(() => {
    setExplorerFolderId(null);
    setHistoryDocument(null);
  }, [appState?.account_scope]);

  useEffect(() => {
    if (explorerFolderId && !documents.some(item => item.id === explorerFolderId && item.node_kind === 'folder')) {
      setExplorerFolderId(null);
    }
  }, [documents, explorerFolderId]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    void isMobile()
      .then(setIsMobileLayout)
      .catch(() => setIsMobileLayout(false));
  }, []);

  const refresh = useCallback(
    async (preferredId?: string | null) => {
      const [nextState, nextDocs, nextTags] = await Promise.all([getAppState(), listDocuments(), listTags()]);
      setAppState(nextState);
      setDocuments(nextDocs);
      setTags(nextTags);

      const desiredDocumentId = selectionIntentRef.current ?? preferredId ?? selectedIdRef.current;
      const preferredDocumentId = desiredDocumentId
        ? nextDocs.find((doc) => doc.id === desiredDocumentId && doc.node_kind === 'document')?.id ?? null
        : null;
      const fallbackId =
        preferredDocumentId ??
        nextDocs.find((doc) => doc.status === 'active' && doc.node_kind === 'document')?.id ??
        nextDocs.find((doc) => doc.node_kind === 'document')?.id ??
        null;

      if (fallbackId) {
        const detail = await getDocument(fallbackId);
        if (selectionIntentRef.current && selectionIntentRef.current !== fallbackId) return;
        if (detail && detail.node_kind === 'document') {
          selectionIntentRef.current = detail.id;
          setSelectedId(fallbackId);
          setCurrentDocument(detail);
          if (!documentDrafts.isDirty(detail.id)) {
            setContent(parseContent(detail.content_json));
            setDocumentTags(detail.tags);
          }
        }
      } else {
        selectionIntentRef.current = null;
        setSelectedId(null);
        setCurrentDocument(null);
        setContent({ type: 'doc', content: [{ type: 'paragraph', content: [] }] });
        setDocumentTags([]);
        setTagDraft('');
      }
    },
    []
  );

  const triggerAutoSync = useCallback(
    async (reason: string, force = false, preferredId?: string | null) => {
      try {
        const state = await getAppState();
        setAppState(state);

        const canSync =
          state.account_mode !== 'guest' &&
          Boolean(state.supabase.url) &&
          state.sync.auto_sync_enabled;
        if (!canSync || syncInFlightRef.current) {
          return;
        }

        const shouldPull =
          !state.sync.last_pulled_at ||
          Date.now() - new Date(state.sync.last_pulled_at).getTime() > 60_000;
        const shouldRun = force || state.sync.pending_jobs > 0 || shouldPull;
        if (!shouldRun) {
          return;
        }

        syncInFlightRef.current = true;
        const snapshot = await runSupabaseSync();
        await refresh(preferredId ?? selectedId);
        if (snapshot.conflict_copies) toast.info(`发现不同设备的修改，已保留 ${snapshot.conflict_copies} 份副本，可在文档属性中查看。`);
        setAppState((current) => (current ? { ...current, sync: snapshot } : current));
        console.info(`[sync] ${reason} completed`);
      } catch (error) {
        console.error(`[sync] ${reason} failed`, error);
        try {
          await refresh(preferredId ?? selectedId);
        } catch (refreshError) {
          console.error('[sync] refresh after failure failed', refreshError);
        }
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [refresh, selectedId, toast]
  );

  useEffect(() => {
    const init = async () => {
      try {
        await ensureWorkspaceInitialized();
        await refresh();
      } catch (error) {
        console.error(error);
        toast.error('初始化失败');
      } finally {
        setLoading(false);
      }
    };
    void init();
  }, [refresh, toast]);

  useEffect(() => {
    if (loading) return;

    const interval = window.setInterval(() => {
      void triggerAutoSync('interval');
    }, 90_000);

    const onFocus = () => void triggerAutoSync('focus');
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void triggerAutoSync('visible');
      }
    };
    const onOnline = () => void triggerAutoSync('online', true);

    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    void triggerAutoSync('init');

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loading, triggerAutoSync]);

  const filteredDocuments = useMemo(
    () => buildTaggedTreeScope(documents, selectedTag, selectedStatus),
    [documents, selectedStatus, selectedTag]
  );

  useEffect(() => {
    setExpandedFolders((current) => {
      if (current.size > 0) {
        return current;
      }
      return new Set(
        filteredDocuments.filter((document) => document.node_kind === 'folder').map((document) => document.id)
      );
    });
  }, [filteredDocuments]);

  const handleSelectDocument = useCallback(async (id: string, keepExplorerPosition = false) => {
    selectionIntentRef.current = id;
    try {
      if (selectedIdRef.current) await documentDrafts.flush(selectedIdRef.current);
      const detail = await getDocument(id);
      if (selectionIntentRef.current !== id || !detail || detail.node_kind !== 'document') return;
      selectedIdRef.current = id;
      setSelectedId(id);
      setCurrentDocument(detail);
      setContent(parseContent(detail.content_json));
      setDocumentTags(detail.tags);
      setTagDraft('');
      setHistoryDocument(null);
      if (!keepExplorerPosition) setExplorerFolderId(detail.parent_id);
      setSidebarOpen(false);
    } catch {
      if (selectionIntentRef.current === id) selectionIntentRef.current = selectedIdRef.current;
    }
  }, []);

  const handleCreateDocument = useCallback(
    async (parentId?: string | null) => {
      if (appState && appState.limits.max_document_count > 0 && appState.limits.current_document_count >= appState.limits.max_document_count) {
        toast.error(`已达到文档数量上限（${appState.limits.max_document_count}）`);
        return;
      }
      try {
        await documentDrafts.flushAll();
        const created = await createDocument({ nodeKind: 'document', parentId: parentId ?? null });
        selectionIntentRef.current = created.id;
        setSelectedId(created.id);
        setCurrentDocument(created);
        setContent(parseContent(created.content_json));
        setDocumentTags(created.tags);
        setTagDraft('');
        setHistoryDocument(null);
        if (created.parent_id) {
          const parentFolderId = created.parent_id;
          setExpandedFolders((current) => new Set(current).add(parentFolderId));
        }
        setSelectedStatus('active');
        toast.success('新文档已创建');
        await refresh(created.id);
        await triggerAutoSync('create', false, created.id);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [appState, refresh, toast, triggerAutoSync]
  );

  const handleCreateFolder = useCallback(
    async (parentId?: string | null) => {
      try {
        const created = await createDocument({
          title: 'New Folder',
          nodeKind: 'folder',
          parentId: parentId ?? null,
        });
        toast.success('分组已创建');
        setExpandedFolders((current) => new Set(current).add(created.id));
        if (created.parent_id) {
          const parentFolderId = created.parent_id;
          setExpandedFolders((current) => new Set(current).add(parentFolderId));
        }
        await refresh(selectionIntentRef.current ?? selectedIdRef.current);
        await triggerAutoSync('folder-create', false, created.id);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [refresh, toast, triggerAutoSync]
  );

  const handlePersistMetadata = useCallback(
    async (nextContent: JSONContent = content, nextTagList: string[] = documentTags) => {
      if (!currentDocument) return;

      setDocumentTags(nextTagList);
      documentDrafts.queue({
        id: currentDocument.id,
        account_scope: currentDocument.account_scope,
        content_generation: currentDocument.content_generation,
        content_json: JSON.stringify(nextContent),
        plain_text: extractPlainText(nextContent),
        tags: nextTagList,
      });
      const updated = await documentDrafts.flush(currentDocument.id);
      if (!updated) return;
      if (selectedIdRef.current === updated.id) setCurrentDocument(updated);
      await refresh(updated.id);
      await triggerAutoSync('metadata', false, updated.id);
    },
    [content, currentDocument, documentTags, refresh, triggerAutoSync, toast]
  );

  const handleMoveDocument = useCallback(
    async (id: string, status: StatusFilter) => {
      const nextStatus = status === 'trashed' ? 'trashed' : 'active';
      const updated = await setDocumentStatus(id, nextStatus);
      if (selectedId === id && updated.node_kind === 'document') {
        setCurrentDocument(updated);
      }
      toast.success(status === 'trashed' ? '已移入回收站' : '已恢复到文档库');
      await refresh(currentDocument?.id ?? null);
      await triggerAutoSync('status', false, updated.id);
    },
    [currentDocument?.id, refresh, selectedId, toast, triggerAutoSync]
  );

  const handleToggleFavorite = useCallback(
    async (document: DocumentSummary | DocumentRecord) => {
      const updated = await toggleFavorite(document.id, !document.is_favorite);
      if (selectedId === document.id && updated.node_kind === 'document') {
        setCurrentDocument(updated);
      }
      await refresh(currentDocument?.id ?? null);
      await triggerAutoSync('favorite', false, updated.id);
    },
    [currentDocument?.id, refresh, selectedId, triggerAutoSync]
  );

  const handleImportLegacy = useCallback(async () => {
    if (appState && appState.limits.current_write_ops_last_5_minutes >= appState.limits.max_write_ops_per_5_minutes) {
      toast.error(`最近 5 分钟写入次数已达到上限（${appState.limits.max_write_ops_per_5_minutes}）`);
      return;
    }
    try {
      const result = await importLegacyWorkspace();
      toast.success(`导入完成：${result.imported_documents} 篇文档`);
      await refresh();
      await triggerAutoSync('legacy-import', true);
    } catch (error) {
      toast.error(`导入失败：${error}`);
    }
  }, [appState, refresh, toast, triggerAutoSync]);

  const handleExport = useCallback(
    async (format: 'pdf' | 'docx' | 'md', options?: { share?: boolean }): Promise<boolean> => {
      if (!currentDocument) return false;
      const filename = documentLeafTitle(currentDocument).trim() || 'vana-document';
      try {
        if (options?.share) {
          toast.info(`正在生成 ${format.toUpperCase()} 分享文件...`, 1800);
        }
        let savedPath: string | null = null;
        if (format === 'pdf') {
          savedPath = await exportToPDF(content, theme, filename);
        } else if (format === 'docx') {
          savedPath = await exportToDOCX(content, theme, filename);
        } else {
          const markdown = exportToMarkdown(content);
          savedPath = await saveMarkdownExport(filename, markdown);
        }
        if (savedPath === null && isTauriRuntime()) return false;
        if (options?.share && savedPath) {
          toast.info('正在打开系统分享面板...', 1800);
          await shareExportFile(savedPath, format, filename);
          toast.success(`已打开系统分享：${format.toUpperCase()}`);
          return true;
        }
        toast.success(savedPath ? `已导出 ${format.toUpperCase()}：${savedPath}` : `已导出 ${format.toUpperCase()}`);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        toast.error(`${options?.share ? '分享' : '导出'}失败：${message}`, 6000);
        console.error(`[export] ${options?.share ? 'share' : 'export'} ${format} failed`, error);
        return false;
      }
    },
    [content, currentDocument, theme, toast]
  );

  const handleMobileShare = useCallback(
    async (format: 'pdf' | 'docx' | 'md') => {
      setMobileExportStatus({
        format,
        stage: 'generating',
        message: `正在生成 ${format.toUpperCase()} 分享文件...`,
      });

      try {
        const filename = currentDocument ? documentLeafTitle(currentDocument).trim() || 'vana-document' : 'vana-document';
        let savedPath: string | null = null;
        if (format === 'pdf') {
          savedPath = await exportToPDF(content, theme, filename);
        } else if (format === 'docx') {
          savedPath = await exportToDOCX(content, theme, filename);
        } else {
          const markdown = exportToMarkdown(content);
          savedPath = await saveMarkdownExport(filename, markdown);
        }

        if (!savedPath) {
          throw new Error('没有生成可分享的文件路径');
        }

        setMobileExportStatus({
          format,
          stage: 'sharing',
          message: '正在打开 Android 系统分享面板...',
        });
        await shareExportFile(savedPath, format, filename);
        toast.success(`已打开系统分享：${format.toUpperCase()}`);
        setMobileExportOpen(false);
        setMobileExportStatus(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setMobileExportStatus({
          format,
          stage: 'failed',
          message: `分享失败：${message}`,
        });
        toast.error(`分享失败：${message}`, 6000);
        console.error(`[export] mobile share ${format} failed`, error);
      }
    },
    [content, currentDocument, theme, toast]
  );

  const handleReplaceSubmit = useCallback(async () => {
    const findValue = replaceFindValue.trim();
    if (!currentDocument || !findValue) {
      setReplaceDialogOpen(false);
      return;
    }

    const replaced = replaceTextInContent(content, findValue, replaceNextValue);
    editorInstance?.commands.setContent(replaced, { emitUpdate: false });
    setContent(replaced);
    try { await handlePersistMetadata(replaced, documentTags); }
    catch { return; }
    toast.success('替换已应用');
    setReplaceDialogOpen(false);
    setReplaceFindValue('');
    setReplaceNextValue('');
  }, [content, currentDocument, documentTags, editorInstance, handlePersistMetadata, replaceFindValue, replaceNextValue, toast]);

  const openLetterStudio = useCallback((request?: LetterpressRequest) => {
    if (!currentDocument || !editorInstance) { toast.info('先打开一篇文档，再制作信稿'); return; }
    const selection = editorInstance.state.selection;
    const selectedText = request?.excerpt?.text ?? '';
    letterSelection.current = '';
    letterSourceSnapshot.current = JSON.stringify(editorInstance.getJSON());
    const position = request?.excerpt?.to ?? (editorInstance.isEditable ? selection.to : editorInstance.state.doc.content.size);
    const resolved = editorInstance.state.doc.resolve(Math.min(position, editorInstance.state.doc.content.size));
    const afterBlock = resolved.depth > 0 ? resolved.after(1) : position;
    setLetterStudio({ scope: currentDocument.account_scope, id: currentDocument.id, open: true,
      blockId: request?.blockId ?? crypto.randomUUID(), updating: !!request?.blockId, position: afterBlock,
      design: request?.design ? parseLetter(JSON.stringify(request.design)) : createLetter('', selectedText) });
  }, [currentDocument, editorInstance, toast]);

  const applyLetter = useCallback(async (design: LetterDesign) => {
    if (!letterStudio || !currentDocument || !editorInstance || editorInstance.isDestroyed
      || currentDocument.id !== letterStudio.id || currentDocument.account_scope !== letterStudio.scope
      || getCachedAccountScope() !== letterStudio.scope) throw new Error('文档空间已切换，请重新打开信稿');
    if (JSON.stringify(editorInstance.getJSON()) !== letterSourceSnapshot.current) throw new Error('正文已发生变化，请关闭工坊后重新打开，避免覆盖修改');
    const node = letterNode(design, letterStudio.blockId);
    let found = -1;
    editorInstance.state.doc.descendants((child, position) => {
      if (child.type.name === 'letterpress' && child.attrs.id === letterStudio.blockId) found = position;
    });
    if (letterStudio.updating && found < 0) throw new Error('原信稿已移除，请重新打开文档');
    editorInstance.setEditable(true, false);
    const ok = found >= 0
      ? editorInstance.commands.command(({ tr }) => { tr.setNodeMarkup(found, undefined, node.attrs); return true; })
      : editorInstance.commands.insertContentAt(letterStudio.position, [node, { type: 'paragraph' }]);
    if (!ok) throw new Error('无法在此处插入信稿，请选择正文位置后重试');
    letterSourceSnapshot.current = JSON.stringify(editorInstance.getJSON());
    await documentDrafts.flush(currentDocument.id, currentDocument.account_scope);
  }, [letterStudio, currentDocument, editorInstance]);

  const insertDialogue = useCallback(async () => {
    if (!currentDocument || !editorInstance || editorInstance.isDestroyed) { toast.info('先打开一篇文档，再插入对话卡'); return; }
    if (getCachedAccountScope() !== currentDocument.account_scope) return;
    try {
      const selection = editorInstance.state.selection;
      const source = letterSelection.current || (editorInstance.isEditable && !selection.empty ? editorInstance.state.doc.textBetween(selection.from, selection.to, '\n') : '');
      const node = createDialogue(source);
      const position = editorInstance.isEditable ? selection.to : editorInstance.state.doc.content.size;
      const resolved = editorInstance.state.doc.resolve(position);
      const afterBlock = resolved.depth ? resolved.after(1) : position;
      editorInstance.setEditable(true, false);
      if (!editorInstance.commands.insertContentAt(afterBlock, [node, { type: 'paragraph' }])) throw new Error('请选择正文位置后重试');
      letterSelection.current = '';
      await documentDrafts.flush(currentDocument.id, currentDocument.account_scope);
      toast.success('对话卡已插入');
    } catch (e) { toast.error(`未能插入对话卡：${e instanceof Error ? e.message : String(e)}`); }
  }, [currentDocument, editorInstance, toast]);

  const insertStoryRoll = useCallback(async () => {
    if (!currentDocument || !editorInstance || editorInstance.isDestroyed || !editorInstance.isEditable) return;
    if (getCachedAccountScope() !== currentDocument.account_scope) return;
    const { doc, selection } = editorInstance.state;
    const end = doc.resolve(selection.to);
    const position = end.depth ? end.after(1) : end.pos;
    const question = selection.empty ? '' : doc.textBetween(selection.from, selection.to, '\n');
    try {
      if (!editorInstance.commands.insertContentAt(position, [storyRollNode(createStoryRoll(question)), { type: 'paragraph' }], { updateSelection: false })) {
        throw new Error('请选择正文位置后重试');
      }
      await documentDrafts.flush(currentDocument.id, currentDocument.account_scope);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [currentDocument, editorInstance, toast]);

  const handleMenuAction = useCallback(
    (action: MenuAction) => {
      switch (action) {
        case 'storyRoll':
          void insertStoryRoll();
          return;
        case 'dialogue':
          void insertDialogue();
          return;
        case 'letterpress':
          openLetterStudio();
          return;
        case 'newDocument':
          void handleCreateDocument();
          return;
        case 'newFolder':
          void handleCreateFolder();
          return;
        case 'importLegacy':
          void handleImportLegacy();
          return;
        case 'export:md':
          void handleExport('md');
          return;
        case 'export:docx':
          void handleExport('docx');
          return;
        case 'export:pdf':
          void handleExport('pdf');
          return;
        case 'copy':
        case 'cut': {
          if (!editorInstance || editorInstance.isDestroyed) return;
          const { from, to, empty } = editorInstance.state.selection;
          if (empty) { toast.info('请先选择文字'); return; }
          const snapshot = editorInstance.state.doc;
          const scope = getCachedAccountScope();
          void copyText(snapshot.textBetween(from, to, '\n')).then(() => {
            if (action === 'cut' && !editorInstance.isDestroyed && editorInstance.isEditable && getCachedAccountScope() === scope && editorInstance.state.doc.eq(snapshot)) editorInstance.chain().focus().deleteRange({ from, to }).run();
            toast.success(action === 'copy' ? '文字已复制' : '文字已复制到剪贴板');
          }).catch(error => toast.error(String(error)));
          return;
        }
        case 'paste': {
          if (!editorInstance || editorInstance.isDestroyed) return;
          const target = editorInstance, selection = target.state.selection, snapshot = target.state.doc, scope = getCachedAccountScope();
          void (async () => {
            try {
              if (!navigator.clipboard?.readText) throw new Error('请长按正文，使用系统菜单粘贴');
              const pasted = await navigator.clipboard.readText();
              if (!pasted || target.isDestroyed || !target.isEditable || getCachedAccountScope() !== scope || !target.state.doc.eq(snapshot)) return;
              const plain = pasted.replace(/\r\n?/g, '\n');
              const structured = selection.$from.depth === 1 && selection.$from.parent.type.name === 'paragraph'
                ? parseMarkdownLists(plain)
                : null;
              target.chain().focus().insertContentAt({ from: selection.from, to: selection.to }, structured ?? textParagraphs(plain)).run();
            } catch { toast.info('请长按正文，使用系统菜单粘贴'); }
          })();
          return;
        }
        case 'undo':
          if (editorInstance?.can().undo()) {
            editorInstance.chain().focus().undo().run();
          } else {
            document.execCommand('undo');
          }
          return;
        case 'redo':
          if (editorInstance?.can().redo()) {
            editorInstance.chain().focus().redo().run();
          } else {
            document.execCommand('redo');
          }
          return;
        case 'search':
          setShowSearchModal(true);
          return;
        case 'replace':
          setReplaceDialogOpen(true);
          return;
        case 'convertMarkdownLists': {
          if (!editorInstance || editorInstance.isDestroyed || !editorInstance.isEditable) return;
          const { doc, selection } = editorInstance.state;
          const wholeDocument = selection instanceof AllSelection;
          if (selection.empty || (!wholeDocument && (selection.$from.depth !== 1 || selection.$to.depth !== 1))) {
            toast.info('请选择含 Markdown 列表的正文段落');
            return;
          }
          const from = wholeDocument ? 0 : selection.$from.before(1);
          const to = wholeDocument ? doc.content.size : selection.$to.after(1);
          let plainParagraphs = true;
          doc.nodesBetween(from, to, (node, _pos, parent) => {
            if ((parent === doc && node.type.name !== 'paragraph') || (node.isInline && node.marks.length)) plainParagraphs = false;
            return plainParagraphs;
          });
          const blocks = plainParagraphs ? parseMarkdownLists(doc.textBetween(from, to, '\n', node => node.type.name === 'hardBreak' ? '\n' : '')) : null;
          if (!blocks) { toast.info('选区中没有可转换的纯文本 Markdown 列表'); return; }
          editorInstance.chain().focus().insertContentAt({ from, to }, blocks).run();
          return;
        }
        case 'writingFont':
          setShowWritingFonts(true);
          return;
        case 'theme:arcane':
        case 'theme:terminal':
        case 'theme:rusty':
        case 'theme:vellum':
          setTheme(action.replace('theme:', '') as ThemeId);
          return;
      }
    },
    [editorInstance, handleCreateDocument, handleCreateFolder, handleExport, handleImportLegacy, setTheme, toast, openLetterStudio, insertDialogue, insertStoryRoll]
  );

  const openDocumentMenu = useCallback(
    (event: React.MouseEvent, document: DocumentSummary) => {
      event.preventDefault();
      event.stopPropagation();

      const items: ContextMenuItem[] = [
        ...(document.node_kind === 'folder' ? [{ id: 'newChildDocument', label: '在此分组中新建文档', icon: FilePlus2 }] : []),
        ...(document.node_kind === 'folder' ? [{ id: 'newChildFolder', label: '新建子分组', icon: Folder }] : []),
        ...(document.node_kind === 'document' ? [{ id: 'properties', label: '文档属性', icon: Info }] : []),
        { id: 'rename', label: '重命名', icon: FileText },
        { id: 'move', label: '移动到分组', icon: FolderOpen },
        ...(document.node_kind === 'document' ? [{ id: 'toggleFavorite', label: document.is_favorite ? '取消收藏' : '加入收藏', icon: Heart }] : []),
        ...(document.status !== 'trashed' ? [{ id: 'trash', label: '移至回收站', icon: Trash2 }] : [{ id: 'restore', label: '从回收站恢复', icon: RefreshCw }, { id: 'purge', label: '永久删除', icon: Trash2 }]),
      ];

      setSidebarMenu({
        x: event.clientX,
        y: event.clientY,
        items,
        action: (action) => {
          if (action === 'newChildDocument') {
            void handleCreateDocument(document.id);
          } else if (action === 'newChildFolder') {
            void handleCreateFolder(document.id);
          } else if (action === 'properties') {
            void handleSelectDocument(document.id).then(() => setMobilePropertyOpen(true));
          } else if (action === 'rename') {
            setRenameTarget(document);
          } else if (action === 'move') {
            setMoveTarget(document);
          } else if (action === 'toggleFavorite') {
            void handleToggleFavorite(document);
          } else if (action === 'trash') {
            void handleMoveDocument(document.id, 'trashed');
          } else if (action === 'purge') {
            if (window.confirm(`永久删除“${document.title}”及其子节点？正文和历史将不可恢复。`)) {
              void permanentlyDeleteDocument(document.id).then(async () => {
                toast.success('已永久删除'); await refresh(); await triggerAutoSync('purge', false);
              }).catch(error => toast.error(String(error)));
            }
          } else if (action === 'restore') {
            void handleMoveDocument(document.id, 'active');
          }
        },
      });
    },
    [handleCreateDocument, handleCreateFolder, handleMoveDocument, handleToggleFavorite, refresh, triggerAutoSync, toast]
  );

  const openExplorerMenu = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      setSidebarMenu({
        x: event.clientX,
        y: event.clientY,
        items: [
          { id: 'newDocument', label: '新建文档', icon: FilePlus2 },
          { id: 'newFolder', label: '新建分组', icon: Folder },
          { id: 'importLegacy', label: '导入旧库', icon: Import },
        ],
        action: (action) => {
          if (action === 'newDocument') {
            void handleCreateDocument();
          } else if (action === 'newFolder') {
            void handleCreateFolder();
          } else if (action === 'importLegacy') {
            void handleImportLegacy();
          }
        },
      });
    },
    [handleCreateDocument, handleCreateFolder, handleImportLegacy]
  );

  const currentPath = documentPath(currentDocument, documents);
  const folderPath = documentPath(documents.find(item => item.id === explorerFolderId) ?? null, documents);
  const closeHistory = useCallback(() => { if (!historyBusy.current) setHistoryDocument(null); }, []);
  const closeConflicts = useCallback(() => setConflictsScope(null), []);
  const openConflicts = useCallback(async () => {
    const scope = getCachedAccountScope();
    if (!scope) return;
    try {
      await documentDrafts.flushAll();
      if (getCachedAccountScope() === scope) setConflictsScope(scope);
    } catch (error) { toast.error(String(error)); }
  }, [toast]);
  const openFolder = useCallback(async (id: string | null) => {
    try {
      if (currentDocument) await documentDrafts.flush(currentDocument.id, currentDocument.account_scope);
      setExplorerFolderId(id);
      const target = id ? documents.find(item => item.id === id) : currentDocument;
      setSelectedStatus(target && target.status !== 'active' ? 'trashed' : 'active');
      setSelectedTag(null);
      setExpandedSections(current => ({ ...current, explorer: true }));
      setSidebarOpen(true);
    } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
  }, [currentDocument, documents, toast]);
  const openHistory = useCallback(async () => {
    if (!currentDocument) return;
    try {
      await documentDrafts.flush(currentDocument.id, currentDocument.account_scope);
      const detail = await getDocument(currentDocument.id);
      if (detail?.account_scope === currentDocument.account_scope && selectedIdRef.current === detail.id) setHistoryDocument(detail);
    } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
  }, [currentDocument, toast]);
  const addTag = useCallback(
    async (rawValue: string) => {
      const next = rawValue.trim();
      if (!next || !currentDocument) return;
      if (documentTags.includes(next)) {
        setTagDraft('');
        return;
      }
      if (documentTags.length >= 7) {
        toast.error('最多添加 7 个标签');
        return;
      }
      const nextTags = [...documentTags, next];
      setDocumentTags(nextTags);
      setTagDraft('');
      setMobileTagEditorOpen(false);
      await handlePersistMetadata(content, nextTags);
    },
    [content, currentDocument, documentTags, handlePersistMetadata, toast]
  );

  const moveNode = useCallback(async (source: DocumentSummary, targetParentId: string | null) => {
    await documentDrafts.flushAll();
    if (getCachedAccountScope() !== source.account_scope) throw new Error('文档空间已切换，请重新选择文档');
    const updated = await moveDocument(source.id, targetParentId, source.account_scope);
    if (getCachedAccountScope() !== source.account_scope) return null;
    if (selectedIdRef.current === updated.id && updated.node_kind === 'document') setCurrentDocument(updated);
    return updated;
  }, []);

  const handleDropNode = useCallback(
    async (sourceId: string, targetParentId: string | null) => {
      const dragged = documents.find((document) => document.id === sourceId) ?? null;
      if (!dragged || dragged.parent_id === (targetParentId ?? null)) {
        return;
      }

      try {
        const updated = await moveNode(dragged, targetParentId);
        if (!updated) return;
        await refresh(selectedIdRef.current);
        toast.success('已移动到目标分组');
        void triggerAutoSync('drag-move', false, selectedIdRef.current);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [documents, moveNode, refresh, toast, triggerAutoSync]
  );

  const handleMoveBySelection = useCallback(async (source: DocumentSummary, targetParentId: string | null) => {
    if (source.parent_id === targetParentId) return;
    const updated = await moveNode(source, targetParentId);
    if (!updated) return;
    setExplorerFolderId(targetParentId);
    setSelectedStatus(updated.status === 'trashed' ? 'trashed' : 'active');
    setSelectedTag(null);
    await refresh(selectedIdRef.current ?? (updated.node_kind === 'document' ? updated.id : null));
    toast.success('已移动到目标分组');
    void triggerAutoSync('move', false, updated.id);
  }, [moveNode, refresh, toast, triggerAutoSync]);

  const removeTag = useCallback(
    async (tagName: string) => {
      if (!currentDocument) return;
      const nextTags = documentTags.filter((tag) => tag !== tagName);
      setDocumentTags(nextTags);
      setMobileTagDeleteTarget(null);
      await handlePersistMetadata(content, nextTags);
    },
    [content, currentDocument, documentTags, handlePersistMetadata, toast]
  );

  const closeTopMobileLayer = useCallback(() => {
    if (showWritingFonts) { setShowWritingFonts(false); return true; }
    if (letterStudio?.open) {
      if (!letterBusy.current) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return true;
    }
    if (dismissContextMenu()) return true;
    if (conflictsScope) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return true;
    }
    if (historyDocument) {
      if (!historyBusy.current) setHistoryDocument(null);
      return true;
    }
    if (moveTarget) { if (!moveBusy.current) setMoveTarget(null); return true; }
    if (renameTarget) { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return true; }
    if (sidebarOpen) {
      if (explorerFolderId) {
        setExplorerFolderId(documents.find(item => item.id === explorerFolderId)?.parent_id ?? null);
        return true;
      }
      setSidebarOpen(false);
      return true;
    }
    if (mobileMenuOpen) {
      setMobileMenuCloseSignal((value) => value + 1);
      setMobileMenuOpen(false);
      return true;
    }
    if (mobileTagDeleteTarget) {
      setMobileTagDeleteTarget(null);
      return true;
    }
    if (mobileExportOpen) {
      setMobileExportOpen(false);
      return true;
    }
    if (mobileTagEditorOpen) {
      setMobileTagEditorOpen(false);
      return true;
    }
    if (mobilePropertyOpen) {
      setMobilePropertyOpen(false);
      return true;
    }
    if (sidebarMenu) {
      setSidebarMenu(null);
      return true;
    }
    if (showSearchModal) {
      setShowSearchModal(false);
      return true;
    }
    if (replaceDialogOpen) {
      setReplaceDialogOpen(false);
      return true;
    }
    return false;
  }, [
    mobilePropertyOpen,
    mobileMenuOpen,
    mobileTagDeleteTarget,
    mobileTagEditorOpen,
    mobileExportOpen,
    moveTarget,
    renameTarget,
    replaceDialogOpen,
    showSearchModal,
    showWritingFonts,
    sidebarMenu,
    sidebarOpen,
    historyDocument,
    conflictsScope,
    explorerFolderId,
    documents,
    letterStudio?.open,
  ]);

  useEffect(() => {
    if (!isMobileLayout) return;

    let disposed = false;
    let listener: { unregister: () => Promise<void> } | null = null;
    void onBackButtonPress(() => {
      if (!closeTopMobileLayer() && currentDocument) void openFolder(currentDocument.parent_id);
    })
      .then((nextListener) => {
        if (disposed) {
          void nextListener.unregister();
          return;
        }
        listener = nextListener;
      })
      .catch(() => {});

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && closeTopMobileLayer()) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', onEscape);

    return () => {
      disposed = true;
      window.removeEventListener('keydown', onEscape);
      void listener?.unregister();
    };
  }, [closeTopMobileLayer, isMobileLayout, currentDocument, openFolder]);

  const renderSidebar = (mobile: boolean) => (
    <aside
      className={
        mobile
          ? 'mobile-sidebar fixed bottom-0 left-0 top-0 z-40 h-[100dvh] max-w-[360px] overflow-hidden border-r pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-2xl backdrop-blur-xl'
          : `shell-panel absolute inset-y-0 left-0 z-40 w-[88vw] max-w-[320px] transform border-r transition-transform md:relative md:block md:h-full md:w-[308px] md:max-w-none md:translate-x-0 ${
              sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
            }`
      }
      style={{
        backgroundColor: surface,
        borderColor: border,
        width: mobile ? 'min(86vw, 360px)' : undefined,
      }}
    >
          <div className="flex h-full min-h-0 flex-col" onContextMenu={openExplorerMenu}>
            <div className="shrink-0 flex items-center justify-between border-b px-4 py-3" style={{ borderColor: border }}>
              <div className="min-w-0">
                <div className="library-heading">文档库</div>
              </div>
              <button aria-label="关闭文档库" className={mobile ? 'ui-icon-button' : 'ui-icon-button md:hidden'} onClick={() => setSidebarOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="shrink-0 border-b px-3 py-3" style={{ borderColor: border }}>
              <button
                className="ui-button ui-button-primary w-full"
                onClick={() => void handleCreateDocument()}
              >
                <FilePlus2 size={15} />
                新建文档
              </button>
            </div>

            <div className="shrink-0 grid grid-cols-3 gap-px border-b px-3 py-3 text-xs" style={{ borderColor: border }}>
              {([
                ['active', '文档库', FileText],
                ['favorites', '收藏', Heart],
                ['trashed', '回收站', Trash2],
              ] as const).map(([value, label, Icon]) => (
                <button
                  key={value}
                  onClick={() => { setSelectedStatus(value); setExplorerFolderId(null); }}
                  aria-pressed={selectedStatus === value}
                  className="library-filter flex items-center gap-2 px-2 py-2 text-left"
                  style={{
                    backgroundColor: selectedStatus === value ? accentBg : 'transparent',
                    color: selectedStatus === value ? text : muted,
                  }}
                >
                  <Icon size={13} className="shrink-0" style={{ color: selectedStatus === value ? accent : muted }} />
                  {label}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              <ExplorerSection
                title={selectedStatus === 'active' ? '文档与分组' : selectedStatus === 'favorites' ? '收藏文档' : '回收站'}
                count={filteredDocuments.length}
                expanded={expandedSections.explorer}
                onToggle={() => setExpandedSections((current) => ({ ...current, explorer: !current.explorer }))}
              >
                <div className="px-2 pb-2">
                <div className="mb-2 flex flex-wrap gap-2">
                  <button
                    onClick={() => setSelectedTag(null)}
                    className="border px-2 py-1 text-[10px]"
                    style={{
                      backgroundColor: selectedTag === null ? accentBg : 'transparent',
                      borderColor: border,
                      color: selectedTag === null ? text : muted,
                    }}
                  >
                    全部
                  </button>
                  {tags.map((tag) => (
                    <button
                      key={tag.id}
                      onClick={() => setSelectedTag(tag.name)}
                      className="border px-2 py-1 text-[10px]"
                      style={{
                        backgroundColor: selectedTag === tag.name ? accentBg : 'transparent',
                        borderColor: border,
                        color: selectedTag === tag.name ? text : muted,
                      }}
                    >
                      {tag.name}
                    </button>
                  ))}
                </div>

                {selectedStatus === 'favorites' ? (
                  filteredDocuments.length === 0 ? (
                    <div className="px-3 py-2 text-[12px]" style={{ color: muted }}>还没有收藏文档</div>
                  ) : (
                    <div className="space-y-0.5">
                      {filteredDocuments.map((document) => (
                        <button
                          key={document.id}
                          type="button"
                          onClick={() => void handleSelectDocument(document.id)}
                          onContextMenu={(event) => openDocumentMenu(event, document)}
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[12px] hover:opacity-85"
                          style={{
                            color: text,
                            backgroundColor: document.id === selectedId ? `${accentBg}55` : 'transparent',
                            outline: document.id === selectedId ? `1px solid ${accentBg}` : 'none',
                            boxShadow: document.id === selectedId ? `inset 2px 0 0 ${accent}` : 'none',
                          }}
                        >
                          <FileText size={12} className="shrink-0" style={{ color: accent }} />
                          <span className="truncate">{documentLeafTitle(document)}</span>
                        </button>
                      ))}
                    </div>
                  )
                ) : (
                  <DocumentExplorerTree
                    documents={filteredDocuments}
                    allDocuments={documents}
                    dragEnabled={!mobile}
                    folderPath={folderPath}
                    onOpenFolder={setExplorerFolderId}
                    rootParentId={explorerFolderId}
                    selectedId={selectedId}
                    expandedFolders={mobile ? new Set() : expandedFolders}
                    onToggleFolder={(folderId) => {
                      if (mobile) { setExplorerFolderId(folderId); return; }
                      setExpandedFolders((current) => {
                        const next = new Set(current);
                        if (next.has(folderId)) {
                          next.delete(folderId);
                        } else {
                          next.add(folderId);
                        }
                        return next;
                      });
                    }}
                    onSelectDocument={(id) => void handleSelectDocument(id, !mobile)}
                    onNodeContextMenu={openDocumentMenu}
                    onMoveNode={handleDropNode}
                  />
                )}

                </div>
              </ExplorerSection>
            </div>
            <nav aria-label="个人入口" className="library-footer">
              <AppLink href="/account" className="library-account"><UserRound size={17} /><span>{appState && appState.account_mode !== 'guest' ? '我的账号' : '登录或注册'}</span></AppLink>
              <AppLink href="/settings" aria-label="设置" className="ui-icon-button"><Settings2 size={18} /></AppLink>
            </nav>
          </div>
    </aside>
  );

  const renderEmptyState = (mobile: boolean) => (
    <section className={`h-full overflow-y-auto ${mobile ? 'px-5 py-8' : 'px-6 py-10'}`} style={{ backgroundColor: background }}>
      <div className="flex min-h-full w-full items-center justify-center">
        <div className="w-full max-w-[760px]">
          <div className="mx-auto max-w-[560px] text-center">
            <h1 className={`shell-title font-semibold ${mobile ? 'text-2xl' : 'text-3xl sm:text-4xl'}`}>书页尚未翻开。</h1>
            {!mobile && (
              <p className="mx-auto mt-4 max-w-[440px] text-sm leading-7 opacity-70">
                从文档库打开一篇文档，或开始新的写作。
              </p>
            )}
          </div>

          <div className="mx-auto mt-8 flex max-w-[520px] flex-wrap items-center justify-center gap-2">
            <button className="border px-4 py-2 text-sm font-medium" style={{ backgroundColor: accentBg, borderColor: border }} onClick={() => void handleCreateDocument()}>
              新建文档
            </button>
            <AppLink href="/settings" className="border px-4 py-2 text-sm" style={{ borderColor: border }}>
              进入设置
            </AppLink>
          </div>
        </div>
      </div>
    </section>
  );

  const renderDocumentEditor = (mobile: boolean) => {
    const editorLocked = historyDocument !== null || conflictsScope !== null;
    const navigation = <DocumentNavigation path={currentPath}
      onOpenFolder={id => void openFolder(id)} onHistory={() => void openHistory()} onConflicts={() => void openConflicts()} />;
    if (mobile) {
      if (!currentDocument) return null;
      return (
        <MobileDocumentEditor
          readOnly={editorLocked}
          currentDocument={currentDocument}
          content={content}
          documentTags={documentTags}
          onLetterpress={openLetterStudio}
          onEditorReady={setEditorInstance}
          onContentChange={setContent}
          onPersistError={(message) => toast.error(message)}
          onPersisted={() => {
            void triggerAutoSync('editor-save');
          }}
        />
      );
    }

    return (
      <DesktopDocumentEditor
        navigation={navigation}
        readOnly={editorLocked}
        currentDocument={currentDocument}
        content={content}
        documentTags={documentTags}
        tagDraft={tagDraft}
        surface={surface}
        border={border}
        accent={accent}
        accentBg={accentBg}
        onTagDraftChange={setTagDraft}
        onAddTag={(value) => void addTag(value)}
        onRemoveTag={(tag) => void removeTag(tag)}
        onLetterpress={openLetterStudio}
        onEditorReady={setEditorInstance}
        onContentChange={setContent}
        onPersistError={(message) => toast.error(message)}
        onPersisted={() => {
          void triggerAutoSync('editor-save');
        }}
      />
    );
  };

  const renderMainContent = (mobile: boolean) => (
    <main className={mobile ? 'absolute inset-0 min-h-0 w-full max-w-full overflow-hidden' : 'min-w-0 flex-1 min-h-0 overflow-hidden'}>
          {!currentDocument ? (
            renderEmptyState(mobile)
          ) : (
            renderDocumentEditor(mobile)
          )}
    </main>
  );

  const renderDesktopShell = () => (
    <DesktopHomeShell
      sidebar={renderSidebar(false)}
      mainContent={renderMainContent(false)}
      sidebarOpen={sidebarOpen}
      onCloseSidebar={() => setSidebarOpen(false)}
      onMenuAction={handleMenuAction}
      onHelp={() => navigate('/help')}
      onSettings={() => navigate('/settings')}
      onAccount={() => navigate('/account')}
    />
  );

  const renderMobileShell = () => (
    <MobileHomeShell
      title={currentDocument ? documentLeafTitle(currentDocument) : '文档库'}
      path={currentPath}
      onOpenFolder={id => void openFolder(id)}
      sidebar={renderSidebar(true)}
      mainContent={renderMainContent(true)}
      sidebarOpen={sidebarOpen}
      hasDocument={Boolean(currentDocument)}
      accent={accent}
      border={border}
      surface={surface}
      onOpenSidebar={() => void openFolder(currentDocument?.parent_id ?? explorerFolderId)}
      onCloseSidebar={() => setSidebarOpen(false)}
      onOpenProperties={() => setMobilePropertyOpen(true)}
      onOpenExportMenu={() => {
        setMobileMenuCloseSignal((value) => value + 1);
        setMobileMenuOpen(false);
        setMobilePropertyOpen(false);
        setMobileTagEditorOpen(false);
        setMobileTagDeleteTarget(null);
        setMobileExportStatus(null);
        setMobileExportOpen(true);
      }}
      onMenuAction={handleMenuAction}
      onHelp={() => navigate('/help')}
      onSettings={() => navigate('/settings')}
      onMenuOpenChange={setMobileMenuOpen}
      menuCloseSignal={mobileMenuCloseSignal}
    />
  );

  if (loading) {
    return (
      <div className="min-h-screen" style={{ backgroundColor: background }}>
        {!isMobileLayout && <TitleBar />}
      </div>
    );
  }

  return (
    <div
      className="shell-page flex h-screen min-h-0 flex-col overflow-hidden"
      style={{
        backgroundColor: background,
        color: text,
        paddingTop: isMobileLayout ? 'env(safe-area-inset-top)' : undefined,
        paddingBottom: isMobileLayout ? 'env(safe-area-inset-bottom)' : undefined,
      }}
    >
      {isMobileLayout ? renderMobileShell() : renderDesktopShell()}

      <WritingFontDialog open={showWritingFonts} onClose={() => setShowWritingFonts(false)} />

      <SearchModal
        isOpen={showSearchModal}
        onClose={() => setShowSearchModal(false)}
        workspacePath=""
        onFileSelect={(documentId) => {
          void handleSelectDocument(documentId);
        }}
      />

      {letterStudio && letterStudio.scope === appState?.account_scope && letterStudio.id === currentDocument?.id && (
        <React.Suspense fallback={<div className="fixed inset-0 z-[11000] grid place-items-center bg-black/70 text-sm text-white" role="status">正在打开文字工坊…</div>}>
          <LetterpressStudio key={letterStudio.blockId} open={letterStudio.open} initial={letterStudio.design} android={isMobileLayout} accountScope={letterStudio.scope} onApply={applyLetter} updating={letterStudio.updating} onClose={closeLetterStudio} onBusyChange={setLetterBusy} />
        </React.Suspense>
      )}

      {shownConflicts && shownConflicts === appState?.account_scope && <DocumentConflictsModal open={!!conflictsScope} scope={shownConflicts} onClose={closeConflicts} onOpen={record => {
        if (getCachedAccountScope() !== record.account_scope) return;
        setConflictsScope(null);
        if (record.node_kind === 'folder') void openFolder(record.id);
        else void handleSelectDocument(record.id);
      }} />}
      {shownHistory && shownHistory.account_scope === currentDocument?.account_scope && shownHistory.id === currentDocument.id && (
        <DocumentHistoryModal open={!!historyDocument} document={shownHistory} onClose={closeHistory} onBusyChange={setHistoryBusy} onRestored={record => {
          if (getCachedAccountScope() !== record.account_scope || selectedIdRef.current !== record.id) return;
          setCurrentDocument(record);
          setContent(parseContent(record.content_json));
          setDocumentTags(record.tags);
          setHistoryDocument(null);
          toast.success('正文已恢复，恢复前的正文已保留在修改记录中');
          void refresh(record.id).then(() => triggerAutoSync('restore-history', false, record.id)).catch(error => toast.error(String(error)));
        }} />
      )}

      <ContextMenu
          open={!!sidebarMenu}
          x={sidebarMenu?.x ?? 0}
          y={sidebarMenu?.y ?? 0}
          items={sidebarMenu?.items}
          onClose={() => setSidebarMenu(null)}
          onAction={(action) => sidebarMenu?.action(action)}
        />

      {isMobileLayout && currentDocument && (
        <MobileSheet open={mobilePropertyOpen} onClose={() => setMobilePropertyOpen(false)} label="文档属性">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="shell-label">文档属性</div>
                <h2 className="mt-1 truncate text-lg font-semibold">{documentLeafTitle(currentDocument)}</h2>
              </div>
              <button
                type="button"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded border"
                style={{ borderColor: border, color: accent }}
                onClick={() => setMobilePropertyOpen(false)}
                aria-label="关闭属性"
              >
                <X size={16} />
              </button>
            </div>

            <nav aria-label="文档位置" className="mb-4 flex flex-wrap items-center gap-1 text-xs">
              <button className="min-h-11 px-2" onClick={() => { setMobilePropertyOpen(false); void openFolder(null); }}>文档库</button>
              {currentPath.slice(0, -1).map(item => <React.Fragment key={item.id}>
                <ChevronRight size={12} /><button className="min-h-11 max-w-48 truncate px-2" onClick={() => { setMobilePropertyOpen(false); void openFolder(item.id); }}>{item.title}</button>
              </React.Fragment>)}
            </nav>
            <div className="mb-5 grid gap-1">
              <button className="sheet-action" onClick={() => { setMobilePropertyOpen(false); void openHistory(); }}><History size={17} />修改记录<ChevronRight size={15} className="ml-auto opacity-50" /></button>
              <button className="sheet-action" onClick={() => { setMobilePropertyOpen(false); void openConflicts(); }}><GitCompareArrows size={17} />查看同步副本<ChevronRight size={15} className="ml-auto opacity-50" /></button>
            </div>
            <div className="grid gap-2 text-sm opacity-80">
              <div>最近更新：{formatTimestamp(currentDocument.updated_at)}</div>
            </div>

            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between">
                <div className="shell-label">标签</div>
                <span className="text-xs opacity-55">{documentTags.length}/7</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-2">
                {documentTags.length === 0 ? (
                  <span className="shrink-0 text-sm opacity-45">还没有标签</span>
                ) : (
                  documentTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="shrink-0 rounded-full border px-3 py-2 text-sm"
                      style={{ borderColor: border, backgroundColor: `${accentBg}40`, color: accent }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        if (historyDocument || conflictsScope) return;
                        setMobileTagDeleteTarget(tag);
                      }}
                      onPointerDown={(event) => {
                        if (historyDocument || conflictsScope) return;
                        const target = event.currentTarget;
                        const timer = window.setTimeout(() => setMobileTagDeleteTarget(tag), 520);
                        const clear = () => window.clearTimeout(timer);
                        target.addEventListener('pointerup', clear, { once: true });
                        target.addEventListener('pointerleave', clear, { once: true });
                        target.addEventListener('pointercancel', clear, { once: true });
                      }}
                    >
                      {tag}
                    </button>
                  ))
                )}
                <button
                  type="button"
                  className="shrink-0 rounded-full border px-3 py-2 text-sm"
                  style={{ borderColor: border, color: accent, opacity: documentTags.length >= 7 ? 0.45 : 1 }}
                  disabled={documentTags.length >= 7}
                  title="添加标签"
                  onClick={() => setMobileTagEditorOpen(true)}
                >
                  + 添加
                </button>
              </div>

              {mobileTagEditorOpen && (
                <div className="mt-3 flex items-center gap-2 rounded border px-3 py-2" style={{ borderColor: border }}>
                  <input
                    value={tagDraft}
                    onChange={(event) => setTagDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void addTag(tagDraft);
                      }
                    }}
                    autoFocus
                    placeholder="输入标签后回车"
                    className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                  />
                  <button
                    type="button"
                    className="rounded border px-3 py-1.5 text-sm"
                    style={{ borderColor: border, color: accent }}
                    onClick={() => void addTag(tagDraft)}
                    disabled={!tagDraft.trim()}
                  >
                    添加
                  </button>
                </div>
              )}
            </div>
        </MobileSheet>
      )}

      {isMobileLayout && currentDocument && (
        <MobileSheet open={mobileExportOpen} label="分享文档" onClose={() => {
          if (mobileExportStatus?.stage === 'generating' || mobileExportStatus?.stage === 'sharing') return;
          setMobileExportOpen(false); setMobileExportStatus(null);
        }}>
          <div
            className="shell-panel w-full border-t px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4"
            style={{ backgroundColor: surface, borderColor: border }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                                <h2 className="mt-1 truncate text-lg font-semibold">分享文档</h2>
                <p className="mt-1 truncate text-xs" style={{ color: muted }}>{documentLeafTitle(currentDocument)}</p>
              </div>
              <button
                type="button"
                className="shrink-0 rounded border px-3 py-2 text-xs"
                style={{ borderColor: border, color: accent }}
                disabled={mobileExportStatus?.stage === 'generating' || mobileExportStatus?.stage === 'sharing'}
                onClick={() => {
                  setMobileExportOpen(false);
                  setMobileExportStatus(null);
                }}
              >
                关闭
              </button>
            </div>
            <p className="mb-3 text-sm leading-6" style={{ color: muted }}>
              选择格式，通过系统分享面板发送或保存。
            </p>
            {mobileExportStatus && (
              <div
                className="mb-3 rounded border px-3 py-2 text-sm"
                style={{
                  borderColor: mobileExportStatus.stage === 'failed' ? '#ef4444' : border,
                  backgroundColor: mobileExportStatus.stage === 'failed' ? 'rgba(239, 68, 68, 0.12)' : `${accentBg}35`,
                  color: mobileExportStatus.stage === 'failed' ? '#fca5a5' : text,
                }}
              >
                {mobileExportStatus.message}
              </div>
            )}
            <div className="grid gap-2">
              {([
                ['md', '分享 Markdown', '生成 .md 文件，适合发送给编辑器、代码工具或继续二次编辑。'],
                ['docx', '分享 DOCX', '生成 .docx 文件，适合通过微信/QQ发送给 Word、WPS 用户。'],
                ['pdf', '分享 PDF', '生成 .pdf 文件，适合通过微信/QQ发送固定版式内容。'],
              ] as const).map(([format, label, description]) => (
                <button
                  key={format}
                  type="button"
                  className="rounded border px-4 py-3 text-left"
                  style={{ borderColor: border, backgroundColor: 'transparent', color: text }}
                  disabled={mobileExportStatus?.stage === 'generating' || mobileExportStatus?.stage === 'sharing'}
                  onClick={() => void handleMobileShare(format)}
                >
                  <div className="flex items-center gap-2 text-sm font-medium"><FileText size={17} />{label}</div>
                  <div className="mt-1 text-xs" style={{ color: muted }}>{description}</div>
                </button>
              ))}
            </div>
          </div>
        </MobileSheet>
      )}

      <AnimatedDialog open={isMobileLayout && !!mobileTagDeleteTarget} label="删除标签" onClose={() => setMobileTagDeleteTarget(null)}>
            <h2 className="text-base font-semibold">删除标签？</h2>
            <p className="mt-2 text-sm opacity-70">从当前文档移除 “{mobileTagDeleteTarget}”。</p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="rounded border px-4 py-2 text-sm"
                style={{ borderColor: border, color: accent }}
                onClick={() => setMobileTagDeleteTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="rounded border px-4 py-2 text-sm"
                style={{ borderColor: border, backgroundColor: accentBg, color: accent }}
                onClick={() => { if (mobileTagDeleteTarget) void removeTag(mobileTagDeleteTarget); }}
              >
                删除
              </button>
            </div>
      </AnimatedDialog>

      <InputModal
        isOpen={Boolean(renameTarget)}
        title={renameTarget?.node_kind === 'folder' ? '重命名分组' : '重命名文档'}
        defaultValue={renameTarget?.title ?? ''}
        placeholder={renameTarget?.node_kind === 'folder' ? '输入分组名称' : '输入文档标题'}
        confirmText="保存"
        onCancel={() => setRenameTarget(null)}
        onConfirm={async (value) => {
          if (!renameTarget) return;
          await documentDrafts.flush(renameTarget.id, renameTarget.account_scope);
          const detail = await getDocument(renameTarget.id);
          if (!detail) {
            toast.error('目标节点不存在');
            setRenameTarget(null);
            return;
          }
          const updated = await saveDocument({
            id: detail.id,
            account_scope: detail.account_scope,
            content_generation: detail.content_generation,
            title: value,
            content_json: detail.content_json,
            plain_text: detail.plain_text,
            tags: detail.tags,
          });
          if (currentDocument?.id === updated.id && updated.node_kind === 'document') {
            setCurrentDocument(updated);
          }
          setRenameTarget(null);
          toast.success('名称已更新');
          await refresh(currentDocument?.id ?? null);
          await triggerAutoSync('rename', false, updated.id);
        }}
      />

      <AnimatedDialog open={replaceDialogOpen} label="替换文本" onClose={() => setReplaceDialogOpen(false)}>
            <div className="border-b px-6 py-4" style={{ borderColor: border }}>
              <h2 className="text-lg font-semibold" style={{ color: accent }}>替换文本</h2>
              <p className="mt-1 text-sm opacity-70">对当前文档执行全文替换。</p>
            </div>
            <div className="space-y-4 px-6 py-5">
              <div>
                <div className="mb-2 text-sm opacity-75">查找</div>
                <input
                  value={replaceFindValue}
                  onChange={(event) => setReplaceFindValue(event.target.value)}
                  className="w-full border px-3 py-2 text-sm outline-none"
                  style={{ borderColor: border, backgroundColor: 'transparent', color: accent }}
                  placeholder="输入要查找的文本"
                />
              </div>
              <div>
                <div className="mb-2 text-sm opacity-75">替换为</div>
                <input
                  value={replaceNextValue}
                  onChange={(event) => setReplaceNextValue(event.target.value)}
                  className="w-full border px-3 py-2 text-sm outline-none"
                  style={{ borderColor: border, backgroundColor: 'transparent', color: accent }}
                  placeholder="输入替换后的文本"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t px-6 py-4" style={{ borderColor: border }}>
              <button
                type="button"
                className="border px-4 py-2 text-sm"
                style={{ borderColor: border, color: accent }}
                onClick={() => setReplaceDialogOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="border px-4 py-2 text-sm"
                style={{ borderColor: border, backgroundColor: accentBg, color: accent }}
                onClick={() => void handleReplaceSubmit()}
                disabled={!replaceFindValue.trim()}
              >
                应用替换
              </button>
            </div>
      </AnimatedDialog>

      <DocumentMoveDialog onBusyChange={busy => { moveBusy.current = busy; }} source={moveTarget} documents={documents} onClose={() => setMoveTarget(null)} onMove={handleMoveBySelection} />

    </div>
  );
}
