import type { Node as PMNode } from '@tiptap/pm/model';
import type { Mapping } from '@tiptap/pm/transform';
import type { Rect } from './crops';
import type { Pin } from './settle';

type CropPositions = ReadonlyMap<string, Rect | null>;

export type DrawingPins = {
  pins: WeakMap<PMNode, Pin>;
  built: WeakSet<PMNode>;
  crops?: CropPositions;
};

const cropKey = (r: Rect) => JSON.stringify([r.file, r.env, r.hash, r.n]);

export function cropPositions(rects: readonly Rect[]): CropPositions {
  const positions = new Map<string, Rect | null>();
  for (const rect of rects) {
    const key = cropKey(rect);
    positions.set(key, positions.has(key) ? null : rect);
  }
  return positions;
}

/** The old anchor is safe only when the live crop of the same source fits in its old box. */
export function restoredCrop(crops: CropPositions | undefined, rect: Rect) {
  const old = crops?.get(cropKey(rect));
  if (old && old.x === rect.x && old.w === rect.w && old.h === rect.h && old.fit === rect.fit)
    return old;
}

export function keepUnchangedPins(
  { pins, built }: DrawingPins,
  before: PMNode,
  after: PMNode,
  mapping: Mapping,
) {
  let kept = false;
  before.descendants((node, pos) => {
    if (!node.isBlock) return false;
    const pinned = pins.has(node);
    if (!pinned && !built.has(node)) return;
    const start = mapping.mapResult(pos, 1);
    const end = mapping.mapResult(pos + node.nodeSize, -1);
    if (
      start.deleted ||
      end.deleted ||
      end.pos - start.pos !== node.nodeSize ||
      after.nodeAt(start.pos) !== node
    ) {
      pins.delete(node);
      built.delete(node);
    } else if (pinned) kept = true;
  });
  return kept;
}

type Snapshot = {
  source: string;
  doc: PMNode;
  places: Map<number, { pin: Pin | undefined; built: boolean }>;
  crops?: CropPositions;
};

export function historyPins() {
  const recent: Snapshot[] = [];
  return {
    remember(source: string, doc: PMNode, drawing: DrawingPins) {
      const places: Snapshot['places'] = new Map();
      let hasPins = false;
      doc.descendants((node, pos) => {
        const pin = drawing.pins.get(node);
        const built = drawing.built.has(node);
        if (pin) hasPins = true;
        if (pin || built) places.set(pos, { pin, built });
      });
      if (!hasPins) return;
      const i = recent.findIndex((entry) => entry.source === source);
      if (i >= 0) recent.splice(i, 1);
      recent.unshift({ source, doc, places, crops: drawing.crops });
      if (recent.length > 3) recent.pop();
    },
    restore(source: string, doc: PMNode): DrawingPins | undefined {
      const entry = recent.find((entry) => entry.source === source && entry.doc.eq(doc));
      if (!entry) return;
      const pins = new WeakMap<PMNode, Pin>();
      const built = new WeakSet<PMNode>();
      doc.descendants((node, pos) => {
        const place = entry.places.get(pos);
        if (place?.pin) pins.set(node, place.pin);
        if (place?.built) built.add(node);
      });
      return { pins, built, crops: entry.crops };
    },
    clear() {
      recent.length = 0;
    },
  };
}
