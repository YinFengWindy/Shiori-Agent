import { useRef, useState } from "react";
import type React from "react";
import { clampChatImageOffset, type ChatImageLightboxSize } from "./chatImageLightboxLayout";
import { clampChatImageZoom } from "./chatImageLightboxState";

type Point = { x: number; y: number };
type Gesture = { points: Point[]; zoom: number; offset: Point; swipable: boolean };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (points: Point[]) => points.length > 1
  ? { x: (points[0]!.x + points[1]!.x) / 2, y: (points[0]!.y + points[1]!.y) / 2 }
  : points[0]!;

/** Pointer gestures share one transform for mouse pan, touch pan, pinch and paging. */
export function useChatImageGestures({ zoom, offset, stageSize, imageSize, setZoom, setOffset, previous, next }: {
  zoom: number;
  offset: Point;
  stageSize: ChatImageLightboxSize;
  imageSize: ChatImageLightboxSize;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  setOffset: React.Dispatch<React.SetStateAction<Point>>;
  previous?: () => void;
  next?: () => void;
}) {
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const [dragging, setDragging] = useState(false);

  function start(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current = { points: [...pointers.current.values()], zoom, offset, swipable: pointers.current.size === 1 && zoom === 1 };
    setDragging(true);
  }
  function move(event: React.PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId) || !gesture.current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = gesture.current;
    const current = [...pointers.current.values()];
    const pinching = current.length >= 2 && start.points.length >= 2;
    const nextZoom = pinching
      ? clampChatImageZoom(start.zoom * distance(current[0]!, current[1]!) / Math.max(1, distance(start.points[0]!, start.points[1]!)))
      : zoom;
    const from = center(start.points), to = center(current);
    setZoom(nextZoom);
    setOffset(clampChatImageOffset({ x: start.offset.x + to.x - from.x, y: start.offset.y + to.y - from.y }, stageSize, imageSize, nextZoom));
  }
  function end(event: React.PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return;
    const start = gesture.current;
    pointers.current.delete(event.pointerId);
    if (event.type === "pointerup" && start?.swipable && pointers.current.size === 0) {
      const dx = event.clientX - start.points[0]!.x;
      const dy = event.clientY - start.points[0]!.y;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) next?.(); else previous?.();
      }
    }
    gesture.current = pointers.current.size
      ? { points: [...pointers.current.values()], zoom, offset, swipable: false }
      : null;
    setDragging(pointers.current.size > 0);
  }
  function reset() {
    pointers.current.clear();
    gesture.current = null;
    setDragging(false);
  }
  return { dragging, start, move, end, reset };
}
