// Clone an instruction as an independent set. Paired moves and linked targets
// retain their roles, with fresh IDs and an offset clamped per screenshot.
export function duplicateInstruction({ shapes, comments, options, screenshots, groupId, nextGroupId }) {
  const source = options[groupId]?.changeId || groupId;
  const original = shapes.filter(shape => (options[shape.groupId]?.changeId || shape.groupId) === source);
  if (!original.length) throw new Error('Select a box to duplicate.');
  const frames = new Map(screenshots.map(shot => [shot.id, shot]));
  const occupied = new Set(shapes.flatMap(shape => [shape.groupId, options[shape.groupId]?.changeId]));
  const ids = new Map(), offsets = new Map();
  for (const box of original) {
    if (!ids.has(box.groupId)) {
      let id;
      do { id = 'region-' + nextGroupId++; } while (occupied.has(id));
      ids.set(box.groupId,id);
    }
    const shot = frames.get(box.screenshotId);
    if (!shot?.width || !shot?.height) throw new Error('Open each referenced screenshot before duplicating.');
    const bounds = offsets.get(shot.id) || { minX:shot.width, minY:shot.height, maxX:shot.width, maxY:shot.height };
    bounds.minX = Math.min(bounds.minX, box.x);
    bounds.minY = Math.min(bounds.minY, box.y);
    bounds.maxX = Math.min(bounds.maxX, shot.width - box.x - box.width);
    bounds.maxY = Math.min(bounds.maxY, shot.height - box.y - box.height);
    offsets.set(shot.id, bounds);
  }
  const shift = (leading,trailing) => trailing >= 20 ? 20 :
    leading > trailing ? -Math.min(20,leading) : Math.max(0,trailing);
  const copies = original.map(box => {
    const {minX,minY,maxX,maxY} = offsets.get(box.screenshotId);
    return { ...structuredClone(box), groupId:ids.get(box.groupId),
      x:box.x + shift(minX,maxX), y:box.y + shift(minY,maxY) };
  });
  const changeId = ids.values().next().value;
  const copiedOptions = {}, copiedComments = {};
  for (const [from,id] of ids) {
    copiedOptions[id] = { ...structuredClone(options[from] || {}), changeId };
    copiedComments[id] = comments[from] || '';
  }
  return { copies, copiedOptions, copiedComments, changeId, nextGroupId };
}
