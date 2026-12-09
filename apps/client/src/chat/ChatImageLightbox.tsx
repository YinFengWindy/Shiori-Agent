import { CaretLeft, CaretRight, Plus, Minus, ArrowsOut, FolderPlus, DownloadSimple, ShareNetwork } from "@phosphor-icons/react";
import { useChatImageGestures } from "./useChatImageGestures";
import { iconButtonClass } from "@yinfengwindy/shiori-sdk";
import React from "react";
import { useChatMediaSource } from "./useChatMediaSource";
import { useEffect, useRef, useState } from "react";
import {
  clampChatImageOffset,
  fitChatImageToStage,
  type ChatImageLightboxSize,
} from "./chatImageLightboxLayout";
import { clampChatImageZoom, getNextChatImageZoom } from "./chatImageLightboxState";
import { DeleteIcon, LocateIcon } from "../shared/icons";
import { useClientOverlay } from "../navigation/ClientNavigation";

/** Actual lightbox actions supplied by a shell or shared business feature. */
export type ChatImageLightboxProps = {
  addToLibrary?: { run(): void; busy: boolean; enabled: boolean };
  save?: { run(): void; busy: boolean; enabled: boolean };
  share?: { run(): void; busy: boolean; enabled: boolean };
  notice?: string;
  canGoToNext: boolean;
  canGoToPrevious: boolean;
  canLocateMessage: boolean;
  pluginActions?: React.ReactNode;
  imagePath: string;
  open: boolean;
  onClose: () => void;
  onGoToNext: () => void;
  onGoToPrevious: () => void;
  onLocateMessage: () => void;
};

