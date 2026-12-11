import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

interface UseTableBulkSelectionOptions<T extends string> {
  orderedIds: T[];
  selectedIds: Set<T>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<T>>>;
  isSelectable?: (id: T) => boolean;
}

export function useTableBulkSelection<T extends string>({
  orderedIds,
  selectedIds,
  setSelectedIds,
  isSelectable,
}: UseTableBulkSelectionOptions<T>) {
  const lastAnchorIdRef = useRef<T | null>(null);
  const dragActiveRef = useRef(false);
  const dragTargetRef = useRef(true);
  const suppressNextClickRef = useRef(false);

  const canSelect = useCallback(
    (id: T) => (isSelectable ? isSelectable(id) : true),
    [isSelectable]
  );

  useEffect(() => {
    const handleMouseUp = () => {
      if (dragActiveRef.current) {
        dragActiveRef.current = false;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  const handleItemClick = useCallback(
    (id: T, event?: React.MouseEvent | React.ChangeEvent) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      if (!canSelect(id)) return;

      const shiftKey = Boolean(event && 'shiftKey' in event && event.shiftKey);
      const anchor = lastAnchorIdRef.current;

      if (shiftKey && anchor && anchor !== id) {
        const anchorIdx = orderedIds.indexOf(anchor);
        const currentIdx = orderedIds.indexOf(id);
        if (anchorIdx !== -1 && currentIdx !== -1) {
          const start = Math.min(anchorIdx, currentIdx);
          const end = Math.max(anchorIdx, currentIdx);
          const shouldSelect = !selectedIds.has(id);
          setSelectedIds(prev => {
            const next = new Set(prev);
            for (let i = start; i <= end; i++) {
              const targetId = orderedIds[i];
              if (!canSelect(targetId)) continue;
              if (shouldSelect) next.add(targetId);
              else next.delete(targetId);
            }
            return next;
          });
          lastAnchorIdRef.current = id;
          return;
        }
      }

      setSelectedIds(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      lastAnchorIdRef.current = id;
    },
    [canSelect, orderedIds, selectedIds, setSelectedIds]
  );

  const handleDragStart = useCallback(
    (id: T, event: React.MouseEvent) => {
      if (event.button !== 0 || event.shiftKey) return;
      if (!canSelect(id)) return;
      event.preventDefault();
      event.stopPropagation();

      const targetState = !selectedIds.has(id);
      dragActiveRef.current = true;
      dragTargetRef.current = targetState;
      suppressNextClickRef.current = true;
      lastAnchorIdRef.current = id;

      setSelectedIds(prev => {
        const next = new Set(prev);
        if (targetState) next.add(id);
        else next.delete(id);
        return next;
      });
    },
    [canSelect, selectedIds, setSelectedIds]
  );

  const handleDragEnter = useCallback(
    (id: T) => {
      if (!dragActiveRef.current) return;
      if (!canSelect(id)) return;
      const targetState = dragTargetRef.current;
      setSelectedIds(prev => {
        const has = prev.has(id);
        if (has === targetState) return prev;
        const next = new Set(prev);
        if (targetState) next.add(id);
        else next.delete(id);
        return next;
      });
    },
    [canSelect, setSelectedIds]
  );

  return {
    handleItemClick,
    handleDragStart,
    handleDragEnter,
  };
}
