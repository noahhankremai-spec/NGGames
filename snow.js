const canvas = document.getElementById("snowCanvas");

if (canvas) {
  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let flakes = [];
  let width = 0;
  let height = 0;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    const count = Math.max(35, Math.min(150, Math.floor(width * height / 14000)));
    flakes = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 2 + 0.7,
      speed: Math.random() * 1.1 + 0.4,
      drift: Math.random() * 0.5 - 0.25,
      opacity: Math.random() * 0.55 + 0.25
    }));
  }

  function animate() {
    ctx.clearRect(0, 0, width, height);

    for (const flake of flakes) {
      ctx.beginPath();
      ctx.fillStyle = `rgba(235,239,242,${flake.opacity})`;
      ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
      ctx.fill();

      if (!reduceMotion.matches) {
        flake.y += flake.speed;
        flake.x += flake.drift;

        if (flake.y > height + 5) {
          flake.y = -5;
          flake.x = Math.random() * width;
        }
        if (flake.x < -5) flake.x = width + 5;
        if (flake.x > width + 5) flake.x = -5;
      }
    }

    if (!reduceMotion.matches) requestAnimationFrame(animate);
  }

  window.addEventListener("resize", resize);
  resize();
  animate();
}