/** Renders the enlarged chat image preview dialog for the selected sidebar image. */
export function ChatImageLightbox({
  addToLibrary,
  save,
  share,
  notice,
  canGoToNext,
  canGoToPrevious,
  canLocateMessage,
  pluginActions,
  imagePath,
  open,
  onClose,
  onGoToNext,
  onGoToPrevious,
  onLocateMessage,
}: ChatImageLightboxProps) {
  useClientOverlay(open, { dismiss: onClose });
  const source = useChatMediaSource(imagePath);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [imageNaturalSize, setImageNaturalSize] = useState<ChatImageLightboxSize>({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState<ChatImageLightboxSize>({ width: 0, height: 0 });
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const navigationButtonClass =
    "pointer-events-auto grid h-10 w-10 place-items-center rounded-full border border-transparent bg-transparent text-ink-secondary transition hover:border-black hover:bg-white/92 hover:text-ink focus:outline-none disabled:cursor-default disabled:opacity-40";
  const fittedImageSize = fitChatImageToStage(stageSize, imageNaturalSize);
  const gestures = useChatImageGestures({ zoom, offset, stageSize, imageSize: fittedImageSize, setZoom, setOffset, previous: canGoToPrevious ? onGoToPrevious : undefined, next: canGoToNext ? onGoToNext : undefined });

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleEscape(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      if (event.key === "ArrowLeft" && canGoToPrevious) {
        event.preventDefault();
        onGoToPrevious();
        return;
      }
      if (event.key === "ArrowRight" && canGoToNext) {
        event.preventDefault();
        onGoToNext();
      }
    }

    window.addEventListener("keydown", handleEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleEscape);
    };
  }, [canGoToNext, canGoToPrevious, onClose, onGoToNext, onGoToPrevious, open]);

  useEffect(() => {
    if (!open) return;
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    gestures.reset();
    // Reset belongs to the selected image, not transient pointer updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imagePath, open]);

  useEffect(() => {
    if (!open) return undefined;
    const stage = stageRef.current;
    if (!stage) return undefined;

    const updateStageSize = () => {
      const rect = stage.getBoundingClientRect();
      const nextSize = { width: rect.width, height: rect.height };
      setStageSize((currentSize) => (
        currentSize.width === nextSize.width && currentSize.height === nextSize.height
          ? currentSize
          : nextSize
      ));
    };

    updateStageSize();

    const resizeObserver = new ResizeObserver(() => updateStageSize());
    resizeObserver.observe(stage);
    window.addEventListener("resize", updateStageSize);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateStageSize);
    };
  }, [open]);

  useEffect(() => {
    setOffset((currentOffset) => {
      const nextOffset = clampChatImageOffset(currentOffset, stageSize, fittedImageSize, clampChatImageZoom(zoom));
      return currentOffset.x === nextOffset.x && currentOffset.y === nextOffset.y ? currentOffset : nextOffset;
    });
  }, [fittedImageSize, stageSize, zoom]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled),a[href],[tabindex='0']") ?? []);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener("keydown", trap);
    return () => { window.removeEventListener("keydown", trap); previousFocus?.focus({ preventScroll: true }); };
  }, [open]);

  if (!open || !imagePath) {
    return null;
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    setZoom((currentZoom) => clampChatImageZoom(getNextChatImageZoom(currentZoom, event.deltaY)));
  }

  return (
    <div className="chat-image-lightbox fixed inset-0 z-40 flex items-center justify-center px-4 py-6">
      <button
        className="motion-fade-enter absolute inset-0 border-0 bg-[rgba(15,23,42,0.56)] p-0 backdrop-blur-[8px]"
        type="button"
        aria-label="关闭聊天图片预览"
        onClick={onClose}
      />
      <section
        ref={dialogRef}
        className="motion-dialog-enter relative z-[1] grid h-full max-h-[min(92vh,980px)] w-full max-w-[min(92vw,1400px)] min-h-0 min-w-0 place-items-center overflow-hidden rounded-xl bg-surface-soft p-5 shadow-pop"
        role="dialog"
        aria-modal="true"
        aria-label="聊天图片放大预览"
      >
        <button
          ref={closeRef}
          className="absolute right-4 top-4 z-[3] grid h-10 w-10 place-items-center rounded-full border border-line-soft bg-white/94 text-ink shadow-soft transition hover:border-black hover:bg-white"
          type="button"
          aria-label="关闭聊天图片弹层"
          onClick={onClose}
        >
          <DeleteIcon className="h-3.5 w-3.5 fill-current" />
        </button>
        <div
          ref={stageRef}
          className="relative grid h-full w-full min-h-0 min-w-0 place-items-center overflow-hidden rounded-xl bg-surface-soft"
          onWheel={handleWheel}
        >
          <div className="pointer-events-none absolute inset-y-0 left-0 z-[2] flex items-center pl-4">
            <button
              className={navigationButtonClass}
              type="button"
              aria-label="查看上一张聊天图片"
              onClick={onGoToPrevious}
              disabled={!canGoToPrevious}
            >
              <CaretLeft className="h-4 w-4" />
            </button>
          </div>
          <div
            className={`grid h-full w-full min-h-0 min-w-0 place-items-center select-none ${gestures.dragging ? "cursor-grabbing" : "cursor-grab"}`}
            style={{ touchAction: "none", transform: `translate(${offset.x}px, ${offset.y}px) scale(${clampChatImageZoom(zoom)})` }}
            onPointerDown={gestures.start}
            onPointerMove={gestures.move}
            onPointerUp={gestures.end}
            onPointerCancel={gestures.end}
            onLostPointerCapture={gestures.end}
          >
            <img
              className="block object-contain"
              key={source.attempt}
              src={source.url}
              onError={source.onError}
              alt="聊天图片"
              draggable={false}
              style={{ width: fittedImageSize.width || undefined, height: fittedImageSize.height || undefined }}
              onLoad={(event) => {
                source.onLoad();
                const nextSize = {
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                };
                setImageNaturalSize((currentSize) => (
                  currentSize.width === nextSize.width && currentSize.height === nextSize.height
                    ? currentSize
                    : nextSize
                ));
              }}
            />
          </div>
          <div className="pointer-events-none absolute inset-y-0 right-0 z-[2] flex items-center pr-4">
            <button
              className={navigationButtonClass}
              type="button"
              aria-label="查看下一张聊天图片"
              onClick={onGoToNext}
              disabled={!canGoToNext}
            >
              <CaretRight className="h-4 w-4" />
            </button>
          </div>
          {source.failed ? <div className="absolute inset-0 z-[2] grid place-items-center bg-surface-soft"><button type="button" className={iconButtonClass} onClick={() => void source.retry()} aria-label="重新加载图片">重试</button></div> : null}
          <div className="absolute left-4 top-4 z-[3] flex gap-2">
            <button className={iconButtonClass} type="button" aria-label="缩小图片" disabled={zoom <= 1} onClick={() => setZoom(value => clampChatImageZoom(value - 0.5))}><Minus /></button>
            <button className={iconButtonClass} type="button" aria-label="放大图片" disabled={zoom >= 4} onClick={() => setZoom(value => clampChatImageZoom(value + 0.5))}><Plus /></button>
            <button className={iconButtonClass} type="button" aria-label="适应屏幕" onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }}><ArrowsOut /></button>
          </div>
          <div className="pointer-events-none absolute bottom-4 right-4 z-[2] flex items-center gap-3">
            {pluginActions}
            {notice ? <span className="text-caption text-ink-secondary" role="status">{notice}</span> : null}
            {save ? <button className={`pointer-events-auto ${iconButtonClass}`} type="button" aria-label="保存图片" disabled={!save.enabled || save.busy} onClick={save.run}>
              <DownloadSimple className="h-4 w-4" aria-hidden="true" />
            </button> : null}
            {share ? <button className={`pointer-events-auto ${iconButtonClass}`} type="button" aria-label="分享图片" disabled={!share.enabled || share.busy} onClick={share.run}><ShareNetwork className="h-4 w-4" aria-hidden="true" /></button> : null}
            <button
              className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full border border-line-soft bg-white/94 text-ink shadow-soft transition hover:border-black hover:bg-white disabled:cursor-default disabled:opacity-40"
              type="button"
              aria-label="定位到对应消息"
              onClick={onLocateMessage}
              disabled={!canLocateMessage}
            >
              <LocateIcon className="h-5 w-5 fill-current" />
            </button>
            {addToLibrary ? <button
              className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full border border-line-soft bg-white/94 text-ink shadow-soft transition hover:border-black hover:bg-white disabled:cursor-default disabled:opacity-40"
              type="button"
              aria-label="加入素材库"
              onClick={addToLibrary.run}
              disabled={!addToLibrary.enabled || addToLibrary.busy}
            >
              {addToLibrary.busy ? (
                <span className="text-[11px] font-medium">...</span>
              ) : (
                <FolderPlus className="h-5 w-5" />
              )}
            </button> : null}
          </div>
        </div>
      </section>
    </div>
  );
}
