export const ITEM_ORDER_MIME = 'application/x-annotator-item-order';

export function createItemOrderControls({ container, isBusy = () => false, onReorder }) {
  let drag = null;
  const attached = new WeakSet();
  const hasOrderData = event => [...(event.dataTransfer?.types || [])].includes(ITEM_ORDER_MIME);
  function clearMarkers() {
    container.querySelectorAll('[data-item-order-drop]').forEach(card => { delete card.dataset.itemOrderDrop; card.classList.remove('item-order-target'); });
  }
  function reset() {
    drag = null; clearMarkers();
    container.querySelectorAll('.item-order-dragging').forEach(card => card.classList.remove('item-order-dragging'));
  }
  function placementAt(card, event) {
    const bounds = card.getBoundingClientRect();
    return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
  }
  function attach(card, { groupId, number, header = card.querySelector('.region-heading') || card }) {
    if (attached.has(card)) return null;
    attached.add(card); card.dataset.orderGroupId = groupId;
    const handle = document.createElement('button'); handle.type = 'button'; handle.className = 'redraw-button item-order-handle'; handle.draggable = true;
    handle.textContent = '↕'; handle.setAttribute('aria-label', `Reorder item ${number}`);
    handle.title = 'Drag before or after another instruction to change the order.';
    handle.addEventListener('click', event => event.stopPropagation());
    handle.addEventListener('dragstart', event => {
      // The normal empty-card drag listener shares this card. Keep the two
      // gestures distinct even when the source has its own text or grid.
      event.stopImmediatePropagation();
      if (isBusy() || !event.dataTransfer) { event.preventDefault(); return; }
      reset();
      const token = JSON.stringify({ groupId, nonce: crypto.randomUUID() });
      drag = { groupId, token }; event.dataTransfer.setData(ITEM_ORDER_MIME, token); event.dataTransfer.effectAllowed = 'move';
      card.classList.add('item-order-dragging');
    });
    handle.addEventListener('dragend', reset);
    header.append(handle);
    card.addEventListener('dragover', event => {
      if (!drag || !hasOrderData(event)) return;
      event.stopImmediatePropagation(); clearMarkers();
      if (isBusy() || drag.groupId === groupId) { event.dataTransfer.dropEffect = 'none'; return; }
      event.preventDefault(); event.dataTransfer.dropEffect = 'move';
      card.dataset.itemOrderDrop = placementAt(card, event); card.classList.add('item-order-target');
    }, true);
    card.addEventListener('drop', event => {
      if (!drag || !hasOrderData(event)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const sourceGroupId = drag.groupId, valid = event.dataTransfer.getData(ITEM_ORDER_MIME) === drag.token;
      const placement = placementAt(card, event), busy = isBusy(); reset();
      if (valid && !busy && sourceGroupId !== groupId) onReorder({ sourceGroupId, targetGroupId: groupId, placement });
    }, true);
    card.addEventListener('dragleave', event => {
      if (!drag || !hasOrderData(event)) return;
      event.stopImmediatePropagation();
      if (!card.contains(event.relatedTarget)) { delete card.dataset.itemOrderDrop; card.classList.remove('item-order-target'); }
    }, true);
    return handle;
  }
  return { attach, reset };
}
