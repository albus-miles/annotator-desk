// Stable group IDs carry annotation meaning. Card ordering only rearranges
// complete linked instruction sets; it never rewrites geometry or options.
export function instructionCards(shapes, regionOptions = {}) {
  const cards = [], byChange = new Map(), seenGroups = new Set();
  for (const shape of shapes) {
    const groupId = shape?.groupId;
    if (typeof groupId !== 'string' || !groupId || seenGroups.has(groupId)) continue;
    seenGroups.add(groupId);
    const changeId = regionOptions[groupId]?.changeId || groupId;
    let card = byChange.get(changeId);
    if (!card) { card = { changeId, groupId, groupIds: [] }; byChange.set(changeId, card); cards.push(card); }
    card.groupIds.push(groupId);
  }
  return cards;
}

export function reorderItemShapes(shapes, regionOptions, sourceGroupId, targetGroupId, placement = 'before') {
  const cards = instructionCards(shapes, regionOptions);
  const groupOrder = [...new Set(shapes.map(shape => shape?.groupId).filter(id => typeof id === 'string' && id))];
  const unchanged = () => ({ shapes, changed: false, groupOrder });
  const source = cards.findIndex(card => card.groupIds.includes(sourceGroupId));
  const target = cards.findIndex(card => card.groupIds.includes(targetGroupId));
  if (source < 0 || target < 0 || source === target || !['before', 'after'].includes(placement)) return unchanged();
  const next = [...cards], [moved] = next.splice(source, 1);
  const targetIndex = next.findIndex(card => card === cards[target]);
  next.splice(targetIndex + (placement === 'after' ? 1 : 0), 0, moved);
  if (next.every((card, index) => card === cards[index])) return unchanged();
  const order = next.flatMap(card => card.groupIds), rank = new Map(order.map((id, index) => [id, index]));
  const ordered = shapes.map((shape, index) => ({ shape, index })).filter(entry => rank.has(entry.shape?.groupId))
    .sort((a, b) => rank.get(a.shape.groupId) - rank.get(b.shape.groupId) || a.index - b.index).map(entry => entry.shape);
  let cursor = 0;
  // Non-item overlays, if present in future packages, retain their own slots.
  const reordered = shapes.map(shape => rank.has(shape?.groupId) ? ordered[cursor++] : shape);
  return { shapes: reordered, changed: true, groupOrder: order };
}
