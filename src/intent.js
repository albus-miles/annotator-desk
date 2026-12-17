// Shared wording keeps saved notes, image captions and package instructions consistent.
import { gridInstruction } from './grid.js';

export function intentInstruction(item) {
  const text = String(item.text || "").trim();
  const options = item.options || {};
  let instruction = "";
  switch (item.type) {
    case 'navigate': instruction=`Click the marked control to open ${options.destinationLabel||'the linked destination screen'}.`;break;
    case "remove": instruction = "Remove the item inside the marked box."; break;
    case "keep": instruction = "Keep the marked area unchanged, including its content, visibility and position, while making the other requested changes."; break;
    case "add":
      instruction = /^(please\s+)?add\b/i.test(text)
        ? text : "Add " + (text.replace(/\.$/,"") || "the described content") + " in the marked area.";
      break;
    case "replace":
      instruction = /^(please\s+)?replace\b/i.test(text)
        ? text : "Replace the contents of the marked area with " + (text.replace(/\.$/,"") || "the described content") + ".";
      break;
    case "behavior": {
      const condition = String(options.condition || "").trim();
      const phrases = {
        toggle: "Clicking the marked item should toggle it on and off.",
        "click-show": `Clicking the marked item should show ${condition || "the specified target"}.`,
        "click-hide": `Clicking the marked item should hide ${condition || "the specified target"}.`,
        show: `Show the marked item only when ${condition || "the specified condition is met"}.`,
        hide: `Hide the marked item when ${condition || "the specified condition is met"}.`,
        disabled: `Keep the marked item visible but disabled until ${condition || "the specified condition is met"}.`
      };
      instruction = phrases[options.behavior || "toggle"];
      break;
    }
    case "move": {
      const placements = {
        below: "Move the source contents directly below the item marked by the destination box.",
        above: "Move the source contents directly above the item marked by the destination box.",
        right: "Move the source contents into the destination area and align them with its right edge.",
        left: "Move the source contents into the destination area and align them with its left edge."
      };
      instruction = placements[options.placement] || "Move the contents of the source box to the destination box.";
      const sizes = {
        exact: " Preserve the source width and height.",
        half: " Reduce the source height by 50% and preserve its width.",
        fit: ["above", "below"].includes(options.placement)
          ? " Match the width of the marked anchor and reflow the contents as needed."
          : " Resize or reflow the contents to fit the destination area; the box describes the intended layout, not an image to stretch."
      };
      instruction += sizes[options.sizing] || "";
      break;
    }
    default: return [text, gridInstruction(options.grid)].filter(Boolean).join(' ');
  }
  return [instruction + (text && !["add", "replace"].includes(item.type) ? ` ${text}` : ""), gridInstruction(options.grid, item.type === 'move' ? 'destination area' : 'marked area')].filter(Boolean).join(' ');
}

export function localArchiveStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function combinedInstruction(general, regions) {
  return [general, ...regions.map(region => {
    const text = intentInstruction(region);
    return text ? region.number + ". " + text : "";
  })].filter(Boolean).join("\n\n");
}
