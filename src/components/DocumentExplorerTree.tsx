'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, Folder, FolderOpen, Heart } from 'lucide-react';
import { useTheme } from '@/components/ThemeProvider';
import type { DocumentSummary } from '@/lib/api';
import { moveDestinations } from '@/lib/documentMove';
import type { DocumentPathItem } from '@/lib/documentNavigation';
import {
  getThemeAccentBgColor,
  getThemeAccentColor,
  getThemeBorderColor,
  getThemeMutedColor,
  getThemeSurfaceColor,
  getThemeTextColor,
} from '@/lib/themeStyles';

type TreeNode = {
  id: string;
  name: string;
  type: 'folder' | 'file';
  children?: TreeNode[];
  document: DocumentSummary;
};

type DragTarget = string | null | undefined;

type PointerDrag = {
  source: DocumentSummary;
  pointerId: number;
  row: HTMLElement;
  startX: number;
  startY: number;
  destinations?: Set<string>;
};
type DragPreview = {
  source: DocumentSummary;
  currentX: number;
  currentY: number;
  targetParentId: DragTarget;
};

function buildDocumentTree(documents: DocumentSummary[], rootParentId: string | null): TreeNode[] {
  const byParent = new Map<string | null, DocumentSummary[]>();
  for (const document of documents) {
    const parentId = document.parent_id ?? null;
    const bucket = byParent.get(parentId) ?? [];
    bucket.push(document);
    byParent.set(parentId, bucket);
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    [...nodes]
      .sort((left, right) => {
        if (left.type !== right.type) {
          return left.type === 'folder' ? -1 : 1;
        }
        return left.name.localeCompare(right.name, 'zh-Hans-CN');
      })
      .map((node) => ({
        ...node,
        children: node.children ? sortNodes(node.children) : undefined,
      }));

  const buildLevel = (parentId: string | null): TreeNode[] => {
    const siblings = byParent.get(parentId) ?? [];
    return sortNodes(
      siblings.map((document) => ({
        id: document.id,
        name: document.title || (document.node_kind === 'folder' ? 'Untitled Folder' : 'Untitled'),
        type: document.node_kind === 'folder' ? 'folder' : 'file',
        document,
        children: document.node_kind === 'folder' ? buildLevel(document.id) : undefined,
      }))
    );
  };

  return buildLevel(rootParentId);
}

function crossedDragThreshold(drag: PointerDrag, event: React.PointerEvent): boolean {
  return !!drag.destinations || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6;
}

type TreeItemProps = {
  node: TreeNode;
  level: number;
  selectedId: string | null;
  expandedFolders: Set<string>;
  draggingSourceId: string | null;
  dragTargetId: DragTarget;
  onToggleFolder: (folderId: string) => void;
  onSelectDocument: (id: string) => void;
  onNodeContextMenu: (event: React.MouseEvent, document: DocumentSummary) => void;
  onPointerStart: (event: React.PointerEvent<HTMLElement>, document: DocumentSummary) => void;
};

function TreeItem({
  node,
  level,
  selectedId,
  expandedFolders,
  draggingSourceId,
  dragTargetId,
  onToggleFolder,
  onSelectDocument,
  onNodeContextMenu,
  onPointerStart,
}: TreeItemProps) {
  const handled = useRef(false);
  const { theme } = useTheme();
  const accent = getThemeAccentColor(theme);
  const accentBg = getThemeAccentBgColor(theme);
  const text = getThemeTextColor(theme);

  const isFolder = node.type === 'folder';
  const isExpanded = isFolder && expandedFolders.has(node.id);
  const isSelected = !isFolder && node.document.id === selectedId;
  const isDragging = draggingSourceId === node.id;
  const isDropTarget = isFolder && dragTargetId === node.id;

  const handleActivate = () => {
    if (isFolder) {
      onToggleFolder(node.id);
      return;
    }
    onSelectDocument(node.document.id);
  };

  return (
    <div className="relative">
      <div
        data-drop-folder-id={isFolder ? node.id : undefined}
        data-drop-active={isDropTarget || undefined}
        onPointerDown={(event) => {
          handled.current = false;
          onPointerStart(event, node.document);
        }}
        onPointerCancel={() => { handled.current = true; }}
        onClick={() => { if (!handled.current) handleActivate(); }}
        onContextMenu={(event) => { handled.current = true; onNodeContextMenu(event, node.document); }}
        className="library-tree-item flex w-full select-none items-center gap-1.5 rounded px-2 py-1.5 text-left text-[13px]"
        style={{
          paddingLeft: `${8 + level * 14}px`,
          color: text,
          outline: isDropTarget ? `1px solid ${accent}` : isSelected ? `1px solid ${accentBg}` : 'none',
          opacity: isDragging ? 0.45 : 1,
          cursor: isDragging ? 'grabbing' : 'pointer',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={isFolder ? isExpanded : undefined}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') {
            return;
          }
          event.preventDefault();
          handleActivate();
        }}
      >
        {isFolder ? (
          <>
            <ChevronRight size={14} className={`shrink-0 transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
            {isExpanded ? (
              <FolderOpen size={14} className="shrink-0" style={{ color: accent }} />
            ) : (
              <Folder size={14} className="shrink-0" style={{ color: accent }} />
            )}
          </>
        ) : (
          <>
            <div className="w-[14px] shrink-0" />
            <FileText size={13} className="shrink-0" style={{ color: accent }} />
          </>
        )}
        <span className="truncate">{node.name}</span>
        {node.document.is_favorite && <Heart size={12} className="ml-auto shrink-0" style={{ color: accent }} fill="currentColor" />}
      </div>

      {isFolder && isExpanded && node.children && (
        <div className="space-y-0.5">
          {node.children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              level={level + 1}
              selectedId={selectedId}
              expandedFolders={expandedFolders}
              draggingSourceId={draggingSourceId}
              dragTargetId={dragTargetId}
              onToggleFolder={onToggleFolder}
              onSelectDocument={onSelectDocument}
              onNodeContextMenu={onNodeContextMenu}
              onPointerStart={onPointerStart}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function DocumentExplorerTree({
  documents,
  allDocuments,
  dragEnabled,
  folderPath,
  onOpenFolder,
  selectedId,
  expandedFolders,
  onToggleFolder,
  onSelectDocument,
  onNodeContextMenu,
  onMoveNode,
  rootParentId = null,
}: {
  documents: DocumentSummary[];
  allDocuments: DocumentSummary[];
  dragEnabled: boolean;
  folderPath: DocumentPathItem[];
  onOpenFolder: (id: string | null) => void;
  selectedId: string | null;
  expandedFolders: Set<string>;
  onToggleFolder: (folderId: string) => void;
  onSelectDocument: (id: string) => void;
  onNodeContextMenu: (event: React.MouseEvent, document: DocumentSummary) => void;
  onMoveNode: (sourceId: string, targetParentId: string | null) => Promise<void>;
  rootParentId?: string | null;
}) {
  const { theme } = useTheme();
  const accent = getThemeAccentColor(theme);
  const accentBg = getThemeAccentBgColor(theme);
  const border = getThemeBorderColor(theme);
  const surface = getThemeSurfaceColor(theme);
  const muted = getThemeMutedColor(theme);
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const activeDrag = useRef<PointerDrag | null>(null);
  const suppressClick = useRef(false);

  const tree = useMemo(() => buildDocumentTree(documents, rootParentId), [documents, rootParentId]);

  const endDrag = useCallback((blockClick: boolean) => {
    const drag = activeDrag.current;
    if (!drag) return;
    activeDrag.current = null;
    suppressClick.current = blockClick;
    if (drag.row.hasPointerCapture(drag.pointerId)) drag.row.releasePointerCapture(drag.pointerId);
    setPreview(null);
  }, []);

  useEffect(() => {
    if (!dragEnabled) return;
    const cancel = () => endDrag(true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !activeDrag.current) return;
      event.preventDefault();
      cancel();
    };
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [dragEnabled, endDrag]);

  const startDrag = (event: React.PointerEvent<HTMLElement>, source: DocumentSummary) => {
    if (!dragEnabled || !event.isPrimary || event.pointerType !== 'mouse' || event.button !== 0) return;
    const row = event.currentTarget;
    row.setPointerCapture(event.pointerId);
    activeDrag.current = { source, row, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY };
  };

  const resolveTarget = (event: React.PointerEvent<HTMLDivElement>, drag: PointerDrag): DragTarget => {
    drag.destinations ??= new Set(moveDestinations(allDocuments, drag.source).map(folder => folder.id));
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-drop-root], [data-drop-folder-id]');
    if (!target || !event.currentTarget.contains(target)) return undefined;
    const parentId = target.dataset.dropFolderId ?? null;
    if (parentId === drag.source.parent_id || (parentId !== null && !drag.destinations.has(parentId))) return undefined;
    return parentId;
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = activeDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      endDrag(true);
      return;
    }
    if (!crossedDragThreshold(drag, event)) return;
    setPreview({ source: drag.source, currentX: event.clientX, currentY: event.clientY, targetParentId: resolveTarget(event, drag) });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = activeDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || event.button !== 0) return;
    if (!crossedDragThreshold(drag, event)) {
      endDrag(!drag.row.contains(document.elementFromPoint(event.clientX, event.clientY)));
      return;
    }
    const parentId = resolveTarget(event, drag);
    endDrag(true);
    if (parentId !== undefined) void onMoveNode(drag.source.id, parentId);
  };

  const cancelDrag = (event: React.PointerEvent) => {
    if (activeDrag.current?.pointerId === event.pointerId) endDrag(true);
  };

  const rootDropActive = preview?.targetParentId === rootParentId;
  const draggingSourceId = preview?.source.id ?? null;
  const dragTargetId = preview?.targetParentId;

  return (
    <div
      className="relative"
      onDragStart={event => event.preventDefault()}
      onPointerDownCapture={() => { suppressClick.current = false; }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
      onClickCapture={event => {
        if (!suppressClick.current || event.detail === 0) return;
        event.stopPropagation();
        suppressClick.current = false;
      }}
    >
      <nav aria-label="分组位置" className="mb-2 flex flex-wrap items-center gap-1 border-b pb-2 text-xs" style={{ borderColor: border }}>
        {rootParentId && <button type="button" aria-label="返回上一级分组" className="p-2"
          onClick={() => onOpenFolder(folderPath.at(-1)?.parent_id ?? null)}><ArrowLeft size={14} /></button>}
        <button type="button" data-drop-root="true" data-drop-active={dragTargetId === null || undefined}
          className="library-drop-crumb px-1 py-2 hover:underline" onClick={() => onOpenFolder(null)}>文档库</button>
        {folderPath.map((item, index) => <React.Fragment key={item.id}>
          <ChevronRight size={12} className="opacity-40" />
          <button type="button" aria-current={index === folderPath.length - 1 ? 'location' : undefined}
            data-drop-folder-id={item.id} data-drop-active={dragTargetId === item.id || undefined}
            className="library-drop-crumb max-w-32 truncate px-1 py-2 hover:underline" title={item.title}
            onClick={() => onOpenFolder(item.id)}>{item.title}</button>
        </React.Fragment>)}
      </nav>

      {dragEnabled && tree.length > 0 && <div
        data-drop-root={rootParentId === null ? 'true' : undefined}
        data-drop-folder-id={rootParentId ?? undefined}
        className="document-drag-hint mb-2 rounded border border-dashed px-3 py-2 text-[11px] transition-colors"
        style={{
          borderColor: rootDropActive ? accent : border,
          backgroundColor: rootDropActive ? `${accentBg}4d` : 'transparent',
          color: rootDropActive ? accent : muted,
          opacity: preview ? 1 : 0.72,
        }}
      >
        {rootParentId ? '拖到这里移至当前分组' : '拖到这里移回根目录'}
      </div>}

      {tree.length === 0 && <div className="px-3 py-2 text-[12px]" style={{ color: muted }}>这一栏暂时是空的</div>}

      {preview && (
        <div
          className="pointer-events-none fixed z-[10020] rounded border px-2 py-1 text-[12px] shadow-lg"
          style={{
            left: `${preview.currentX + 14}px`,
            top: `${preview.currentY + 14}px`,
            backgroundColor: surface,
            borderColor: border,
            color: accent,
          }}
        >
          {preview.source.title}
        </div>
      )}

      <div className="space-y-0.5">
        {tree.map((node) => (
          <TreeItem
            key={node.id}
            node={node}
            level={0}
            selectedId={selectedId}
            expandedFolders={expandedFolders}
            draggingSourceId={draggingSourceId}
            dragTargetId={dragTargetId}
            onToggleFolder={onToggleFolder}
            onSelectDocument={onSelectDocument}
            onNodeContextMenu={onNodeContextMenu}
            onPointerStart={startDrag}
          />
        ))}
      </div>
    </div>
  );
}
