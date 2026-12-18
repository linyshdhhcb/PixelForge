const source = new Image();
const first = document.querySelector("canvas");
const still = document.querySelector("#still");
const gif = document.querySelector("#loop");
const button = document.querySelector("#motion");
let running = !matchMedia("(prefers-reduced-motion: reduce)").matches;
let id = 0,
  start = 0;
const period = durations.reduce((a, b) => a + b, 0);
function draw(canvas, index) {
  canvas.dataset.frame = String(index);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 64, 64);
  ctx.drawImage(source, (index % 8) * 64, Math.floor(index / 8) * 64, 64, 64, 0, 0, 64, 64);
}
function tick(now) {
  let offset = Math.max(0, now - start) % period,
    frame = 0;
  while (frame < durations.length - 1 && offset >= durations[frame]) offset -= durations[frame++];
  draw(first, frame);
  id = requestAnimationFrame(tick);
}
function render() {
  cancelAnimationFrame(id);
  gif.hidden = !running;
  still.hidden = running;
  button.textContent = running ? "Stop animation" : "Play animation";
  if (running) {
    gif.src = gif.dataset.gif;
    start = performance.now();
    tick(start);
  } else {
    gif.removeAttribute("src");
    draw(first, 0);
    draw(still, 0);
  }
}
button.disabled = true;
source.onload = () => {
  button.disabled = false;
  button.addEventListener("click", () => {
    running = !running;
    render();
  });
  render();
};
source.src = "media/source.png";
