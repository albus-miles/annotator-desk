import { drawGrid } from './grid.js';

// Render PNGs on a detached canvas at the source resolution. Export can never
// change the visible canvas, current screenshot, selection, zoom or scroll.
export function renderAnnotationImage(image, regions, options, numbers) {
  const canvas = document.createElement('canvas');
  canvas.dataset.annotationExport = 'true';
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  const scale = Math.max(1, Math.min(canvas.width, canvas.height)/720);
  context.drawImage(image,0,0);
  drawMoveConnectors(context,regions,scale);
  for (const shape of regions) {
    drawRegion(context,image,shape,options[shape.groupId],numbers.get(shape.groupId) || numbers.size+1,scale);
  }
  return canvas;
}

function connectorEndpoints(source, destination) {
  const sourceCenter = {
    x: source.x + source.width / 2,
    y: source.y + source.height / 2
  };
  const destinationCenter = {
    x: destination.x + destination.width / 2,
    y: destination.y + destination.height / 2
  };
  const delta = {
    x: destinationCenter.x - sourceCenter.x,
    y: destinationCenter.y - sourceCenter.y
  };
  if (delta.x === 0 && delta.y === 0) {
    return { start: sourceCenter, end: destinationCenter };
  }
  const sourceDistance = Math.min(
    Math.abs(delta.x) > 0 ? source.width / 2 / Math.abs(delta.x) : Infinity,
    Math.abs(delta.y) > 0 ? source.height / 2 / Math.abs(delta.y) : Infinity
  );
  const destinationDistance = Math.min(
    Math.abs(delta.x) > 0 ? destination.width / 2 / Math.abs(delta.x) : Infinity,
    Math.abs(delta.y) > 0 ? destination.height / 2 / Math.abs(delta.y) : Infinity
  );
  return {
    start: {
      x: sourceCenter.x + delta.x * sourceDistance,
      y: sourceCenter.y + delta.y * sourceDistance
    },
    end: {
      x: destinationCenter.x - delta.x * destinationDistance,
      y: destinationCenter.y - delta.y * destinationDistance
    }
  };
}

export function moveConnectorPairs(shapes) {
  const pairs = new Map();
  shapes.forEach((shape) => {
    if (!shape.moveRole) return;
    const pair = pairs.get(shape.groupId) || {};
    pair[shape.moveRole] = shape;
    pairs.set(shape.groupId, pair);
  });
  return [...pairs.values()].filter(({ source, destination }) => source && destination).map(({ source, destination }) => connectorEndpoints(source, destination));
}

function drawMoveConnectors(context, regions, scale) {
  moveConnectorPairs(regions).forEach(({ start, end }) => {
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const head = 10 * scale;
    context.save();
    context.strokeStyle = "rgba(144, 156, 255, 0.95)";
    context.fillStyle = "rgba(144, 156, 255, 0.95)";
    context.lineWidth = 3 * scale;
    context.setLineDash([8 * scale, 5 * scale]);
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
    context.stroke();
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(end.x, end.y);
    context.lineTo(end.x - head * Math.cos(angle - Math.PI / 6), end.y - head * Math.sin(angle - Math.PI / 6));
    context.lineTo(end.x - head * Math.cos(angle + Math.PI / 6), end.y - head * Math.sin(angle + Math.PI / 6));
    context.closePath();
    context.fill();
    context.restore();
  });
}

function drawNumberBadge(context, shape, scale, value, color = "#ff5c3b") {
  const {width,height} = context.canvas;
  const w = Math.max(23, 10 + String(value).length * 8) * scale;
  const h = 22 * scale;
  const x = Math.min(Math.max(0,width-w-2*scale), Math.max(2*scale,shape.x-scale));
  const y = shape.y > 29*scale ? shape.y-28*scale : Math.min(shape.y+5*scale, Math.max(0,height-h-2*scale));
  context.save();
  context.fillStyle = color;
  context.beginPath();
  context.roundRect(x,y,w,h,6*scale);
  context.fill();
  context.strokeStyle = "white";
  context.lineWidth = 1.5*scale;
  context.stroke();
  context.fillStyle = "#141518";
  context.font = '700 ' + 12*scale + 'px "Segoe UI", Arial, sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(String(value),x+w/2,y+h/2);
  context.restore();
}

function drawRegion(context, image, shape, options, value, scale) {
  context.save();

  const isDestination = shape.moveRole === "destination";

  if (shape.treatment === "highlight") {
    context.fillStyle = "rgba(255, 221, 62, 0.38)";
    context.fillRect(shape.x, shape.y, shape.width, shape.height);
    context.strokeStyle = "rgba(255, 194, 0, 0.95)";
    context.lineWidth = 2.5 * scale;
    context.strokeRect(shape.x, shape.y, shape.width, shape.height);
  } else if (shape.treatment === "blur") {
    context.beginPath();
    context.rect(shape.x, shape.y, shape.width, shape.height);
    context.clip();
    context.filter = `blur(${Math.round(12 * scale)}px)`;
    context.drawImage(image, 0, 0);
    context.filter = "none";
    context.fillStyle = "rgba(20, 24, 35, 0.16)";
    context.fillRect(shape.x, shape.y, shape.width, shape.height);
    context.restore();
    context.save();
    context.strokeStyle = "#ff5c3b";
    context.lineWidth = 3 * scale;
    context.strokeRect(shape.x, shape.y, shape.width, shape.height);
  } else {
    context.strokeStyle = shape.action === "keep" ? "#e4bc52" : isDestination ? "#6f9cff" : "#ff5c3b";
    context.lineWidth = 2.5 * scale;
    if (isDestination) context.setLineDash([6 * scale, 5 * scale]);
    context.strokeRect(shape.x, shape.y, shape.width, shape.height);
  }

  context.restore();
  if (shape.action === "remove") {
    context.save();
    context.strokeStyle = "#ff5c3b";
    context.lineWidth = 3 * scale;
    context.beginPath();
    context.moveTo(shape.x, shape.y);
    context.lineTo(shape.x + shape.width, shape.y + shape.height);
    context.moveTo(shape.x + shape.width, shape.y);
    context.lineTo(shape.x, shape.y + shape.height);
    context.stroke();
    context.restore();
  }
  if (shape.action === "keep") {
    context.save(); context.fillStyle = "#e4bc52"; context.font = "bold " + (14 * scale) + "px sans-serif";
    context.fillText("KEEP", shape.x + 8 * scale, shape.y + 20 * scale); context.restore();
  }
  if (shape.moveRole !== 'source') drawGrid(context, shape, options?.grid, {
    color: isDestination ? '#6f9cff' : '#ff5c3b', scale
  });
  drawNumberBadge(context, shape, scale, value, isDestination ? "#6f9cff" : shape.action === "keep" ? "#e4bc52" : undefined);
}
