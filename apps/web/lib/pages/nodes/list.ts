import { type BuiltLine, pxOf, shiftOf } from '../anchors';
import { listIndent } from '../indent';
import type { Frame } from '../sheets';

/** A pinned item's line box is relative to its own column, even when its rows reflow. */
export function listBoxOf(line: BuiltLine, f: Frame, depth: number) {
  const width = pxOf(line.width);
  const shift = shiftOf(line, f, listIndent(f.size, f.listMargin, depth));
  if (width > 0 && width <= f.colW && Number.isFinite(shift)) return { shift, width };
}
