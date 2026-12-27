// Photos for the "Send ID / Photo" button. Shrunk in the browser before sending.

const MAX_SIDE = 900;

export async function shrink(file) {
  const image = await createImageBitmap(file).catch(() => { throw new Error('That file is not a photo we can read.'); });
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.round(image.width * scale), height: Math.round(image.height * scale),
  });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.75);
}

/** A made-up ID card, clearly marked, so nobody has to use a real one to try the demo. */
export function sampleId() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 400 });
  const c = canvas.getContext('2d');
  const text = (string, x, y, size, color = '#23312a', weight = 500) => {
    c.font = `${weight} ${size}px Inter, sans-serif`;
    c.fillStyle = color;
    c.fillText(string, x, y);
  };
  c.fillStyle = '#e6efe8'; c.fillRect(0, 0, 640, 400);
  c.fillStyle = '#2c6b4a'; c.fillRect(0, 0, 640, 74);
  text('SAMPLE ID, NOT REAL', 28, 48, 28, '#fff', 600);
  c.fillStyle = '#c3d3c8'; c.fillRect(28, 108, 170, 210);
  c.fillStyle = '#8ba596';
  c.beginPath(); c.arc(113, 185, 38, 0, 7); c.fill();
  c.beginPath(); c.ellipse(113, 318, 68, 74, 0, Math.PI, 0); c.fill();
  [['Name', 'Amara Okafor'], ['Date of birth', '01 Jan 1990'], ['ID number', '0000 0000 000']].forEach(([label, value], i) => {
    text(label, 232, 132 + i * 72, 18, '#5b6f63');
    text(value, 232, 162 + i * 72, 27, '#23312a', 600);
  });
  text('Made for the Human on Call demo', 28, 366, 18, '#5b6f63');
  return canvas.toDataURL('image/jpeg', 0.85);
}
